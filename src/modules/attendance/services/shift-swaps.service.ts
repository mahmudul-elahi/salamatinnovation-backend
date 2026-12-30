import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditAction, type Prisma, ReviewStatus } from '@prisma/client';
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
import { daysOffSelect } from '../../employees/days-off.js';
import {
  accessScope,
  listScope,
  searchFilter,
} from '../../employees/services/employees.service.js';
import {
  SHIFT_SWAP_REVIEWED_EVENT,
  type ShiftSwapReviewedEvent,
} from '../attendance.events.js';
import { hoursOfDay, scheduledMinutes } from '../attendance-rules.js';
import type {
  CreateShiftSwapDto,
  OwnShiftSwapQueryDto,
  ShiftSwapDto,
  ShiftSwapQueryDto,
  SwapShiftDto,
} from '../dto/shift-swap.dto.js';
import {
  AttendanceSupport,
  employeeName,
  employeeRef,
  employeeRefSelect,
  hoursOf,
  shiftFor,
  shiftInclude,
  shiftOptions,
  type ShiftRow,
  type Worker,
} from './attendance-support.js';

type Tx = Prisma.TransactionClient;

const swapperSelect = { ...employeeRefSelect, daysOff: daysOffSelect } as const;

const include = {
  employee: { select: swapperSelect },
  otherEmployee: { select: swapperSelect },
  employeeShift: { include: shiftInclude },
  otherShift: { include: shiftInclude },
  requestedBy: { select: userRefSelect },
  reviewedBy: { select: userRefSelect },
} satisfies Prisma.ShiftSwapInclude;

type Row = Prisma.ShiftSwapGetPayload<{ include: typeof include }>;

