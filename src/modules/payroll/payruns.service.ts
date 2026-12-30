import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AuditAction,
  JobHistoryType,
  PayBasis,
  PayrunStatus,
  Prisma,
  PunchBehavior,
  SystemAccount,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { randomUUID } from 'node:crypto';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { PaginationDto } from '../../common/pagination/pagination.dto.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import { userRefSelect } from '../accounting/dto/common.dto.js';
import { lockedThrough } from '../accounting/ledger/closed-days.js';
import { JournalSource } from '../accounting/ledger/journal-sources.js';
import { credit, debit } from '../accounting/ledger/posting-rules.js';
import { PostingService } from '../accounting/ledger/posting.service.js';
import { AccountingSupport } from '../accounting/services/accounting-support.js';
import { COUNTED } from '../attendance/attendance-month.js';
import { dayLimits } from '../attendance/attendance-rules.js';
import { loadAwayDays } from '../attendance/away-days.js';
import {
  AttendanceSupport,
  hoursOf,
  rulesOf,
  shiftInclude,
  shiftOptions,
  swappedHours,
  work,
  workerSelect,
} from '../attendance/services/attendance-support.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { formatEmployeeCode } from '../employees/employee-row.js';
import { listScope } from '../employees/services/employees.service.js';
import { PayComponentsService } from './pay-components.service.js';
import {
  type Attended,
  calculatePay,
  payDays,
  type PayResult,
  type SkipReason,
} from './payroll-calculator.js';
import {
  PAYRUN_APPROVED_EVENT,
  type PayrunApprovedEvent,
} from './payroll.constants.js';
import type {
  CreatePayrunDto,
  PayrunDefaultsDto,
  PayrunDto,
  SkippedEmployeeDto,
} from './payroll.dto.js';
import {
  daysBetween,
  lastPeriod,
  type PayPeriod,
  periodName,
} from './payroll-period.js';

type Tx = Prisma.TransactionClient;

const MAX_DAYS = 92;

const include = {
  createdBy: { select: userRefSelect },
  approvedBy: { select: userRefSelect },
  payslips: { select: { netSalary: true, paymentId: true } },
} satisfies Prisma.PayrunInclude;
type Row = Prisma.PayrunGetPayload<{ include: typeof include }>;

const staffSelect = {
  ...workerSelect,
  salary: true,
  jobHistory: {
    where: { type: JobHistoryType.SALARY },
    select: { amount: true, startDate: true, endDate: true },
  },
} satisfies Prisma.EmployeeSelect;
type Staff = Prisma.EmployeeGetPayload<{ select: typeof staffSelect }>;

/**
 * Payruns whose payslips are all in branches the user may access. The
 * selected branch does not hide the others.
 */
export const payrunScope = (scope: BranchScope): Prisma.PayrunWhereInput =>
  scope.accessible === 'all'
    ? {}
    : { payslips: { every: { branchId: { in: [...scope.accessible] } } } };

