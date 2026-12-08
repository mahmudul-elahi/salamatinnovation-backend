import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, type Prisma, PublishState } from '@prisma/client';
import { createPaginatedResult } from '../../common/pagination/paginated-result.interface.js';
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
  EventDto,
  EventQueryDto,
  OwnEventDto,
  UpdateEventDto,
} from './dto/communications.dto.js';

type Tx = Prisma.TransactionClient;

const person = { select: { userId: true, user: { select: { name: true } } } };
const include = {
  departments: refSelect,
  employees: person,
  rsvps: {
    select: { employee: person },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.CompanyEventInclude;
type Row = Prisma.CompanyEventGetPayload<{ include: typeof include }>;

@Injectable()
export class EventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly layout: DocumentLayoutService,
  ) {}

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

  /** Says the employee is coming, or no longer is. */
  async rsvp(
    employeeId: string,
    id: string,
    going: boolean,
  ): Promise<OwnEventDto> {
    const where = { ...(await this.forEmployee(employeeId)), id };
    return this.prisma.$transaction(async (tx) => {
      // One at a time, so the last place is given once.
      await tx.$queryRaw`SELECT id FROM company_events WHERE id = ${id} FOR UPDATE`;
      const event = await tx.companyEvent.findFirst({ where, include });
      if (!event) throw new NotFoundException('Event not found.');
      const key = { eventId: id, employeeId };
      const was = toOwn(event, employeeId).going;
      if (going && !was) {
        if (event.capacity !== null && event.rsvps.length >= event.capacity) {
          throw new ConflictException('The event is full.');
        }
        await tx.eventRsvp.create({ data: key });
      } else if (!going && was) {
        await tx.eventRsvp.delete({ where: { eventId_employeeId: key } });
      }
      return toOwn(await this.load(tx, id), employeeId);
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
    const saved = await this.prisma.$transaction(async (tx) => {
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
        departments: links(dto.departmentIds, !before),
        employees: dto.employeeIds && {
          [before ? 'set' : 'connect']: dto.employeeIds.map((id) => ({
            userId: id,
          })),
        },
      };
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
      return row;
    });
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
  goingCount: row.rsvps.length,
});

const toOwn = (row: Row, employeeId: string): OwnEventDto => ({
  ...common(row),
  going: row.rsvps.some((r) => r.employee.userId === employeeId),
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
  attendees: row.rsvps.map((r) => named(r.employee)),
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
  departments: row.departments.map((d) => d.name),
  employees: row.employees.map((e) => e.user.name),
});
