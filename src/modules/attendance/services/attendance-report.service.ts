import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../../common/time/calendar-date.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import {
  EmployeesService,
  listScope,
  searchFilter,
} from '../../employees/services/employees.service.js';
import {
  COUNTED,
  daysOf,
  type MonthDay,
  monthDays,
  monthStats,
  monthTotals,
  weekdayShort,
  type WorkedDay,
} from '../attendance-month.js';
import { loadAwayDays } from '../away-days.js';
import { localClock } from '../attendance-rules.js';
import type {
  AttendanceReportDto,
  AttendanceReportQueryDto,
  AttendanceStatsDto,
  AttendanceSummaryDto,
  CalendarDto,
} from '../dto/attendance-report.dto.js';
import {
  AttendanceSupport,
  employeeRef,
  hoursOf,
  shiftInclude,
  shiftOptions,
  swappedHours,
  type Worker,
  work,
  workerSelect,
} from './attendance-support.js';

/** Attendance month by month: the report, and one employee's page. */
@Injectable()
export class AttendanceReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: AttendanceSupport,
    private readonly employees: EmployeesService,
  ) {}

  /** Active employees, and others who worked that month. */
  async report(
    scope: BranchScope,
    query: AttendanceReportQueryDto,
  ): Promise<AttendanceReportDto> {
    const today = await this.today();
    const month = query.month ?? today.slice(0, 7);
    const days = daysOf(month);
    const workers = await this.prisma.employee.findMany({
      where: {
        AND: [
          listScope(scope),
          searchFilter(query.search),
          {
            OR: [
              {
                user: { isActive: true, deletedAt: null },
                joiningDate: { lte: fromCalendarDate(days.at(-1)!) },
              },
              { attendanceDays: { some: inDays(days) } },
            ],
          },
        ],
        departmentId: query.departmentId,
      },
      select: workerSelect,
      orderBy: { employeeNo: 'asc' },
    });
    const months = await this.months(workers, days, today);
    const employees = workers.map((worker) => {
      const own = months.get(worker.userId)!;
      return { ...employeeRef(worker), days: own, totals: monthTotals(own) };
    });
    const sum = (key: 'present' | 'late' | 'absent' | 'leave') =>
      employees.reduce((total, e) => total + e.totals[key], 0);
    return {
      month,
      days: days.map((date, i) => ({
        date,
        weekday: weekdayShort(date),
        present: employees.filter((e) => e.days[i].behavior).length,
      })),
      employees,
      summary: {
        employees: employees.length,
        present: sum('present'),
        late: sum('late'),
        absent: sum('absent'),
        leave: sum('leave'),
      },
    };
  }

  /** 404 unless the employee is in the user's branches. */
  async assertVisible(scope: BranchScope, id: string): Promise<void> {
    await this.employees.load(scope, id, 'any');
  }

  async calendar(employeeId: string, month?: string): Promise<CalendarDto> {
    const today = await this.today();
    const shown = month ?? today.slice(0, 7);
    const worker = await this.support.worker(employeeId);
    const months = await this.months([worker], daysOf(shown), today);
    return { month: shown, days: months.get(employeeId)! };
  }

  async stats(employeeId: string, month?: string): Promise<AttendanceStatsDto> {
    const calendar = await this.calendar(employeeId, month);
    const totals = monthTotals(calendar.days);
    const { workAvailabilityPercent } = await this.support.hr();
    return {
      month: calendar.month,
      ...totals,
      ...monthStats(totals, workAvailabilityPercent),
    };
  }

  /** The strip on top of the employee's page. */
  async summary(employeeId: string): Promise<AttendanceSummaryDto> {
    const worker = await this.support.worker(employeeId);
    const [today, last] = await Promise.all([
      this.today(),
      this.prisma.attendanceDay.findFirst({
        where: { employeeId },
        orderBy: { date: 'desc' },
        select: { date: true },
      }),
    ]);
    const day =
      last &&
      (await this.support.day(
        this.prisma,
        employeeId,
        toCalendarDate(last.date),
      ));
    return {
      ...employeeRef(worker),
      workShift: shiftOptions(worker)[0]?.name ?? null,
      lastInAt: day?.sessions[0]?.inAt ?? null,
      lastOutAt: day?.sessions.findLast((s) => s.outAt)?.outAt ?? null,
      todaySeconds:
        day && toCalendarDate(day.date) === today
          ? work(day, await this.support.zoneOf(day.branch)).workedSeconds
          : 0,
    };
  }

  private async today(): Promise<string> {
    return localClock(await this.support.companyZone(), new Date()).day;
  }

  private async months(
    workers: Worker[],
    days: string[],
    today: string,
  ): Promise<Map<string, MonthDay[]>> {
    const rows = await this.prisma.attendanceDay.findMany({
      where: {
        ...inDays(days),
        employeeId: { in: workers.map((w) => w.userId) },
      },
      select: {
        id: true,
        employeeId: true,
        date: true,
        behavior: true,
        scheduledMinutes: true,
        branch: { select: { timezone: true } },
        workShift: { include: shiftInclude },
        sessions: { select: { inAt: true, outAt: true } },
      },
    });
    const away = await loadAwayDays(
      this.prisma,
      workers,
      days[0],
      days.at(-1)!,
    );
    const swapped = await this.support.swapped(
      this.prisma,
      workers.map((w) => w.userId),
      days[0],
      days.at(-1)!,
    );
    const companyZone = await this.support.companyZone();
    const byWorker = new Map<string, Map<string, WorkedDay>>();
    for (const row of rows) {
      const own = byWorker.get(row.employeeId) ?? new Map<string, WorkedDay>();
      byWorker.set(row.employeeId, own);
      const { workedSeconds, isHalfDay } = work(
        row,
        row.branch?.timezone ?? companyZone,
      );
      own.set(toCalendarDate(row.date), {
        id: row.id,
        behavior: row.behavior,
        scheduledMinutes: row.scheduledMinutes,
        workedSeconds,
        isHalfDay: isHalfDay && row.sessions.every((session) => session.outAt),
      });
    }
    return new Map(
      workers.map((worker) => {
        const ownDays =
          byWorker.get(worker.userId) ?? new Map<string, WorkedDay>();
        const { isActive, deletedAt } = worker.user;
        // Deactivated accounts carry no leaving date: their last day worked.
        const left = deletedAt
          ? toCalendarDate(deletedAt)
          : isActive
            ? null
            : (days.findLast((d) => ownDays.has(d)) ?? '0000-00-00');
        return [
          worker.userId,
          monthDays(days, {
            shift: hoursOf(shiftOptions(worker)[0] ?? null),
            swapped: swappedHours(swapped.get(worker.userId)),
            daysOff: worker.daysOff,
            worked: ownDays,
            away: away.get(worker.userId),
            joined: toCalendarDate(worker.joiningDate),
            left,
            today,
          }),
        ];
      }),
    );
  }
}

/** Days worked in the list of days. */
const inDays = (days: string[]) =>
  ({
    status: { in: COUNTED },
    date: {
      gte: fromCalendarDate(days[0]),
      lte: fromCalendarDate(days.at(-1)!),
    },
  }) satisfies Prisma.AttendanceDayWhereInput;
