import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { OnOneInstance } from '@nestjs/locks';
import { Cron } from '@nestjs/schedule';
import {
  AuditAction,
  LeaveGrantKind,
  LeaveStatus,
  type LeaveType,
  Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  fromCalendarDate,
  toCalendarDate,
  todayIn,
} from '../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  AttendanceSupport,
  employeeName,
  type Worker,
} from '../attendance/services/attendance-support.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import type {
  AdjustAllowanceDto,
  GrantResultDto,
  LeaveAllowancesDto,
  LeaveTypeDto,
} from './dto/leave.dto.js';
import {
  accruals,
  isEligible,
  isUnlimited,
  leaveYear,
  type LeaveYear,
} from './leave-rules.js';

type Tx = Prisma.TransactionClient;

const sum = (rows: readonly { days: Prisma.Decimal }[]) =>
  rows.reduce((total, row) => total.plus(row.days), new Decimal(0));

const within = (year: LeaveYear) => ({
  gte: fromCalendarDate(year.start),
  lte: fromCalendarDate(year.end),
});

const yearBefore = (year: LeaveYear): string => {
  const day = new Date(+fromCalendarDate(year.start) - 86_400_000);
  return toCalendarDate(day);
};

/** What employees earned, took and have left; and the job that grants it. */
@Injectable()
export class AllowancesService {
  private readonly logger = new Logger(AllowancesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly support: AttendanceSupport,
    private readonly audit: AuditService,
  ) {}

  async today(): Promise<string> {
    return toCalendarDate(todayIn(await this.support.companyZone()));
  }

  async year(day: string): Promise<LeaveYear> {
    return leaveYear((await this.support.hr()).leaveYearStartMonth, day);
  }

