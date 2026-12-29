import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuditAction,
  type Prisma,
  PublishState,
  RsvpStatus,
} from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createPaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import type { Env } from '../../config/env.schema.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import { DocumentLayoutService } from '../documents/document-layout.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  assertDepartments,
  audienceIds,
  links,
  refSelect,
} from './audience.js';
import type {
  CreateEventDto,
  EventAttendeeDto,
  EventCheckInCodeDto,
  EventDto,
  EventQueryDto,
  OwnEventDto,
  RsvpDto,
  UpdateEventDto,
} from './dto/communications.dto.js';

type Tx = Prisma.TransactionClient;

const person = { select: { userId: true, user: { select: { name: true } } } };
const include = {
  departments: refSelect,
  employees: person,
  rsvps: {
    select: {
      employee: person,
      status: true,
      mealChoice: true,
      checkedInAt: true,
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.CompanyEventInclude;
type Row = Prisma.CompanyEventGetPayload<{ include: typeof include }>;

/** People can check in this long before the start. */
const CHECK_IN_EARLY_MS = 2 * 60 * 60_000;

@Injectable()
export class EventsService {
  private readonly secret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly layout: DocumentLayoutService,
    config: ConfigService<Env, true>,
  ) {
    this.secret = config.get('JWT_SECRET', { infer: true });
  }

  async list(query: EventQueryDto) {
    const search = query.search?.trim();
    const where: Prisma.CompanyEventWhereInput = {
      state: query.state,
      type: query.type,
      ...(search && {
        OR: [
          { title: { contains: search, mode: 'insensitive' } },
          { location: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.companyEvent.findMany({
        where,
        include,
        orderBy: [{ startsAt: query.sortOrder }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.companyEvent.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<EventDto> {
    return toDto(await this.load(this.prisma, id));
  }

  /** Published events for this employee that are not over. */
  async listOwn(employeeId: string): Promise<OwnEventDto[]> {
    const rows = await this.prisma.companyEvent.findMany({
      where: await this.forEmployee(employeeId),
      include,
      orderBy: { startsAt: 'asc' },
      take: 100,
    });
    return rows.map((row) => toOwn(row, employeeId));
  }

  create(userId: string, dto: CreateEventDto): Promise<EventDto> {
    return this.save(userId, null, dto);
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateEventDto,
  ): Promise<EventDto> {
    return this.save(userId, await this.load(this.prisma, id), dto);
  }

  async remove(id: string): Promise<void> {
    const before = await this.load(this.prisma, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.companyEvent.delete({ where: { id } });
      await this.record(tx, before, null);
    });
  }

  /** Says the employee is coming, waits for a place, or changes the meal. */
  async join(
    employeeId: string,
    id: string,
    dto: RsvpDto,
  ): Promise<OwnEventDto> {
    const where = { ...(await this.forEmployee(employeeId)), id };
    return this.prisma.$transaction(async (tx) => {
      // One at a time, so the last place is given once.
      await tx.$queryRaw`SELECT id FROM company_events WHERE id = ${id} FOR UPDATE`;
      const event = await tx.companyEvent.findFirst({ where, include });
      if (!event) throw new NotFoundException('Event not found.');
      if (dto.mealChoice && !event.mealOptions.includes(dto.mealChoice)) {
        throw new BadRequestException(
          event.mealOptions.length > 0
            ? `mealChoice must be one of: ${event.mealOptions.join(', ')}.`
            : 'This event has no meal to choose.',
        );
      }
      const key = { eventId: id, employeeId };
      const own = event.rsvps.find((r) => r.employee.userId === employeeId);
      if (own) {
        if (dto.mealChoice !== undefined) {
          await tx.eventRsvp.update({
            where: { eventId_employeeId: key },
            data: { mealChoice: dto.mealChoice },
          });
        }
      } else {
        const full = freePlaces(event) <= 0;
        if (full && !dto.joinWaitingList) throw eventFull();
        await tx.eventRsvp.create({
          data: {
            ...key,
            mealChoice: dto.mealChoice,
            status: full ? RsvpStatus.WAITING : RsvpStatus.GOING,
          },
        });
      }
      return toOwn(await this.load(tx, id), employeeId);
    });
  }

  /** The employee is not coming after all; the first in line gets the place. */
  async leave(employeeId: string, id: string): Promise<OwnEventDto> {
    const where = { ...(await this.forEmployee(employeeId)), id };
    const { event, promoted } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM company_events WHERE id = ${id} FOR UPDATE`;
      const found = await tx.companyEvent.count({ where });
      if (found === 0) throw new NotFoundException('Event not found.');
      await tx.eventRsvp.deleteMany({ where: { eventId: id, employeeId } });
      const promoted = await this.fillPlaces(tx, id);
      return { event: await this.load(tx, id), promoted };
    });
    await this.tellPromoted(event, promoted);
    return toOwn(event, employeeId);
  }

  /** What the QR code at the door holds. */
  async checkInCode(id: string): Promise<EventCheckInCodeDto> {
    const event = await this.load(this.prisma, id);
    return {
      code: `${id}.${this.sign(id)}`,
      eventId: id,
      title: event.title,
      opensAt: new Date(event.startsAt.getTime() - CHECK_IN_EARLY_MS),
      closesAt: event.endsAt,
    };
  }

  /**
   * The employee scanned the code at the door. Someone who had not said they
   * were coming gets a place when one is free.
   */
  async checkIn(employeeId: string, code: string): Promise<OwnEventDto> {
    const [id = '', signature = ''] = code.trim().split('.');
    const wanted = Buffer.from(this.sign(id));
    const given = Buffer.from(signature);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
      throw new BadRequestException({
        message: 'This is not the code of an event.',
        code: 'INVALID_CODE',
      });
    }
    const where = { ...(await this.forEmployee(employeeId)), id };
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM company_events WHERE id = ${id} FOR UPDATE`;
      const event = await tx.companyEvent.findFirst({ where, include });
      if (!event) {
        throw new NotFoundException('The event is over, or not for you.');
      }
      const now = new Date();
      if (now.getTime() < event.startsAt.getTime() - CHECK_IN_EARLY_MS) {
        throw new ConflictException({
          message: 'Check-in opens 2 hours before the event starts.',
          code: 'CHECK_IN_CLOSED',
        });
      }
      const own = event.rsvps.find((r) => r.employee.userId === employeeId);
      if (own?.checkedInAt) return toOwn(event, employeeId);
      if (own?.status !== RsvpStatus.GOING && freePlaces(event) <= 0) {
        throw eventFull();
      }
      const key = { eventId: id, employeeId };
      const data = { status: RsvpStatus.GOING, checkedInAt: now };
      await tx.eventRsvp.upsert({
        where: { eventId_employeeId: key },
        create: { ...key, ...data },
        update: data,
      });
      return toOwn(await this.load(tx, id), employeeId);
    });
  }

  private sign(id: string): string {
    return createHmac('sha256', this.secret)
      .update(`event-check-in:${id}`)
      .digest('base64url')
      .slice(0, 32);
  }

  /** Gives free places to those waiting, first in line first. */
  private async fillPlaces(tx: Tx, id: string): Promise<string[]> {
    const event = await this.load(tx, id);
    const next = event.rsvps
      .filter((r) => r.status === RsvpStatus.WAITING)
      .slice(0, Math.max(0, freePlaces(event)))
      .map((r) => r.employee.userId);
    if (next.length > 0) {
      await tx.eventRsvp.updateMany({
        where: { eventId: id, employeeId: { in: next } },
        data: { status: RsvpStatus.GOING },
      });
    }
    return next;
  }

  private async tellPromoted(event: Row, employeeIds: string[]): Promise<void> {
    if (employeeIds.length === 0) return;
    const format = await this.layout.formatter();
    await this.notifications.notify(employeeIds, {
      type: 'events.place',
      title: `You have a place at ${event.title}`,
      body: [format.dateTime(event.startsAt), event.location]
        .filter(Boolean)
        .join(', '),
      data: { eventId: event.id },
    });
  }

  private async save(
    userId: string,
    before: Row | null,
    dto: UpdateEventDto,
  ): Promise<EventDto> {
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : before!.startsAt;
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : before!.endsAt;
    if (endsAt < startsAt) {
      throw new BadRequestException('endsAt must not be before startsAt.');
    }
    const { saved, promoted } = await this.prisma.$transaction(async (tx) => {
      await assertDepartments(tx, dto.departmentIds);
      if (dto.employeeIds?.length) {
        const found = await tx.employee.count({
          where: { userId: { in: dto.employeeIds } },
        });
        if (found < dto.employeeIds.length) {
          throw new BadRequestException('employeeIds: unknown employee.');
        }
      }
      const data = {
        type: dto.type,
        title: dto.title!,
        startsAt,
        endsAt,
        location: dto.location,
        description: dto.description,
        state: dto.state,
        capacity: dto.capacity,
        mealOptions: dto.mealOptions,
        departments: links(dto.departmentIds, !before),
        employees: dto.employeeIds && {
          [before ? 'set' : 'connect']: dto.employeeIds.map((id) => ({
            userId: id,
          })),
        },
      };
      if (before) {
        await tx.$queryRaw`SELECT id FROM company_events WHERE id = ${before.id} FOR UPDATE`;
      }
      const row = before
        ? await tx.companyEvent.update({
            where: { id: before.id },
            data,
            include,
          })
        : await tx.companyEvent.create({
            data: { ...data, createdById: userId },
            include,
          });
      await this.record(tx, before, row);
      if (!before) return { saved: row, promoted: [] };
      if (dto.mealOptions) {
        await tx.eventRsvp.updateMany({
          where: { eventId: row.id, mealChoice: { notIn: dto.mealOptions } },
          data: { mealChoice: null },
        });
      }
      // More room lets people in from the waiting list.
      const promoted = await this.fillPlaces(tx, row.id);
      return { saved: await this.load(tx, row.id), promoted };
    });
    if (saved.endsAt > new Date()) await this.tellPromoted(saved, promoted);
    await this.announce(saved);
    return toDto(saved);
  }

  /** Tells the audience once, when it is first published. */
  private async announce(event: Row): Promise<void> {
    if (event.state !== PublishState.PUBLISHED || event.endsAt < new Date()) {
      return;
    }
    const { count } = await this.prisma.companyEvent.updateMany({
      where: { id: event.id, notifiedAt: null },
      data: { notifiedAt: new Date() },
    });
    if (count === 0) return;
    const format = await this.layout.formatter();
    await this.notifications.notify(
      await audienceIds(
        this.prisma,
        event.departments.map((d) => d.id),
        event.employees.map((e) => e.userId),
      ),
      {
        type: 'events.published',
        title: `New event: ${event.title}`,
        body: [format.dateTime(event.startsAt), event.location]
          .filter(Boolean)
          .join(', '),
        data: { eventId: event.id },
      },
    );
  }

  private async forEmployee(
    employeeId: string,
  ): Promise<Prisma.CompanyEventWhereInput> {
    const employee = await this.prisma.employee.findUnique({
      where: { userId: employeeId },
      select: { departmentId: true },
    });
    if (!employee) {
      throw new NotFoundException('You do not have an employee profile.');
    }
    return {
      state: PublishState.PUBLISHED,
      endsAt: { gte: new Date() },
      OR: [
        { departments: { none: {} }, employees: { none: {} } },
        { departments: { some: { id: employee.departmentId } } },
        { employees: { some: { userId: employeeId } } },
      ],
    };
  }

  private async load(db: Tx | PrismaService, id: string): Promise<Row> {
    const row = await db.companyEvent.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException('Event not found.');
    return row;
  }

  private record(tx: Tx, before: Row | null, after: Row | null): Promise<void> {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        entityType: AuditEntity.CompanyEvent,
        entityId: row.id,
        entityLabel: row.title,
        action: !before
          ? AuditAction.CREATED
          : after
            ? AuditAction.UPDATED
            : AuditAction.DELETED,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }
}

const named = (row: { userId: string; user: { name: string } }) => ({
  id: row.userId,
  name: row.user.name,
});

const common = (row: Row) => ({
  id: row.id,
  type: row.type,
  title: row.title,
  startsAt: row.startsAt,
  endsAt: row.endsAt,
  location: row.location,
  description: row.description,
  capacity: row.capacity,
  goingCount: withStatus(row, RsvpStatus.GOING).length,
  waitingCount: withStatus(row, RsvpStatus.WAITING).length,
  mealOptions: row.mealOptions,
});

const withStatus = (row: Row, status: RsvpStatus) =>
  row.rsvps.filter((r) => r.status === status);

const freePlaces = (row: Row): number =>
  row.capacity === null
    ? Infinity
    : row.capacity - withStatus(row, RsvpStatus.GOING).length;

const eventFull = () =>
  new ConflictException({
    message: 'The event is full.',
    code: 'EVENT_FULL',
  });

const toOwn = (row: Row, employeeId: string): OwnEventDto => {
  const own = row.rsvps.find((r) => r.employee.userId === employeeId);
  const line = withStatus(row, RsvpStatus.WAITING).findIndex((r) => r === own);
  return {
    ...common(row),
    going: own?.status === RsvpStatus.GOING,
    waitingPosition: line < 0 ? null : line + 1,
    mealChoice: own?.mealChoice ?? null,
    checkedInAt: own?.checkedInAt ?? null,
  };
};

const attendee = (rsvp: Row['rsvps'][number]): EventAttendeeDto => ({
  ...named(rsvp.employee),
  mealChoice: rsvp.mealChoice,
  checkedInAt: rsvp.checkedInAt,
});

const toDto = (row: Row): EventDto => ({
  ...common(row),
  state: row.state,
  status:
    row.state === PublishState.DRAFT
      ? 'DRAFT'
      : row.state === PublishState.ARCHIVED || row.endsAt < new Date()
        ? 'ARCHIVED'
        : 'LIVE',
  departments: row.departments,
  employees: row.employees.map(named),
  attendees: withStatus(row, RsvpStatus.GOING).map(attendee),
  waitingList: withStatus(row, RsvpStatus.WAITING).map(attendee),
  createdAt: row.createdAt,
});

const snapshot = (row: Row): AuditSnapshot => ({
  type: row.type,
  title: row.title,
  startsAt: row.startsAt.toISOString(),
  endsAt: row.endsAt.toISOString(),
  location: row.location,
  description: row.description,
  state: row.state,
  capacity: row.capacity,
  mealOptions: row.mealOptions,
  departments: row.departments.map((d) => d.name),
  employees: row.employees.map((e) => e.user.name),
});
