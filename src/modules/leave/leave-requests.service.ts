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
  LeaveDuration,
  LeaveStatus,
  type LeaveType,
  type Prisma,
} from '@prisma/client';
import { hasPermission } from '../../common/authorization/can-grant.js';
import { createPaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import { PrismaService } from '../../database/prisma.service.js';
import { userRefSelect } from '../accounting/dto/common.dto.js';
import { hoursOfDay } from '../attendance/attendance-rules.js';
import {
  AttendanceSupport,
  employeeName,
  employeeRef,
  employeeRefSelect,
  hoursOf,
  shiftOptions,
  type Worker,
} from '../attendance/services/attendance-support.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import {
  holidaysByDay,
  loadHolidays,
} from '../communications/holiday-dates.js';
import {
  attachmentInclude,
  HrAttachmentsService,
} from '../communications/hr-attachments.service.js';
import {
  accessScope,
  listScope,
  searchFilter,
} from '../employees/services/employees.service.js';
import { AllowancesService } from './allowances.service.js';
import type {
  CreateLeaveRequestDto,
  LeaveQueryDto,
  LeaveRequestDto,
  LeaveSummaryDto,
  OwnLeaveQueryDto,
  ReviewLeaveDto,
  UpdateLeaveRequestDto,
} from './dto/leave.dto.js';
import { isEligible, leaveDays, monthEnd } from './leave-rules.js';
import {
  LEAVE_REVIEWED_EVENT,
  type LeaveReviewedEvent,
} from './leave.events.js';

type Tx = Prisma.TransactionClient;

const include = {
  employee: { select: employeeRefSelect },
  leaveType: true,
  reviewedBy: { select: userRefSelect },
  attachments: attachmentInclude,
} satisfies Prisma.LeaveRequestInclude;
type Row = Prisma.LeaveRequestGetPayload<{ include: typeof include }>;

/** Takes days: waiting or approved. */
const OPEN: LeaveStatus[] = [LeaveStatus.PENDING, LeaveStatus.APPROVED];

