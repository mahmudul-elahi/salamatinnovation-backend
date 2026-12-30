import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AuditAction,
  CorrectionType,
  Prisma,
  PunchBehavior,
  ReviewStatus,
} from '@prisma/client';
import { hasPermission } from '../../../common/authorization/can-grant.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { userRefSelect } from '../../accounting/dto/common.dto.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import {
  listScope,
  ownOrAccessible,
  searchFilter,
} from '../../employees/services/employees.service.js';
import {
  CORRECTION_REVIEWED_EVENT,
  type CorrectionReviewedEvent,
} from '../attendance.events.js';
import { sessionsProblem, typedTimes } from '../attendance-rules.js';
import type {
  CorrectionDto,
  CorrectionQueryDto,
  CreateCorrectionDto,
  OwnCorrectionQueryDto,
  ReviewCorrectionDto,
  UpdateCorrectionDto,
} from '../dto/attendance.dto.js';
import {
  AttendanceSupport,
  employeeName,
  employeeRef,
  employeeRefSelect,
  hoursOf,
  shiftOfDay,
  type Worker,
} from './attendance-support.js';

type Tx = Prisma.TransactionClient;

const include = {
  employee: { select: employeeRefSelect },
  session: { select: { inAt: true, outAt: true } },
  reviewedBy: { select: userRefSelect },
} satisfies Prisma.AttendanceCorrectionInclude;

type Row = Prisma.AttendanceCorrectionGetPayload<{ include: typeof include }>;

/** How things were before approval; no `session` when approval added it. */
interface Undo {
  behavior: PunchBehavior | null;
  session: {
    inAt: string;
    outAt: string | null;
    workFromHome: boolean;
  } | null;
}