/** Two employees working each other's shift, or day off, for a day. */
@Injectable()
export class ShiftSwapsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: AttendanceSupport,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  listOwn(
    actor: AuthenticatedUser,
    query: OwnShiftSwapQueryDto,
  ): Promise<PaginatedResult<ShiftSwapDto>> {
    return this.page([either({ userId: actor.id })], query);
  }

  list(
    scope: BranchScope,
    query: ShiftSwapQueryDto,
  ): Promise<PaginatedResult<ShiftSwapDto>> {
    return this.page(
      [
        either(listScope(scope)),
        either(searchFilter(query.search)),
        query.employeeId ? either({ userId: query.employeeId }) : {},
      ],
      query,
    );
  }

  async findById(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<ShiftSwapDto> {
    return toDto(await this.load(actor, scope, id));
  }

  async create(
    actor: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateShiftSwapDto,
  ): Promise<ShiftSwapDto> {
    const employeeId = dto.employeeId ?? actor.id;
    if (employeeId === dto.otherEmployeeId) {
      throw new BadRequestException('Choose two different employees.');
    }
    if (employeeId !== actor.id && !hasPermission(actor, 'attendance:write')) {
      throw new ForbiddenException('Swaps for others need attendance:write.');
    }
    const worker =
      employeeId === actor.id
        ? await this.support.worker(employeeId)
        : await this.support.manageable(actor, scope, employeeId);
    const other = await this.colleague(worker, dto.otherEmployeeId);
    for (const one of [worker, other]) {
      if (dto.date < toCalendarDate(one.joiningDate)) {
        throw new BadRequestException(
          `${one.user.name} had not joined by that date.`,
        );
      }
    }
    const employeeShift = usualShift(
      worker,
      dto.employeeShiftId,
      'employeeShiftId',
    );
    const otherShift = usualShift(other, dto.otherShiftId, 'otherShiftId');
    const worksThatDay = (who: Worker, shift: ShiftRow) =>
      shiftDto(shiftFor(who, shift, dto.date), dto.date).startTime !== null;
    if (
      employeeShift.id === otherShift.id &&
      worksThatDay(worker, employeeShift) === worksThatDay(other, otherShift)
    ) {
      throw new BadRequestException(
        `Both work the shift "${employeeShift.name}": there is nothing to swap.`,
      );
    }
    const date = fromCalendarDate(dto.date);
    return this.prisma.$transaction(async (tx) => {
      await this.lockBoth(tx, worker.userId, other.userId);
      const ids = [worker.userId, other.userId];
      const taken = await tx.shiftSwap.findFirst({
        where: {
          date,
          status: { in: [ReviewStatus.PENDING, ReviewStatus.APPROVED] },
          OR: [{ employeeId: { in: ids } }, { otherEmployeeId: { in: ids } }],
        },
        include,
      });
      if (taken) {
        const name =
          taken.employeeId === worker.userId ||
          taken.otherEmployeeId === worker.userId
            ? worker.user.name
            : other.user.name;
        throw new ConflictException(`${name} already has a swap on that day.`);
      }
      const saved = await tx.shiftSwap.create({
        data: {
          date,
          employeeId: worker.userId,
          employeeShiftId: employeeShift.id,
          otherEmployeeId: other.userId,
          otherShiftId: otherShift.id,
          reason: dto.reason,
          requestedById: actor.id,
        },
        include,
      });
      await this.record(tx, AuditAction.CREATED, null, saved);
      return toDto(saved);
    });
  }

  approve(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    comment: string | null,
  ): Promise<ShiftSwapDto> {
    return this.review(actor, scope, id, ReviewStatus.APPROVED, comment);
  }

  /** Also takes an approval back. */
  reject(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    comment: string | null,
  ): Promise<ShiftSwapDto> {
    return this.review(actor, scope, id, ReviewStatus.REJECTED, comment);
  }

  async remove(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    const row = await this.load(actor, scope, id);
    if (row.requestedById !== actor.id && row.employeeId !== actor.id) {
      if (!hasPermission(actor, 'attendance:write')) {
        throw new ForbiddenException(
          'Only who asked for the swap can withdraw it.',
        );
      }
      await this.support.manageable(actor, scope, row.employeeId);
    }
    await this.prisma.$transaction(async (tx) => {
      await this.lockBoth(tx, row.employeeId, row.otherEmployeeId);
      const before = await this.row(tx, id);
      if (before.status !== ReviewStatus.PENDING) {
        throw new ConflictException('The swap has been decided already.');
      }
      await tx.shiftSwap.delete({ where: { id } });
      await this.record(tx, AuditAction.DELETED, before, null);
    });
  }

  // --------------------------------------------------------------- review

  private async review(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    status: 'APPROVED' | 'REJECTED',
    comment: string | null,
  ): Promise<ShiftSwapDto> {
    const { employeeId, otherEmployeeId } = await this.load(actor, scope, id);
    await this.support.manageable(actor, scope, employeeId);
    await this.support.manageable(actor, scope, otherEmployeeId);
    const saved = await this.prisma.$transaction(async (tx) => {
      await this.lockBoth(tx, employeeId, otherEmployeeId);
      const before = await this.row(tx, id);
      const approve = status === ReviewStatus.APPROVED;
      if (
        before.status === status ||
        (approve && before.status !== ReviewStatus.PENDING)
      ) {
        throw new ConflictException('The swap has been decided already.');
      }
      const after = await tx.shiftSwap.update({
        where: { id },
        data: {
          status,
          comment,
          reviewedById: actor.id,
          reviewedAt: new Date(),
        },
        include,
      });
      if (approve || before.status === ReviewStatus.APPROVED) {
        const { employeeShift, otherShift } = ownShifts(before);
        await this.moveDay(
          tx,
          before,
          employeeId,
          approve ? otherShift : employeeShift,
        );
        await this.moveDay(
          tx,
          before,
          otherEmployeeId,
          approve ? employeeShift : otherShift,
        );
      }
      await this.record(tx, AuditAction.UPDATED, before, after);
      return after;
    });
    this.events.emit(SHIFT_SWAP_REVIEWED_EVENT, {
      shiftSwapId: id,
      employeeIds: [employeeId, otherEmployeeId],
      date: toCalendarDate(saved.date),
      status: saved.status,
      comment,
    } satisfies ShiftSwapReviewedEvent);
    return toDto(saved);
  }

  /** Attendance already there gets the shift worked that day. */
  private async moveDay(
    tx: Tx,
    swap: Row,
    employeeId: string,
    shift: ShiftRow,
  ): Promise<void> {
    const date = toCalendarDate(swap.date);
    const before = await this.support.day(tx, employeeId, date);
    if (!before) return;
    const first = before.sessions[0];
    const zone = await this.support.zoneOf(before.branch);
    await tx.attendanceDay.update({
      where: { id: before.id },
      data: {
        workShiftId: shift.id,
        scheduledMinutes: scheduledMinutes(hoursOf(shift), date),
        behavior: first
          ? await this.support.behavior(shift, date, zone, first.inAt)
          : before.behavior,
      },
    });
    await this.support.record(
      tx,
      before,
      await this.support.day(tx, employeeId, date),
    );
  }

  // --------------------------------------------------------------- shared

  /** An active employee who works in one of the same branches. */
  private async colleague(worker: Worker, id: string): Promise<Worker> {
    const branchIds = worker.user.branches.map((b) => b.branch.id);
    const found = await this.prisma.employee.count({
      where: {
        userId: id,
        user: {
          isActive: true,
          deletedAt: null,
          branches: { some: { branchId: { in: branchIds } } },
        },
      },
    });
    if (found === 0) {
      throw new BadRequestException(
        'otherEmployeeId is not an active employee in the same branch.',
      );
    }
    return this.support.worker(id);
  }

  /** Always in the same order, so two requests cannot wait on each other. */
  private async lockBoth(tx: Tx, a: string, b: string): Promise<void> {
    for (const id of [a, b].sort()) await this.support.lock(tx, id);
  }

  private async page(
    filters: Prisma.ShiftSwapWhereInput[],
    query: OwnShiftSwapQueryDto,
  ): Promise<PaginatedResult<ShiftSwapDto>> {
    const where: Prisma.ShiftSwapWhereInput = {
      AND: filters,
      status: query.status,
      date: {
        gte: query.from ? fromCalendarDate(query.from) : undefined,
        lte: query.to ? fromCalendarDate(query.to) : undefined,
      },
    };
    const [rows, total] = await Promise.all([
      this.prisma.shiftSwap.findMany({
        where,
        include,
        orderBy: { createdAt: query.sortOrder === 'asc' ? 'asc' : 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.shiftSwap.count({ where }),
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
    const canRead = hasPermission(actor, 'attendance:read');
    const row = await this.prisma.shiftSwap.findFirst({
      where: {
        id,
        ...(!(canRead && scope.hasAllAccess) && {
          OR: [
            either({ userId: actor.id }),
            { requestedById: actor.id },
            ...(canRead ? [either(accessScope(scope))] : []),
          ],
        }),
      },
      include,
    });
    if (!row) throw new NotFoundException('Shift swap not found.');
    return row;
  }

  private async row(tx: Tx, id: string): Promise<Row> {
    const row = await tx.shiftSwap.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException('Shift swap not found.');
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
        entityType: AuditEntity.ShiftSwap,
        entityId: row.id,
        entityLabel: `${employeeName(row.employee)} and ${employeeName(row.otherEmployee)} ${toCalendarDate(row.date)}`,
        action,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }
}

/**
 * Swaps where one of the two matches. No filter stays no filter: Prisma
 * drops empty ones from an OR, which would then match nothing.
 */
const either = (who: Prisma.EmployeeWhereInput): Prisma.ShiftSwapWhereInput =>
  Object.keys(who).length === 0
    ? {}
    : { OR: [{ employee: who }, { otherEmployee: who }] };

function usualShift(
  worker: Worker,
  id: string | undefined,
  field: string,
): ShiftRow {
  const options = shiftOptions(worker);
  if (options.length === 0) {
    throw new BadRequestException(`${worker.user.name} has no work shift.`);
  }
  if (id) {
    const chosen = options.find((s) => s.id === id);
    if (!chosen) {
      throw new BadRequestException(
        `${field} is not a shift of ${worker.user.name}.`,
      );
    }
    return chosen;
  }
  if (options.length > 1) {
    throw new BadRequestException(
      `${worker.user.name} has several shifts; send ${field}.`,
    );
  }
  return options[0]!;
}

/** What each of the two works that day without the swap. */
function ownShifts(row: Row): {
  employeeShift: ShiftRow;
  otherShift: ShiftRow;
} {
  const date = toCalendarDate(row.date);
  return {
    employeeShift: shiftFor(row.employee, row.employeeShift, date),
    otherShift: shiftFor(row.otherEmployee, row.otherShift, date),
  };
}

function shiftDto(shift: ShiftRow, date: string): SwapShiftDto {
  const hours = hoursOfDay(hoursOf(shift), date);
  return {
    id: shift.id,
    name: shift.name,
    startTime: hours?.startTime ?? null,
    endTime: hours?.endTime ?? null,
  };
}

function toDto(row: Row): ShiftSwapDto {
  const date = toCalendarDate(row.date);
  const { employeeShift, otherShift } = ownShifts(row);
  return {
    id: row.id,
    date,
    employee: employeeRef(row.employee),
    employeeShift: shiftDto(employeeShift, date),
    otherEmployee: employeeRef(row.otherEmployee),
    otherShift: shiftDto(otherShift, date),
    reason: row.reason,
    status: row.status,
    comment: row.comment,
    requestedBy: row.requestedBy,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt,
    createdAt: row.createdAt,
  };
}

const snapshot = (row: Row): AuditSnapshot => ({
  date: toCalendarDate(row.date),
  employee: employeeName(row.employee),
  employeeShift: row.employeeShift.name,
  otherEmployee: employeeName(row.otherEmployee),
  otherShift: row.otherShift.name,
  reason: row.reason,
  status: row.status,
  comment: row.comment,
});