@Injectable()
export class LeaveRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: AttendanceSupport,
    private readonly allowances: AllowancesService,
    private readonly attachments: HrAttachmentsService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  listOwn(actor: AuthenticatedUser, query: OwnLeaveQueryDto) {
    return this.page({ employeeId: actor.id }, query);
  }

  list(scope: BranchScope, query: LeaveQueryDto) {
    return this.page(
      {
        employeeId: query.employeeId,
        employee: { AND: [listScope(scope), searchFilter(query.search)] },
      },
      query,
    );
  }

  /** An employee's requests that start in a month, counted by status. */
  async summary(employeeId: string, month?: string): Promise<LeaveSummaryDto> {
    const shown = month ?? (await this.allowances.today()).slice(0, 7);
    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        employeeId,
        startDate: {
          gte: fromCalendarDate(`${shown}-01`),
          lte: fromCalendarDate(monthEnd(`${shown}-01`)),
        },
      },
      include,
      orderBy: { createdAt: 'desc' },
    });
    const count = (status: LeaveStatus) =>
      rows.filter((row) => row.status === status).length;
    return {
      month: shown,
      counts: {
        pending: count(LeaveStatus.PENDING),
        approved: count(LeaveStatus.APPROVED),
        rejected: count(LeaveStatus.REJECTED),
        cancelled: count(LeaveStatus.CANCELLED),
      },
      requests: await Promise.all(rows.map((row) => this.toDto(row))),
    };
  }

  /** Your own, or one you may see with leave:read. */
  async findById(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<LeaveRequestDto> {
    return this.toDto(await this.load(actor, scope, id));
  }

  async create(
    actor: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateLeaveRequestDto,
  ): Promise<LeaveRequestDto> {
    const worker = await this.workerFor(
      actor,
      scope,
      dto.employeeId ?? actor.id,
    );
    const saved = await this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, worker.userId);
      const row = await tx.leaveRequest.create({
        data: {
          ...(await this.columns(tx, worker, dto)),
          employeeId: worker.userId,
        },
        include,
      });
      await this.record(tx, null, row);
      return row;
    });
    return this.toDto(saved);
  }

  async update(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateLeaveRequestDto,
  ): Promise<LeaveRequestDto> {
    const { employeeId } = await this.load(actor, scope, id);
    const worker = await this.workerFor(actor, scope, employeeId);
    const saved = await this.prisma.$transaction(async (tx) => {
      const before = await this.lockPending(tx, employeeId, id);
      const row = await tx.leaveRequest.update({
        where: { id },
        data: await this.columns(tx, worker, dto, id),
        include,
      });
      await this.record(tx, before, row);
      return row;
    });
    return this.toDto(saved);
  }

  async remove(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    const { employeeId, attachments } = await this.load(actor, scope, id);
    await this.workerFor(actor, scope, employeeId);
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockPending(tx, employeeId, id);
      await tx.leaveRequest.delete({ where: { id } });
      await this.record(tx, before, null);
    });
    await this.attachments.discard(attachments.map((a) => a.fileId));
  }

  /** Their own leave, until it begins. */
  async cancelOwn(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<LeaveRequestDto> {
    const today = fromCalendarDate(await this.allowances.today());
    const saved = await this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, actor.id);
      const before = await tx.leaveRequest.findFirst({
        where: { id, employeeId: actor.id },
        include,
      });
      if (!before) throw new NotFoundException('Leave request not found.');
      const started =
        before.status === LeaveStatus.APPROVED && before.startDate <= today;
      if (!OPEN.includes(before.status) || started) {
        throw new ConflictException(
          'Only waiting leave, or approved leave that has not begun, can be cancelled. Ask your manager.',
        );
      }
      const row = await tx.leaveRequest.update({
        where: { id },
        data: { status: LeaveStatus.CANCELLED },
        include,
      });
      await this.record(tx, before, row);
      return row;
    });
    return this.toDto(saved);
  }

  async review(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: ReviewLeaveDto,
  ): Promise<LeaveRequestDto> {
    const { employeeId } = await this.load(actor, scope, id);
    const worker = await this.support.manageable(actor, scope, employeeId);
    const { saved, decided } = await this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, employeeId);
      const before = await this.row(tx, id);
      const period = {
        start: toCalendarDate(before.startDate),
        end: toCalendarDate(before.endDate),
      };
      if (OPEN.includes(dto.status) && !OPEN.includes(before.status)) {
        await this.assertNoOverlap(tx, employeeId, period, id);
      }
      if (
        dto.status === LeaveStatus.APPROVED &&
        before.status !== LeaveStatus.APPROVED
      ) {
        await this.assertLeft(
          tx,
          worker,
          before.leaveType,
          period,
          before.days.toNumber(),
          { withPending: false, exceptId: id },
        );
      }
      const row = await tx.leaveRequest.update({
        where: { id },
        data: {
          status: dto.status,
          comment: dto.comment,
          reviewedById: actor.id,
          reviewedAt: new Date(),
        },
        include,
      });
      await this.record(tx, before, row);
      return { saved: row, decided: before.status !== row.status };
    });
    if (decided) {
      this.events.emit(LEAVE_REVIEWED_EVENT, {
        leaveRequestId: id,
        employeeId,
        leaveType: saved.leaveType.name,
        startDate: toCalendarDate(saved.startDate),
        endDate: toCalendarDate(saved.endDate),
        status: saved.status,
        comment: saved.comment,
      } satisfies LeaveReviewedEvent);
    }
    return this.toDto(saved);
  }

  async addAttachment(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    file: FileToUpload,
  ): Promise<LeaveRequestDto> {
    const { employeeId } = await this.load(actor, scope, id);
    await this.workerFor(actor, scope, employeeId);
    await this.attachments.add(
      actor.id,
      { leaveRequestId: id },
      file,
      async (tx, name) =>
        this.recordFile(
          tx,
          await this.lockPending(tx, employeeId, id),
          null,
          name,
        ),
    );
    return this.findById(actor, scope, id);
  }

  async removeAttachment(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    attachmentId: string,
  ): Promise<LeaveRequestDto> {
    const { employeeId } = await this.load(actor, scope, id);
    await this.workerFor(actor, scope, employeeId);
    await this.attachments.remove(
      { leaveRequestId: id },
      attachmentId,
      async (tx, name) =>
        this.recordFile(
          tx,
          await this.lockPending(tx, employeeId, id),
          name,
          null,
        ),
    );
    return this.findById(actor, scope, id);
  }

  // ---------------------------------------------------------------- checks

  /** Checks a request whole, and gives its columns. */
  private async columns(
    tx: Tx,
    worker: Worker,
    dto: UpdateLeaveRequestDto,
    exceptId?: string,
  ) {
    const multi = dto.duration === LeaveDuration.MULTI_DAY;
    const byHours = dto.duration === LeaveDuration.HOURS;
    const start = dto.startDate;
    const end = multi ? dto.endDate : start;
    if (!end) throw new BadRequestException('endDate: say the last day.');
    const length = +fromCalendarDate(end) - +fromCalendarDate(start);
    if (length < 0 || length > 365 * 86_400_000) {
      throw new BadRequestException(
        'endDate must be on or after startDate, within a year.',
      );
    }
    if (start < toCalendarDate(worker.joiningDate)) {
      throw new BadRequestException('startDate is before the joining date.');
    }
    if (
      byHours &&
      (!dto.startTime || !dto.endTime || dto.endTime <= dto.startTime)
    ) {
      throw new BadRequestException(
        'HOURS leave needs a startTime and a later endTime.',
      );
    }
    const type = await tx.leaveType.findUnique({
      where: { id: dto.leaveTypeId },
    });
    if (!type?.isEnabled) {
      throw new BadRequestException('leaveTypeId: no such open leave type.');
    }
    if (!isEligible(type, worker.statusId, await this.support.hr())) {
      throw new BadRequestException(
        `${type.name} is not for this employee status.`,
      );
    }

    const holidays = holidaysByDay(
      await loadHolidays(tx, start, end),
      start,
      end,
      worker.departmentId,
    );
    const shift = hoursOf(shiftOptions(worker)[0] ?? null);
    const days = leaveDays(
      dto.duration,
      start,
      end,
      (day) => holidays.has(day) || (shift !== null && !hoursOfDay(shift, day)),
    );
    if (days === 0) {
      throw new BadRequestException(
        'There is no working day in it: only days off and holidays.',
      );
    }
    const period = { start, end };
    await this.assertNoOverlap(tx, worker.userId, period, exceptId);
    await this.assertLeft(tx, worker, type, period, days, {
      withPending: true,
      exceptId,
    });
    return {
      leaveTypeId: type.id,
      duration: dto.duration,
      startDate: fromCalendarDate(start),
      endDate: fromCalendarDate(end),
      startTime: byHours ? dto.startTime! : null,
      endTime: byHours ? dto.endTime! : null,
      days,
      note: dto.note ?? null,
    };
  }

  private async assertNoOverlap(
    tx: Tx,
    employeeId: string,
    { start, end }: { start: string; end: string },
    exceptId?: string,
  ): Promise<void> {
    const other = await tx.leaveRequest.findFirst({
      where: {
        employeeId,
        id: exceptId && { not: exceptId },
        status: { in: OPEN },
        startDate: { lte: fromCalendarDate(end) },
        endDate: { gte: fromCalendarDate(start) },
      },
    });
    if (other) {
      throw new ConflictException(
        `There is ${other.status === LeaveStatus.PENDING ? 'waiting' : 'approved'} leave from ${toCalendarDate(other.startDate)} to ${toCalendarDate(other.endDate)} already.`,
      );
    }
  }

  private async assertLeft(
    tx: Tx,
    worker: Worker,
    type: LeaveType,
    period: { start: string; end: string },
    days: number,
    options: { withPending: boolean; exceptId?: string },
  ): Promise<void> {
    if ((await this.support.hr()).allowNegativeLeave) return;
    const left = await this.allowances.left(tx, worker, type, period, options);
    if (left?.lt(days)) {
      throw new ConflictException(
        `Not enough ${type.name}: ${left.toString()} day(s) left, ${days} asked for.`,
      );
    }
  }

  // ---------------------------------------------------------------- shared

  /** Yourself, or someone you manage with leave:write. */
  private async workerFor(
    actor: AuthenticatedUser,
    scope: BranchScope,
    employeeId: string,
  ): Promise<Worker> {
    if (employeeId === actor.id) return this.support.worker(employeeId);
    if (!hasPermission(actor, 'leave:write')) {
      throw new ForbiddenException('Leave for others needs leave:write.');
    }
    return this.support.manageable(actor, scope, employeeId);
  }

  private async page(
    where: Prisma.LeaveRequestWhereInput,
    query: OwnLeaveQueryDto,
  ) {
    const filter: Prisma.LeaveRequestWhereInput = {
      ...where,
      status: query.status,
      leaveTypeId: query.leaveTypeId,
      ...(query.from && { endDate: { gte: fromCalendarDate(query.from) } }),
      ...(query.to && { startDate: { lte: fromCalendarDate(query.to) } }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: filter,
        include,
        orderBy: [{ createdAt: query.sortOrder }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.leaveRequest.count({ where: filter }),
    ]);
    return createPaginatedResult(
      await Promise.all(rows.map((row) => this.toDto(row))),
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
    const row = await this.prisma.leaveRequest.findFirst({
      where: {
        id,
        OR: [
          { employeeId: actor.id },
          ...(hasPermission(actor, 'leave:read')
            ? [{ employee: accessScope(scope) }]
            : []),
        ],
      },
      include,
    });
    if (!row) throw new NotFoundException('Leave request not found.');
    return row;
  }

  private async row(tx: Tx, id: string): Promise<Row> {
    const row = await tx.leaveRequest.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException('Leave request not found.');
    return row;
  }

  private async lockPending(
    tx: Tx,
    employeeId: string,
    id: string,
  ): Promise<Row> {
    await this.support.lock(tx, employeeId);
    const row = await this.row(tx, id);
    if (row.status !== LeaveStatus.PENDING) {
      throw new ConflictException('The request has been decided already.');
    }
    return row;
  }

  private async toDto(row: Row): Promise<LeaveRequestDto> {
    const { id, name, isPaid } = row.leaveType;
    return {
      id: row.id,
      employee: employeeRef(row.employee),
      leaveType: { id, name, isPaid },
      duration: row.duration,
      startDate: toCalendarDate(row.startDate),
      endDate: toCalendarDate(row.endDate),
      startTime: row.startTime,
      endTime: row.endTime,
      days: row.days.toNumber(),
      note: row.note,
      status: row.status,
      comment: row.comment,
      reviewedBy: row.reviewedBy,
      reviewedAt: row.reviewedAt,
      attachments: await this.attachments.toDtos(row.attachments),
      createdAt: row.createdAt,
    };
  }

  private record(tx: Tx, before: Row | null, after: Row | null): Promise<void> {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        ...entity(row),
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

  private recordFile(
    tx: Tx,
    row: Row,
    before: string | null,
    after: string | null,
  ): Promise<void> {
    return this.audit.record(
      {
        ...entity(row),
        action: AuditAction.UPDATED,
        before: { attachment: before },
        after: { attachment: after },
      },
      tx,
    );
  }
}

const entity = (row: Row) => ({
  entityType: AuditEntity.LeaveRequest,
  entityId: row.id,
  entityLabel: `${employeeName(row.employee)} ${toCalendarDate(row.startDate)}`,
});

const snapshot = (row: Row): AuditSnapshot => ({
  leaveType: row.leaveType.name,
  duration: row.duration,
  startDate: toCalendarDate(row.startDate),
  endDate: toCalendarDate(row.endDate),
  startTime: row.startTime,
  endTime: row.endTime,
  days: row.days.toString(),
  note: row.note,
  status: row.status,
  comment: row.comment,
});