/** Requests to fix a day: asked by the employee, decided by a manager. */
@Injectable()
export class CorrectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: AttendanceSupport,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  listOwn(
    actor: AuthenticatedUser,
    query: OwnCorrectionQueryDto,
  ): Promise<PaginatedResult<CorrectionDto>> {
    return this.page({ employeeId: actor.id, status: query.status }, query);
  }

  list(
    scope: BranchScope,
    query: CorrectionQueryDto,
  ): Promise<PaginatedResult<CorrectionDto>> {
    return this.page(
      {
        employeeId: query.employeeId,
        status: query.status,
        employee: { AND: [listScope(scope), searchFilter(query.search)] },
      },
      query,
    );
  }

  /** Your own, or one you may see with attendance:read. */
  async findById(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<CorrectionDto> {
    return toDto(await this.load(actor, scope, id));
  }

  async create(
    actor: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateCorrectionDto,
  ): Promise<CorrectionDto> {
    const worker = await this.workerFor(
      actor,
      scope,
      dto.employeeId ?? actor.id,
    );
    if (dto.date < toCalendarDate(worker.joiningDate)) {
      throw new BadRequestException('date is before the joining date.');
    }
    return this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, worker.userId);
      const date = fromCalendarDate(dto.date);
      const pending = await tx.attendanceCorrection.count({
        where: {
          employeeId: worker.userId,
          date,
          status: ReviewStatus.PENDING,
        },
      });
      if (pending > 0) {
        throw new ConflictException(
          'A request for this day is waiting already; change that one.',
        );
      }
      const saved = await tx.attendanceCorrection.create({
        data: {
          ...(await this.columns(tx, worker, dto.date, dto)),
          employeeId: worker.userId,
          date,
        },
        include,
      });
      await this.record(tx, AuditAction.CREATED, null, saved);
      return toDto(saved);
    });
  }

  async update(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateCorrectionDto,
  ): Promise<CorrectionDto> {
    const { employeeId } = await this.load(actor, scope, id);
    const worker = await this.workerFor(actor, scope, employeeId);
    return this.prisma.$transaction(async (tx) => {
      const before = await this.lockPending(tx, employeeId, id);
      const saved = await tx.attendanceCorrection.update({
        where: { id },
        data: await this.columns(tx, worker, toCalendarDate(before.date), dto),
        include,
      });
      await this.record(tx, AuditAction.UPDATED, before, saved);
      return toDto(saved);
    });
  }

  async remove(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    const { employeeId } = await this.load(actor, scope, id);
    if (employeeId !== actor.id && hasPermission(actor, 'attendance:delete')) {
      await this.support.manageable(actor, scope, employeeId);
    } else {
      await this.workerFor(actor, scope, employeeId);
    }
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockPending(tx, employeeId, id);
      await tx.attendanceCorrection.delete({ where: { id } });
      await this.record(tx, AuditAction.DELETED, before, null);
    });
  }

  /** Approval changes the attendance; leaving APPROVED puts it back. */
  async review(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: ReviewCorrectionDto,
  ): Promise<CorrectionDto> {
    const { employeeId } = await this.load(actor, scope, id);
    const worker = await this.support.manageable(actor, scope, employeeId);
    const { saved, decided } = await this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, employeeId);
      const before = await this.row(tx, id);
      const applied = before.status === ReviewStatus.APPROVED;
      const approve = dto.status === ReviewStatus.APPROVED;
      const change =
        approve && !applied
          ? await this.applyTo(tx, worker, before)
          : !approve && applied
            ? await this.undo(tx, before)
            : {};
      const after = await tx.attendanceCorrection.update({
        where: { id },
        data: {
          ...change,
          status: dto.status,
          comment: dto.comment,
          reviewedById: actor.id,
          reviewedAt: new Date(),
        },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, before, after);
      return { saved: after, decided: before.status !== after.status };
    });
    if (decided) {
      this.events.emit(CORRECTION_REVIEWED_EVENT, {
        correctionId: id,
        employeeId,
        date: toCalendarDate(saved.date),
        status: saved.status,
        comment: saved.comment,
      } satisfies CorrectionReviewedEvent);
    }
    return toDto(saved);
  }

  // ------------------------------------------------------------- approval

  private async applyTo(
    tx: Tx,
    worker: Worker,
    row: Row,
  ): Promise<Prisma.AttendanceCorrectionUncheckedUpdateInput> {
    const date = toCalendarDate(row.date);
    const day = await this.support.day(tx, worker.userId, date);
    const session = day?.sessions.find((s) => s.id === row.sessionId);
    if (row.sessionId && !session) {
      throw new ConflictException('The session to change was deleted.');
    }
    const remote = row.type === CorrectionType.REMOTE_WORK;
    const undo: Undo = {
      behavior: day?.behavior ?? null,
      session: session
        ? {
            inAt: session.inAt.toISOString(),
            outAt: session.outAt?.toISOString() ?? null,
            workFromHome: session.workFromHome,
          }
        : null,
    };

    // A late start can be excused without touching any times.
    let sessionId = row.sessionId;
    let dayId = day?.id;
    const branch = day ? day.branch : (worker.user.branches[0]?.branch ?? null);
    const zone = await this.support.zoneOf(branch);
    const shift = day
      ? shiftOfDay(day)
      : await this.support.shiftOn(tx, worker, date);
    if (session || row.inAt) {
      const times = {
        inAt: row.inAt ?? session!.inAt,
        outAt: row.outAt ?? session?.outAt ?? null,
      };
      const others = day?.sessions.filter((s) => s !== session) ?? [];
      const problem = sessionsProblem([...others, times], new Date());
      if (problem) throw new ConflictException(problem);
      if (session) {
        await tx.attendanceSession.update({
          where: { id: session.id },
          data: { ...times, ...(remote && { workFromHome: true }) },
        });
      } else {
        dayId ??= (
          await this.support.openDay(tx, {
            employeeId: worker.userId,
            date,
            branchId: branch?.id ?? null,
            shift,
            behavior: PunchBehavior.REGULAR,
          })
        ).id;
        sessionId = (
          await tx.attendanceSession.create({
            data: {
              ...times,
              dayId,
              workFromHome: remote,
              inNote: row.note?.slice(0, 500),
            },
          })
        ).id;
      }
    }
    if (!dayId) {
      throw new ConflictException('There is no attendance on this day.');
    }
    const first = await tx.attendanceSession.findFirst({
      where: { dayId },
      orderBy: { inAt: 'asc' },
    });
    const behavior =
      row.type === CorrectionType.LATE || !first
        ? PunchBehavior.REGULAR
        : first.inAt.getTime() === day?.sessions[0]?.inAt.getTime()
          ? day.behavior
          : await this.support.behavior(shift, date, zone, first.inAt);
    await tx.attendanceDay.update({ where: { id: dayId }, data: { behavior } });
    await this.support.record(
      tx,
      day,
      await this.support.day(tx, worker.userId, date),
    );
    return { sessionId, undo: undo as unknown as Prisma.InputJsonObject };
  }

  private async undo(
    tx: Tx,
    row: Row,
  ): Promise<Prisma.AttendanceCorrectionUncheckedUpdateInput> {
    const undo = row.undo as unknown as Undo;
    const date = toCalendarDate(row.date);
    const day = await this.support.day(tx, row.employeeId, date);
    const added = undo.session === null && row.sessionId !== null;
    if (day) {
      if (undo.session && row.sessionId) {
        const times = {
          inAt: new Date(undo.session.inAt),
          outAt: undo.session.outAt ? new Date(undo.session.outAt) : null,
        };
        const others = day.sessions.filter((s) => s.id !== row.sessionId);
        const problem = sessionsProblem([...others, times], new Date());
        if (problem) throw new ConflictException(problem);
        await tx.attendanceSession.update({
          where: { id: row.sessionId },
          data: { ...times, workFromHome: undo.session.workFromHome },
        });
      } else if (added) {
        await tx.attendanceSession.delete({ where: { id: row.sessionId! } });
      }
      if (added && day.sessions.length === 1) {
        await tx.attendanceDay.delete({ where: { id: day.id } });
      } else if (undo.behavior) {
        await tx.attendanceDay.update({
          where: { id: day.id },
          data: { behavior: undo.behavior },
        });
      }
      await this.support.record(
        tx,
        day,
        await this.support.day(tx, row.employeeId, date),
      );
    }
    return { sessionId: added ? null : row.sessionId, undo: Prisma.DbNull };
  }

  // --------------------------------------------------------------- shared

  /** Checks what is asked against the day, and places its times. */
  private async columns(
    tx: Tx,
    worker: Worker,
    date: string,
    dto: UpdateCorrectionDto,
  ) {
    const day = await this.support.day(tx, worker.userId, date);
    const session = day?.sessions.find((s) => s.id === dto.sessionId);
    if (dto.sessionId && !session) {
      throw new BadRequestException('sessionId is not a session of that day.');
    }
    if (dto.type === CorrectionType.LATE && !day && !dto.in) {
      throw new BadRequestException(
        'There is no attendance on this day; send the times.',
      );
    }
    if (dto.type !== CorrectionType.LATE && !session && !dto.in) {
      throw new BadRequestException('in: say when you started.');
    }
    if (dto.out && !dto.in && !session) {
      throw new BadRequestException('in: say when you started.');
    }
    if (
      session &&
      !dto.in &&
      !dto.out &&
      (dto.type === CorrectionType.MISSING_PUNCH ||
        dto.type === CorrectionType.EARLY_OUT)
    ) {
      throw new BadRequestException('Send the new in or out time.');
    }
    const branch = day ? day.branch : (worker.user.branches[0]?.branch ?? null);
    const shift = day
      ? shiftOfDay(day)
      : await this.support.shiftOn(tx, worker, date);
    const { inAt, outAt } = typedTimes(
      hoursOf(shift),
      date,
      await this.support.zoneOf(branch),
      { in: dto.in, out: dto.out, inAt: session?.inAt },
    );
    if (inAt) {
      const others = day?.sessions.filter((s) => s !== session) ?? [];
      const problem = sessionsProblem(
        [...others, { inAt, outAt: outAt ?? session?.outAt ?? null }],
        new Date(),
      );
      if (problem) throw new BadRequestException(problem);
    }
    return {
      type: dto.type,
      sessionId: session?.id ?? null,
      inAt: dto.in ? inAt : null,
      outAt,
      note: dto.note ?? null,
    };
  }

  /** Yourself, or someone you manage with attendance:write. */
  private async workerFor(
    actor: AuthenticatedUser,
    scope: BranchScope,
    employeeId: string,
  ): Promise<Worker> {
    if (employeeId === actor.id) return this.support.worker(employeeId);
    if (!hasPermission(actor, 'attendance:write')) {
      throw new ForbiddenException(
        'Requests for others need attendance:write.',
      );
    }
    return this.support.manageable(actor, scope, employeeId);
  }

  private async page(
    where: Prisma.AttendanceCorrectionWhereInput,
    query: OwnCorrectionQueryDto,
  ): Promise<PaginatedResult<CorrectionDto>> {
    const [rows, total] = await Promise.all([
      this.prisma.attendanceCorrection.findMany({
        where,
        include,
        orderBy: { createdAt: query.sortOrder === 'asc' ? 'asc' : 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.attendanceCorrection.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  private async load(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<Row> {
    const row = await this.prisma.attendanceCorrection.findFirst({
      where: {
        id,
        ...ownOrAccessible(
          actor.id,
          scope,
          hasPermission(actor, 'attendance:read'),
        ),
      },
      include,
    });
    if (!row) throw new NotFoundException('Correction request not found.');
    return row;
  }

  private async row(tx: Tx, id: string): Promise<Row> {
    const row = await tx.attendanceCorrection.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Correction request not found.');
    return row;
  }

  private async lockPending(
    tx: Tx,
    employeeId: string,
    id: string,
  ): Promise<Row> {
    await this.support.lock(tx, employeeId);
    const row = await this.row(tx, id);
    if (row.status !== ReviewStatus.PENDING) {
      throw new ConflictException('The request has been decided already.');
    }
    return row;
  }

  private record(
    tx: Tx,
    action: AuditAction,
    before: Row | null,
    after: Row | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        entityType: AuditEntity.AttendanceCorrection,
        entityId: row.id,
        entityLabel: `${employeeName(row.employee)} ${toCalendarDate(row.date)}`,
        action,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }
}

function toDto(row: Row): CorrectionDto {
  const undo = row.undo as unknown as Undo | null;
  const original = undo
    ? undo.session && {
        inAt: new Date(undo.session.inAt),
        outAt: undo.session.outAt ? new Date(undo.session.outAt) : null,
      }
    : row.session;
  return {
    id: row.id,
    employee: employeeRef(row.employee),
    date: toCalendarDate(row.date),
    type: row.type,
    sessionId: row.sessionId,
    originalInAt: original?.inAt ?? null,
    originalOutAt: original?.outAt ?? null,
    inAt: row.inAt,
    outAt: row.outAt,
    note: row.note,
    status: row.status,
    comment: row.comment,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt,
    createdAt: row.createdAt,
  };
}

const snapshot = (row: Row): AuditSnapshot => ({
  type: row.type,
  in: row.inAt?.toISOString() ?? null,
  out: row.outAt?.toISOString() ?? null,
  note: row.note,
  status: row.status,
  comment: row.comment,
});