@Injectable()
export class PayrunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly posting: PostingService,
    private readonly accounting: AccountingSupport,
    private readonly attendance: AttendanceSupport,
    private readonly components: PayComponentsService,
    private readonly events: EventEmitter2,
  ) {}

  async list(
    scope: BranchScope,
    query: PaginationDto,
  ): Promise<PaginatedResult<PayrunDto>> {
    const where = payrunScope(scope);
    const [rows, count] = await Promise.all([
      this.prisma.payrun.findMany({
        where,
        include,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.payrun.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      count,
      query.page,
      query.limit,
    );
  }

  async findById(scope: BranchScope, id: string): Promise<PayrunDto> {
    return toDto(await this.load(this.prisma, scope, id));
  }

  /** What a payrun without any options would do (Laravel default-preview). */
  async defaults(scope: BranchScope): Promise<PayrunDefaultsDto> {
    const hr = await this.attendance.hr();
    const period = await this.period({});
    return {
      ...period,
      basis: hr.payrunBasis,
      considerOvertime: hr.considerOvertime,
      employees: (await this.staff(scope, {}, period)).length,
      components: await this.components.defaults(),
    };
  }

  /** Works out a draft. Whoever gets no payslip is listed with the reason. */
  async create(
    actor: AuthenticatedUser,
    scope: BranchScope,
    dto: CreatePayrunDto,
  ): Promise<PayrunDto> {
    const hr = await this.attendance.hr();
    const period = await this.period(dto);
    const basis = dto.basis ?? hr.payrunBasis;
    const considerOvertime =
      basis !== PayBasis.NONE && (dto.considerOvertime ?? hr.considerOvertime);
    const components = await this.components.resolve(dto.components);
    const staff = await this.staff(scope, dto, period);
    const days = daysBetween(period);
    const attended = await this.attended(staff, period);
    const away = await loadAwayDays(this.prisma, staff, period.from, period.to);

    const swapped = await this.attendance.swapped(
      this.prisma,
      staff.map((w) => w.userId),
      period.from,
      period.to,
    );

    const pay = (worker: Staff): PayResult | SkipReason => {
      const salary = salaryOn(worker, period.to);
      if (!salary?.gt(0)) return 'NO_SALARY';
      if (worker.user.branches.length === 0) return 'NO_BRANCH';
      return calculatePay({
        days: payDays(days, {
          shift: hoursOf(shiftOptions(worker)[0] ?? null),
          swapped: swappedHours(swapped.get(worker.userId)),
          daysOff: worker.daysOff,
          attended: attended.get(worker.userId) ?? new Map<string, Attended>(),
          away: away.get(worker.userId)!,
          joined: toCalendarDate(worker.joiningDate),
          hourLeavePaysWholeDay: hr.hourLeavePaysWholeDay,
          dayOffRate: hr.dayOffPayMultiplier,
        }),
        monthlySalary: salary.toString(),
        basis,
        considerOvertime,
        latesPerLostDay: hr.latesPerLostDay,
        components,
      });
    };
    const results = staff.map((worker) => ({ worker, result: pay(worker) }));

    return this.prisma.$transaction(
      async (tx) => {
        // One payrun at a time, so nobody gets two payslips for a day.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('payrun', 0))::text`;
        const taken = new Set(
          (
            await tx.payslip.findMany({
              where: {
                employeeId: { in: staff.map((w) => w.userId) },
                periodStart: { lte: fromCalendarDate(period.to) },
                periodEnd: { gte: fromCalendarDate(period.from) },
              },
              select: { employeeId: true },
            })
          ).map((row) => row.employeeId),
        );
        const skipped: SkippedEmployeeDto[] = [];
        const paid: { id: string; worker: Staff; result: PayResult }[] = [];
        for (const { worker, result } of results) {
          const reason = taken.has(worker.userId) ? 'HAS_PAYSLIP' : result;
          if (typeof reason === 'string') {
            skipped.push({
              id: worker.userId,
              code: formatEmployeeCode(worker.employeeNo),
              name: worker.user.name,
              reason,
            });
          } else {
            paid.push({ id: randomUUID(), worker, result: reason });
          }
        }
        if (paid.length === 0) {
          const why = skipped
            .slice(0, 10)
            .map((s) => `${s.code} ${s.reason}`)
            .join(', ');
          throw new BadRequestException(
            `Nobody to pay for ${periodName(period)}${why && `: ${why}`}.`,
          );
        }
        const dates = {
          periodStart: fromCalendarDate(period.from),
          periodEnd: fromCalendarDate(period.to),
        };
        const { id } = await tx.payrun.create({
          data: {
            ...dates,
            name: `Payroll ${periodName(period)}`,
            basis,
            considerOvertime,
            note: dto.note ?? null,
            skipped: skipped as unknown as Prisma.InputJsonValue,
            createdById: actor.id,
          },
        });
        await tx.payslip.createMany({
          data: paid.map((slip) => ({
            ...dates,
            id: slip.id,
            payrunId: id,
            employeeId: slip.worker.userId,
            branchId: slip.worker.user.branches[0].branch.id,
            department: slip.worker.department.name,
            basicSalary: slip.result.basicSalary.toFixed(2),
            netSalary: slip.result.netSalary.toFixed(2),
            work: slip.result.work as unknown as Prisma.InputJsonValue,
          })),
        });
        await tx.payslipItem.createMany({
          data: paid.flatMap((slip) =>
            slip.result.items.map((item, index) => ({
              payslipId: slip.id,
              componentId: item.componentId,
              type: item.type,
              label: item.label,
              amount: item.amount.toFixed(2),
              sortOrder: index,
            })),
          ),
        });
        const saved = await this.load(tx, scope, id);
        await this.record(tx, null, saved);
        return toDto(saved);
      },
      { timeout: 60_000, maxWait: 15_000 },
    );
  }

  /** Posts the cost: Dr Salaries, Cr Salaries payable, per branch. */
  async approve(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<PayrunDto> {
    const { saved, employeeIds } = await this.prisma.$transaction(
      async (tx) => {
        const before = await this.lock(tx, scope, id);
        if (before.status !== PayrunStatus.DRAFT) {
          throw new ConflictException('This payrun is already approved.');
        }
        const slips = await tx.payslip.findMany({
          where: { payrunId: id },
          select: { employeeId: true, branchId: true, netSalary: true },
        });
        for (const [branchId, amount] of perBranch(slips)) {
          if (amount.isZero()) continue;
          await this.posting.post(tx, {
            branchId,
            date: await this.openDate(tx, branchId, before.periodEnd),
            sourceType: JournalSource.Payrun,
            sourceId: id,
            memo: before.name,
            userId: actor.id,
            lines: [
              debit({ system: SystemAccount.SALARIES }, amount),
              credit({ system: SystemAccount.SALARIES_PAYABLE }, amount),
            ],
          });
        }
        const row = await tx.payrun.update({
          where: { id },
          data: {
            status: PayrunStatus.APPROVED,
            approvedById: actor.id,
            approvedAt: new Date(),
          },
          include,
        });
        await this.record(tx, before, row);
        return { saved: row, employeeIds: slips.map((s) => s.employeeId) };
      },
    );
    this.events.emit(PAYRUN_APPROVED_EVENT, {
      payrunId: id,
      period: periodName(periodOf(saved)),
      employeeIds,
    } satisfies PayrunApprovedEvent);
    return toDto(saved);
  }

  /** Back to a draft, unless something was paid. */
  async reopen(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<PayrunDto> {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, scope, id);
      if (before.status !== PayrunStatus.APPROVED) {
        throw new ConflictException('This payrun is still a draft.');
      }
      if (before.payslips.some((slip) => slip.paymentId)) {
        throw new ConflictException(
          'Some of its payslips are paid. Void those payments first.',
        );
      }
      const entries = await tx.journalEntry.findMany({
        where: {
          sourceType: JournalSource.Payrun,
          sourceId: id,
          reversedBy: null,
        },
        select: { id: true, branchId: true, date: true },
      });
      for (const entry of entries) {
        await this.posting.reverse(tx, entry.id, {
          date: await this.openDate(tx, entry.branchId, entry.date),
          sourceType: JournalSource.PayrunReversal,
          sourceId: id,
          memo: before.name,
          userId: actor.id,
        });
      }
      await tx.payslip.updateMany({
        where: { payrunId: id },
        data: { sentAt: null },
      });
      const saved = await tx.payrun.update({
        where: { id },
        data: {
          status: PayrunStatus.DRAFT,
          approvedById: null,
          approvedAt: null,
        },
        include,
      });
      await this.record(tx, before, saved);
      return toDto(saved);
    });
  }

  /** Drafts only. */
  async remove(scope: BranchScope, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, scope, id);
      if (before.status !== PayrunStatus.DRAFT) {
        throw new ConflictException('Reopen the payrun before deleting it.');
      }
      await tx.payrun.delete({ where: { id } });
      await this.record(tx, before, null);
    });
  }

  /** The payrun, held until the transaction ends. */
  async lock(tx: Tx, scope: BranchScope, id: string): Promise<Row> {
    await tx.$queryRaw`SELECT id FROM payruns WHERE id = ${id} FOR UPDATE`;
    return this.load(tx, scope, id);
  }

  /** That day, or today when the branch has closed it or it is yet to come. */
  async openDate(tx: Tx, branchId: string, date: Date): Promise<Date> {
    const today = await this.accounting.today();
    const locked = await lockedThrough(tx, branchId);
    return date > today || (locked && date <= locked) ? today : date;
  }

  private async load(
    db: Pick<Tx, 'payrun'>,
    scope: BranchScope,
    id: string,
  ): Promise<Row> {
    const row = await db.payrun.findFirst({
      where: { AND: [{ id }, payrunScope(scope)] },
      include,
    });
    if (!row) throw new NotFoundException('Payrun not found.');
    return row;
  }

  private async period(dto: PartialPeriod): Promise<PayPeriod> {
    if (!dto.from && !dto.to) {
      const { payrunPeriod } = await this.attendance.hr();
      const today = toCalendarDate(await this.accounting.today());
      return lastPeriod(payrunPeriod, today);
    }
    if (!dto.from || !dto.to) {
      throw new BadRequestException('Send both from and to, or neither.');
    }
    const length =
      (+fromCalendarDate(dto.to) - +fromCalendarDate(dto.from)) / 86_400_000 +
      1;
    if (length < 1 || length > MAX_DAYS) {
      throw new BadRequestException(
        `to must be on or after from, at most ${MAX_DAYS} days in all.`,
      );
    }
    return { from: dto.from, to: dto.to };
  }

  /**
   * Active employees whose first branch (by code) is the selected one, or
   * one of the user's. Exclusions from the settings count only when nobody
   * is named, as in Laravel.
   */
  private async staff(
    scope: BranchScope,
    dto: Pick<CreatePayrunDto, 'departmentIds' | 'employeeIds'>,
    period: PayPeriod,
  ): Promise<Staff[]> {
    const hr = await this.attendance.hr();
    const { employeeIds, departmentIds } = dto;
    const who: Prisma.EmployeeWhereInput = employeeIds?.length
      ? { userId: { in: employeeIds } }
      : departmentIds?.length
        ? { departmentId: { in: departmentIds } }
        : {
            userId: { notIn: hr.payrunExcludedEmployeeIds },
            departmentId: { notIn: hr.payrunExcludedDepartmentIds },
            statusId: { notIn: hr.payrunExcludedStatusIds },
          };
    const rows = await this.prisma.employee.findMany({
      where: {
        AND: [listScope(scope), who],
        user: { isActive: true, deletedAt: null },
        joiningDate: { lte: fromCalendarDate(period.to) },
      },
      select: staffSelect,
      orderBy: { employeeNo: 'asc' },
    });
    const staff = rows.filter(({ user: { branches } }) => {
      const home = branches[0]?.branch.id;
      if (!home) return true;
      return scope.branchId ? home === scope.branchId : scope.canAccess(home);
    });
    const missing = new Set(employeeIds).size - staff.length;
    if (employeeIds?.length && missing > 0) {
      throw new BadRequestException(
        `employeeIds: ${missing} of them did not work here in that period, are not active, or belong to another branch.`,
      );
    }
    return staff;
  }

  private async attended(
    staff: Staff[],
    period: PayPeriod,
  ): Promise<Map<string, Map<string, Attended>>> {
    const rows = await this.prisma.attendanceDay.findMany({
      where: {
        employeeId: { in: staff.map((w) => w.userId) },
        status: { in: COUNTED },
        date: {
          gte: fromCalendarDate(period.from),
          lte: fromCalendarDate(period.to),
        },
      },
      select: {
        employeeId: true,
        date: true,
        behavior: true,
        scheduledMinutes: true,
        branch: { select: { timezone: true } },
        workShift: { include: shiftInclude },
        sessions: { select: { inAt: true, outAt: true } },
      },
    });
    const companyZone = await this.attendance.companyZone();
    const result = new Map<string, Map<string, Attended>>();
    for (const row of rows) {
      const own = result.get(row.employeeId) ?? new Map<string, Attended>();
      result.set(row.employeeId, own);
      own.set(toCalendarDate(row.date), {
        minutes: work(row, row.branch?.timezone ?? companyZone).payMinutes,
        scheduledMinutes: row.scheduledMinutes,
        late: row.behavior === PunchBehavior.LATE,
        limits: dayLimits(rulesOf(row.workShift), row.scheduledMinutes),
      });
    }
    return result;
  }

  private record(tx: Tx, before: Row | null, after: Row | null) {
    const row = (after ?? before)!;
    const snapshot = (r: Row) => ({
      status: r.status,
      period: periodName(periodOf(r)),
      basis: r.basis,
      considerOvertime: r.considerOvertime,
      note: r.note,
      payslips: r.payslips.length,
      totalNet: toDto(r).totalNet,
    });
    return this.audit.record(
      {
        entityType: AuditEntity.Payrun,
        entityId: row.id,
        entityLabel: row.name,
        action: !before
          ? AuditAction.CREATED
          : after
            ? AuditAction.UPDATED
            : AuditAction.DELETED,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
        sensitive: { totalNet: 'payroll:read' },
      },
      tx,
    );
  }
}