  /** The running leave year: types granted, used, or open without limit. */
  async list(employeeId: string): Promise<LeaveAllowancesDto> {
    const worker = await this.support.worker(employeeId);
    const hr = await this.support.hr();
    const year = await this.year(await this.today());
    const [types, grants, requests] = await Promise.all([
      this.prisma.leaveType.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.leaveGrant.findMany({
        where: { employeeId, periodStart: within(year) },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          employeeId,
          startDate: within(year),
          status: { in: [LeaveStatus.APPROVED, LeaveStatus.PENDING] },
        },
        select: { leaveTypeId: true, days: true, status: true },
      }),
    ]);
    const items = types.flatMap((type) => {
      const own = grants.filter((g) => g.leaveTypeId === type.id);
      const asked = requests.filter((r) => r.leaveTypeId === type.id);
      const offered =
        type.isEnabled &&
        isUnlimited(type) &&
        isEligible(type, worker.statusId, hr);
      if (!own.length && !asked.length && !offered) return [];
      const kind = (k: LeaveGrantKind) => sum(own.filter((g) => g.kind === k));
      const status = (s: LeaveStatus) =>
        sum(asked.filter((r) => r.status === s));
      const earned = sum(own);
      const used = status(LeaveStatus.APPROVED);
      const pending = status(LeaveStatus.PENDING);
      return [
        {
          leaveType: typeDto(type),
          earned: earned.toNumber(),
          carriedForward: kind(LeaveGrantKind.CARRY_FORWARD).toNumber(),
          adjusted: kind(LeaveGrantKind.ADJUSTMENT).toNumber(),
          used: used.toNumber(),
          pending: pending.toNumber(),
          available: isUnlimited(type)
            ? null
            : earned.minus(used).minus(pending).toNumber(),
        },
      ];
    });
    return { yearStart: year.start, yearEnd: year.end, items };
  }

  /**
   * Days left in the leave year `start` is in, for leave until `end`. What
   * will be granted by then counts, so leave can be booked ahead. Null: no
   * limit.
   */
  async left(
    tx: Tx,
    worker: Worker,
    type: LeaveType,
    { start, end }: LeaveYear,
    { withPending, exceptId }: { withPending: boolean; exceptId?: string },
  ): Promise<Decimal | null> {
    if (isUnlimited(type)) return null;
    const year = await this.year(start);
    const where = { employeeId: worker.userId, leaveTypeId: type.id };
    const grants = await tx.leaveGrant.findMany({
      where: { ...where, periodStart: within(year) },
    });
    const taken = await tx.leaveRequest.findMany({
      where: {
        ...where,
        id: exceptId && { not: exceptId },
        startDate: within(year),
        status: {
          in: withPending
            ? [LeaveStatus.APPROVED, LeaveStatus.PENDING]
            : [LeaveStatus.APPROVED],
        },
      },
      select: { days: true },
    });
    const granted = new Set(
      grants
        .filter((g) => g.kind === LeaveGrantKind.ACCRUAL)
        .map((g) => toCalendarDate(g.periodStart)),
    );
    return accruals(
      { ...type, days: type.days.toString() },
      year,
      toCalendarDate(worker.joiningDate),
      end,
    )
      .filter(({ periodStart }) => !granted.has(periodStart))
      .reduce((total, { days }) => total.plus(days), sum(grants))
      .minus(sum(taken));
  }

  async adjust(
    actor: AuthenticatedUser,
    scope: BranchScope,
    employeeId: string,
    leaveTypeId: string,
    dto: AdjustAllowanceDto,
  ): Promise<LeaveAllowancesDto> {
    const worker = await this.support.manageable(actor, scope, employeeId);
    const type = await this.prisma.leaveType.findUnique({
      where: { id: leaveTypeId },
    });
    if (!type) throw new NotFoundException('Leave type not found.');
    const year = await this.year(await this.today());
    const key = {
      employeeId,
      leaveTypeId,
      kind: LeaveGrantKind.ADJUSTMENT,
      periodStart: fromCalendarDate(year.start),
    };
    const where = { employeeId_leaveTypeId_kind_periodStart: key };
    await this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, employeeId);
      const before = await tx.leaveGrant.findUnique({ where });
      const data = { days: dto.days, note: dto.note ?? null };
      if (dto.days !== 0) {
        await tx.leaveGrant.upsert({
          where,
          update: data,
          create: { ...key, ...data },
        });
      } else if (before) {
        await tx.leaveGrant.delete({ where });
      } else {
        return;
      }
      await this.audit.record(
        {
          entityType: AuditEntity.LeaveAllowance,
          entityId: employeeId,
          entityLabel: `${employeeName(worker)} ${type.name} ${year.start}`,
          action: AuditAction.UPDATED,
          before: {
            days: before?.days.toString() ?? '0',
            note: before?.note ?? null,
          },
          after: { days: String(dto.days), note: data.note },
        },
        tx,
      );
    });
    return this.list(employeeId);
  }

  /** Nightly, so new months and new employees need nobody. */
  @Cron('30 0 * * *', { name: 'leave-grant' })
  @OnOneInstance({ key: 'leave:grant' })
  async runNightly(): Promise<void> {
    const { granted, carried } = await this.grant();
    if (granted + carried > 0) {
      this.logger.log(`[JOB] Leave: ${granted} granted, ${carried} carried.`);
    }
  }

  /**
   * Laravel's AssignEmployeeLeavesJob: every active employee gets the
   * enabled types their status allows, for each period of the leave year
   * that has begun. What is there stays as it is, so it can run any time.
   */
  async grant(): Promise<GrantResultDto> {
    const hr = await this.support.hr();
    const today = await this.today();
    const year = leaveYear(hr.leaveYearStartMonth, today);
    const [types, employees] = await Promise.all([
      this.prisma.leaveType.findMany({ where: { isEnabled: true } }),
      this.prisma.employee.findMany({
        where: { user: { isActive: true, deletedAt: null } },
        select: { userId: true, statusId: true, joiningDate: true },
      }),
    ]);
    const pairs = types.flatMap((type) =>
      employees
        .filter((e) => isEligible(type, e.statusId, hr))
        .map((employee) => ({ type, employee })),
    );
    const rows = pairs.flatMap(({ type, employee }) =>
      accruals(
        { ...type, days: type.days.toString() },
        year,
        toCalendarDate(employee.joiningDate),
        today,
      ).map(({ periodStart, days }) => ({
        employeeId: employee.userId,
        leaveTypeId: type.id,
        kind: LeaveGrantKind.ACCRUAL,
        periodStart: fromCalendarDate(periodStart),
        days: days.toString(),
      })),
    );
    let granted = 0;
    for (let i = 0; i < rows.length; i += 1000) {
      granted += (
        await this.prisma.leaveGrant.createMany({
          data: rows.slice(i, i + 1000),
          skipDuplicates: true,
        })
      ).count;
    }
    const carried = await this.carryForward(
      year,
      pairs.filter(({ type }) => type.carryForward),
    );
    return { granted, carried };
  }

  /**
   * What was left last leave year. Worked out again each time, as leave
   * taken then can still be approved or taken back.
   */
  private async carryForward(
    year: LeaveYear,
    pairs: { type: LeaveType; employee: { userId: string } }[],
  ): Promise<number> {
    if (pairs.length === 0) return 0;
    const last = await this.year(yearBefore(year));
    const leaveTypeId = { in: [...new Set(pairs.map((p) => p.type.id))] };
    const by = ['employeeId', 'leaveTypeId'] as const;
    const [earned, used, existing] = await Promise.all([
      this.prisma.leaveGrant.groupBy({
        by: [...by],
        where: { leaveTypeId, periodStart: within(last) },
        _sum: { days: true },
      }),
      this.prisma.leaveRequest.groupBy({
        by: [...by],
        where: {
          leaveTypeId,
          startDate: within(last),
          status: LeaveStatus.APPROVED,
        },
        _sum: { days: true },
      }),
      this.prisma.leaveGrant.findMany({
        where: {
          leaveTypeId,
          kind: LeaveGrantKind.CARRY_FORWARD,
          periodStart: fromCalendarDate(year.start),
        },
      }),
    ]);
    const keyOf = (row: { employeeId: string; leaveTypeId: string }) =>
      `${row.employeeId}:${row.leaveTypeId}`;
    const usedBy = new Map(used.map((r) => [keyOf(r), r._sum.days]));
    const earnedBy = new Map(earned.map((r) => [keyOf(r), r._sum.days]));
    const carriedBy = new Map(existing.map((r) => [keyOf(r), r.days]));
    let changed = 0;
    for (const { type, employee } of pairs) {
      const key = { employeeId: employee.userId, leaveTypeId: type.id };
      const days = Decimal.max(
        0,
        new Decimal(earnedBy.get(keyOf(key))?.toString() ?? 0).minus(
          usedBy.get(keyOf(key))?.toString() ?? 0,
        ),
      );
      const current = carriedBy.get(keyOf(key));
      if (days.eq(current?.toString() ?? 0)) continue;
      const id = {
        ...key,
        kind: LeaveGrantKind.CARRY_FORWARD,
        periodStart: fromCalendarDate(year.start),
      };
      await this.prisma.leaveGrant.upsert({
        where: { employeeId_leaveTypeId_kind_periodStart: id },
        update: { days: days.toString() },
        create: { ...id, days: days.toString() },
      });
      changed++;
    }
    return changed;
  }
}

export const typeDto = (type: LeaveType): LeaveTypeDto => ({
  id: type.id,
  name: type.name,
  isPaid: type.isPaid,
  accrual: type.accrual,
  days: type.days.toNumber(),
  carryForward: type.carryForward,
  prorate: type.prorate,
  isEnabled: type.isEnabled,
});