type PartialPeriod = Partial<PayPeriod>;

const periodOf = (row: { periodStart: Date; periodEnd: Date }): PayPeriod => ({
  from: toCalendarDate(row.periodStart),
  to: toCalendarDate(row.periodEnd),
});

/** The salary in force that day; before the first one, the present salary. */
function salaryOn(worker: Staff, day: string): Prisma.Decimal | null {
  const date = fromCalendarDate(day);
  const then = worker.jobHistory.find(
    (row) => row.startDate <= date && (!row.endDate || row.endDate >= date),
  );
  return then?.amount ?? worker.salary;
}

/** Net salaries per branch, in a fixed order. */
export function perBranch(
  slips: readonly { branchId: string; netSalary: Prisma.Decimal }[],
): [string, Decimal][] {
  const totals = new Map<string, Decimal>();
  for (const { branchId, netSalary } of slips) {
    const sum = totals.get(branchId) ?? new Decimal(0);
    totals.set(branchId, sum.plus(netSalary.toString()));
  }
  return [...totals].sort(([a], [b]) => a.localeCompare(b));
}

const toDto = (row: Row): PayrunDto => ({
  id: row.id,
  name: row.name,
  ...periodOf(row),
  basis: row.basis,
  considerOvertime: row.considerOvertime,
  note: row.note,
  status: row.status,
  payslips: row.payslips.length,
  paidPayslips: row.payslips.filter(
    (slip) =>
      slip.paymentId ||
      (row.status === PayrunStatus.APPROVED && slip.netSalary.isZero()),
  ).length,
  totalNet: row.payslips
    .reduce((sum, s) => sum.plus(s.netSalary.toString()), new Decimal(0))
    .toFixed(2),
  skipped: row.skipped as unknown as SkippedEmployeeDto[],
  createdBy: row.createdBy,
  approvedBy: row.approvedBy,
  approvedAt: row.approvedAt,
  createdAt: row.createdAt,
});
