import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import {
  AuditAction,
  type Prisma,
  type PunchBehavior,
  ReviewStatus,
} from '@prisma/client';
import {
  fromCalendarDate,
  previousDay,
  toCalendarDate,
} from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { branchRefSelect } from '../../accounting/dto/common.dto.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import {
  daysOffOn,
  daysOffSelect,
  withDaysOff,
} from '../../employees/days-off.js';
import { formatEmployeeCode } from '../../employees/employee-row.js';
import { DaysOffService } from '../../employees/services/days-off.service.js';
import { EmployeesService } from '../../employees/services/employees.service.js';
import { toShiftHours } from '../../employees/services/work-shifts.service.js';
import {
  fromTimeColumn,
  resolveWorkShift,
  type ShiftHours,
  type WeekdayName,
  WEEKDAYS,
} from '../../employees/work-shift-time.js';
import { FilesService, fileLinkSelect } from '../../files/files.service.js';
import { COMPANY_SETTINGS } from '../../settings/definitions/company.settings.js';
import { HR_SETTINGS } from '../../settings/definitions/hr.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import { overtime } from '../attendance-month.js';
import {
  behaviorAt,
  closedSeconds,
  type DayWork,
  dayWork,
  localClock,
  punchDay,
  scheduledMinutes,
  type ShiftRules,
} from '../attendance-rules.js';
import type {
  AttendanceBreakDto,
  AttendanceDto,
  BreakOptionDto,
  PunchPlaceDto,
} from '../dto/attendance.dto.js';

type Tx = Prisma.TransactionClient;

export const breakTimeSelect = {
  id: true,
  name: true,
  durationMinutes: true,
  startTime: true,
  endTime: true,
} satisfies Prisma.BreakTimeSelect;

export const shiftInclude = {
  days: true,
  breaks: { include: { breakTime: { select: breakTimeSelect } } },
} satisfies Prisma.WorkShiftInclude;

export type ShiftRow = Prisma.WorkShiftGetPayload<{
  include: typeof shiftInclude;
}>;

/** An employee as attendance needs them: names, shifts, branches. */
export const workerSelect = {
  userId: true,
  statusId: true,
  departmentId: true,
  employeeNo: true,
  joiningDate: true,
  department: {
    select: {
      name: true,
      workShifts: {
        select: { workShift: { include: shiftInclude } },
        orderBy: { workShift: { name: 'asc' } },
      },
    },
  },
  designation: { select: { name: true } },
  workShift: { include: shiftInclude },
  daysOff: daysOffSelect,
  user: {
    select: {
      name: true,
      isActive: true,
      deletedAt: true,
      branches: {
        where: { branch: { isActive: true } },
        select: { branch: { select: { id: true, timezone: true } } },
        orderBy: { branch: { code: 'asc' } },
      },
    },
  },
} satisfies Prisma.EmployeeSelect;

export type Worker = Prisma.EmployeeGetPayload<{ select: typeof workerSelect }>;

export const employeeRefSelect = {
  userId: true,
  employeeNo: true,
  department: { select: { name: true } },
  designation: { select: { name: true } },
  user: { select: { name: true } },
} satisfies Prisma.EmployeeSelect;

type EmployeeRef = Prisma.EmployeeGetPayload<{
  select: typeof employeeRefSelect;
}>;

export const dayInclude = {
  employee: { select: employeeRefSelect },
  branch: { select: { ...branchRefSelect, timezone: true } },
  workShift: { include: shiftInclude },
  sessions: {
    include: {
      inSelfie: { select: fileLinkSelect },
      outSelfie: { select: fileLinkSelect },
    },
    orderBy: { inAt: 'asc' },
  },
  breaks: {
    include: { breakTime: { select: breakTimeSelect } },
    orderBy: { startedAt: 'asc' },
  },
} satisfies Prisma.AttendanceDayInclude;

export type DayRow = Prisma.AttendanceDayGetPayload<{
  include: typeof dayInclude;
}>;

/** What the attendance services share. */
@Injectable()
export class AttendanceSupport implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly employees: EmployeesService,
    private readonly daysOff: DaysOffService,
  ) {}

  onModuleInit(): void {
    this.daysOff.onChange((tx, employeeId, from) =>
      this.replanDays(tx, employeeId, from),
    );
  }

  hr() {
    return this.settings.get(HR_SETTINGS);
  }

  async companyZone(): Promise<string> {
    return (await this.settings.get(COMPANY_SETTINGS)).timeZone;
  }

  /** Where the day is clocked: its branch, else the company. */
  async zoneOf(branch: { timezone: string } | null): Promise<string> {
    return branch?.timezone ?? (await this.companyZone());
  }

  async worker(id: string): Promise<Worker> {
    const row = await this.prisma.employee.findUnique({
      where: { userId: id },
      select: workerSelect,
    });
    if (!row)
      throw new NotFoundException('You do not have an employee profile.');
    return row;
  }

  /** Someone whose attendance the user may change: never their own. */
  async manageable(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<Worker> {
    await this.employees.loadManageable(actor, scope, id, 'any');
    if (id === actor.id) {
      throw new ForbiddenException(
        'This has to be done by someone else for you.',
      );
    }
    return this.worker(id);
  }

  /**
   * The shifts of approved swaps, by employee and day, with the days off of
   * the person they swapped with.
   */
  async swapped(
    db: Tx,
    employeeIds: string[],
    from: string,
    to: string,
  ): Promise<Map<string, Map<string, ShiftRow>>> {
    const rows = await db.shiftSwap.findMany({
      where: {
        status: ReviewStatus.APPROVED,
        date: { gte: fromCalendarDate(from), lte: fromCalendarDate(to) },
        OR: [
          { employeeId: { in: employeeIds } },
          { otherEmployeeId: { in: employeeIds } },
        ],
      },
      include: {
        employeeShift: { include: shiftInclude },
        otherShift: { include: shiftInclude },
        employee: { select: { daysOff: daysOffSelect } },
        otherEmployee: { select: { daysOff: daysOffSelect } },
      },
    });
    const swapped = new Map<string, Map<string, ShiftRow>>();
    const put = (id: string, date: string, shift: ShiftRow) => {
      const own = swapped.get(id) ?? new Map<string, ShiftRow>();
      swapped.set(id, own.set(date, shift));
    };
    for (const row of rows) {
      const date = toCalendarDate(row.date);
      put(
        row.employeeId,
        date,
        shiftFor(row.otherEmployee, row.otherShift, date),
      );
      put(
        row.otherEmployeeId,
        date,
        shiftFor(row.employee, row.employeeShift, date),
      );
    }
    return swapped;
  }

  /** A shift picked for someone on a day, with the days off that count. */
  async asWorked(
    db: Tx,
    employeeId: string,
    shift: ShiftRow | null,
    date: string,
  ): Promise<ShiftRow | null> {
    if (!shift) return null;
    const swapped = (await this.swapped(db, [employeeId], date, date))
      .get(employeeId)
      ?.get(date);
    if (swapped) return withDaysOff(shift, swapped.weekendDays);
    const rows = await db.employeeDaysOff.findMany({
      where: { employeeId },
      ...daysOffSelect,
    });
    return shiftFor({ daysOff: rows }, shift, date);
  }

  /**
   * After someone's days off changed: days already worked that became a day
   * off, or stopped being one, get their hours and lateness anew. So does
   * who worked that person's shift in a swap. Other days stay as recorded.
   */
  private async replanDays(tx: Tx, employeeId: string, from: Date) {
    const swaps = await tx.shiftSwap.findMany({
      where: {
        status: ReviewStatus.APPROVED,
        date: { gte: from },
        OR: [{ employeeId }, { otherEmployeeId: employeeId }],
      },
      select: { date: true, employeeId: true, otherEmployeeId: true },
    });
    const days = await tx.attendanceDay.findMany({
      where: {
        OR: [
          { employeeId, date: { gte: from } },
          ...swaps.map((swap) => ({
            date: swap.date,
            employeeId:
              swap.employeeId === employeeId
                ? swap.otherEmployeeId
                : swap.employeeId,
          })),
        ],
      },
      include: dayInclude,
      orderBy: { date: 'asc' },
    });
    if (days.length === 0) return;
    const swapped = await this.swapped(
      tx,
      [...new Set(days.map((day) => day.employeeId))],
      toCalendarDate(from),
      toCalendarDate(days.at(-1)!.date),
    );
    const daysOff = await tx.employeeDaysOff.findMany({
      where: { employeeId },
      ...daysOffSelect,
    });
    for (const day of days) {
      if (!day.workShift) continue;
      const date = toCalendarDate(day.date);
      const swap = swapped.get(day.employeeId)?.get(date);
      const shift = swap
        ? withDaysOff(day.workShift, swap.weekendDays)
        : shiftFor({ daysOff }, day.workShift, date);
      const minutes = scheduledMinutes(hoursOf(shift), date);
      const wasOff = day.scheduledMinutes === 0;
      if (wasOff === (minutes === 0)) continue;
      const first = day.sessions[0];
      await tx.attendanceDay.update({
        where: { id: day.id },
        data: {
          scheduledMinutes: minutes,
          behavior:
            first &&
            (await this.behavior(
              shift,
              date,
              await this.zoneOf(day.branch),
              first.inAt,
            )),
        },
      });
      await this.record(tx, day, await this.day(tx, day.employeeId, date));
    }
  }

  /** The shift of a day: swapped, else the usual one. */
  async shiftOn(
    db: Tx,
    worker: Worker,
    date: string,
  ): Promise<ShiftRow | null> {
    const swapped = await this.swapped(db, [worker.userId], date, date);
    const [usual] = shiftOptions(worker);
    return (
      swapped.get(worker.userId)?.get(date) ??
      (usual ? shiftFor(worker, usual, date) : null)
    );
  }

  /** The day a punch now belongs to, and the shifts to pick from that day. */
  async punchShifts(
    db: Tx,
    worker: Worker,
    timeZone: string,
    now: Date,
    chosen?: ShiftRow | null,
  ): Promise<{ date: string; options: ShiftRow[] }> {
    const own = shiftOptions(worker);
    const today = localClock(timeZone, now).day;
    const yesterday = toCalendarDate(previousDay(fromCalendarDate(today)));
    const swapped = (
      await this.swapped(db, [worker.userId], yesterday, today)
    ).get(worker.userId);
    const usual = chosen ?? own[0];
    const late =
      swapped?.get(yesterday) ??
      (usual ? shiftFor(worker, usual, yesterday) : null);
    const date = punchDay(hoursOf(late), timeZone, now);
    const swap = swapped?.get(date);
    return {
      date,
      options: swap
        ? [swap]
        : own.map((shift) => shiftFor(worker, shift, date)),
    };
  }

  /** One punch or edit of an employee at a time. */
  async lock(tx: Tx, employeeId: string): Promise<void> {
    await tx.$queryRaw`
      SELECT "userId" FROM employees WHERE "userId" = ${employeeId} FOR UPDATE`;
  }

  day(tx: Tx, employeeId: string, date: string): Promise<DayRow | null> {
    return tx.attendanceDay.findUnique({
      where: { employeeId_date: { employeeId, date: fromCalendarDate(date) } },
      include: dayInclude,
    });
  }

  /** Opens the day; its first session comes right after. */
  async openDay(
    tx: Tx,
    input: {
      employeeId: string;
      date: string;
      branchId: string | null;
      shift: ShiftRow | null;
      behavior: PunchBehavior;
    },
  ): Promise<{ id: string }> {
    return tx.attendanceDay.create({
      data: {
        employeeId: input.employeeId,
        date: fromCalendarDate(input.date),
        branchId: input.branchId,
        workShiftId: input.shift?.id ?? null,
        scheduledMinutes: scheduledMinutes(hoursOf(input.shift), input.date),
        behavior: input.behavior,
      },
      select: { id: true },
    });
  }

  async behavior(
    shift: ShiftRow | null,
    date: string,
    timeZone: string,
    firstInAt: Date,
  ): Promise<PunchBehavior> {
    const { punchToleranceMinutes } = await this.hr();
    return behaviorAt(
      hoursOf(shift),
      date,
      timeZone,
      firstInAt,
      shift?.graceMinutes ?? punchToleranceMinutes,
    );
  }

  /** Records what changed on a day; null for a day that is not there. */
  async record(
    tx: Tx,
    before: DayRow | null,
    after: DayRow | null,
  ): Promise<void> {
    const row = after ?? before;
    if (!row) return;
    const zone = await this.zoneOf(row.branch);
    const action = !before
      ? AuditAction.CREATED
      : after
        ? AuditAction.UPDATED
        : AuditAction.DELETED;
    await this.audit.record(
      {
        entityType: AuditEntity.Attendance,
        entityId: row.id,
        entityLabel: `${employeeName(row.employee)} ${toCalendarDate(row.date)}`,
        action,
        ...(before && { before: snapshot(before, zone) }),
        ...(after && { after: snapshot(after, zone) }),
      },
      tx,
    );
  }

  async toDto(row: DayRow): Promise<AttendanceDto> {
    const zone = await this.zoneOf(row.branch);
    const { workedSeconds, paidBreakSeconds, isHalfDay } = work(row, zone);
    const date = toCalendarDate(row.date);
    return {
      id: row.id,
      employee: employeeRef(row.employee),
      date,
      timeZone: zone,
      branch: row.branch && {
        id: row.branch.id,
        code: row.branch.code,
        name: row.branch.name,
      },
      workShift: row.workShift && {
        id: row.workShift.id,
        name: row.workShift.name,
      },
      status: row.status,
      behavior: row.behavior,
      firstInAt: row.sessions[0]?.inAt ?? null,
      lastOutAt: row.sessions.findLast((s) => s.outAt)?.outAt ?? null,
      scheduledMinutes: row.scheduledMinutes,
      workedSeconds,
      paidBreakSeconds,
      breakSeconds: breakSeconds(row),
      overtimeSeconds: overtime(workedSeconds, row.scheduledMinutes),
      isHalfDay: isHalfDay && date < localClock(zone, new Date()).day,
      note: row.note,
      sessions: await Promise.all(
        row.sessions.map(async (s) => ({
          id: s.id,
          inAt: s.inAt,
          outAt: s.outAt,
          seconds: closedSeconds([{ from: s.inAt, to: s.outAt }]),
          workFromHome: s.workFromHome,
          inNote: s.inNote,
          outNote: s.outNote,
          inPlace: s.inMeta as PunchPlaceDto | null,
          outPlace: s.outMeta as PunchPlaceDto | null,
          inSelfieUrl: s.inSelfie && (await this.files.url(s.inSelfie)),
          outSelfieUrl: s.outSelfie && (await this.files.url(s.outSelfie)),
        })),
      ),
      breaks: row.breaks.map(breakDto),
    };
  }
}

/** A shift with this person's own days off on that day, if they have any. */
export const shiftFor = (
  { daysOff }: Pick<Worker, 'daysOff'>,
  shift: ShiftRow,
  date: string,
): ShiftRow => withDaysOff(shift, daysOffOn(daysOff, date));

/**
 * The shift of a day on record. Whether that was a day off is on record as
 * well: it has no scheduled minutes then, whatever the shift or the
 * employee's days off are now.
 */
export const shiftOfDay = (
  row: Pick<DayRow, 'workShift' | 'scheduledMinutes'>,
): ShiftRow | null =>
  row.workShift &&
  withDaysOff<ShiftRow>(
    row.workShift,
    row.scheduledMinutes > 0 ? [] : (WEEKDAYS as readonly WeekdayName[]),
  );

export const hoursOf = (shift: ShiftRow | null): ShiftHours | null =>
  shift && toShiftHours(shift);

/** The shift with what it says about lateness, half days and breaks. */
export const rulesOf = (shift: ShiftRow | null): ShiftRules | null =>
  shift && {
    hours: toShiftHours(shift),
    graceMinutes: shift.graceMinutes,
    halfDayMinutes: toMinutes(shift.halfDayHours),
    fullDayMinutes: toMinutes(shift.fullDayHours),
    fixedBreaks: shift.breaks.flatMap(({ breakTime }) => {
      const { startTime, endTime } = breakTimeRef(breakTime);
      return startTime && endTime ? [{ startTime, endTime }] : [];
    }),
  };

const toMinutes = (hours: Prisma.Decimal | null) =>
  hours && Math.round(hours.toNumber() * 60);

export const breakTimeRef = (
  row: Prisma.BreakTimeGetPayload<{ select: typeof breakTimeSelect }>,
): BreakOptionDto => ({
  id: row.id,
  name: row.name,
  durationMinutes: row.durationMinutes,
  startTime: row.startTime && fromTimeColumn(row.startTime),
  endTime: row.endTime && fromTimeColumn(row.endTime),
});

export const swappedHours = (
  shifts: ReadonlyMap<string, ShiftRow> | undefined,
): Map<string, ShiftHours> =>
  new Map(
    [...(shifts ?? [])].map(([date, shift]) => [date, toShiftHours(shift)]),
  );

/** The shifts to pick from: their own, else their department's. */
export function shiftOptions(worker: Worker): ShiftRow[] {
  const choice = resolveWorkShift(
    worker.workShift,
    worker.department.workShifts.map((d) => d.workShift),
  );
  if (choice.shift) return [choice.shift];
  return choice.source === 'choose' ? choice.options : [];
}

/** What was worked on a day clocked in this time zone. */
export const work = (
  row: {
    date: Date;
    scheduledMinutes: number;
    workShift: ShiftRow | null;
    sessions: { inAt: Date; outAt: Date | null }[];
  },
  timeZone: string,
): DayWork =>
  dayWork(
    rulesOf(shiftOfDay(row)),
    toCalendarDate(row.date),
    timeZone,
    row.sessions,
    row.scheduledMinutes,
  );

export const breakSeconds = (row: Pick<DayRow, 'breaks'>): number =>
  closedSeconds(row.breaks.map((b) => ({ from: b.startedAt, to: b.endedAt })));

export const breakDto = (
  row: DayRow['breaks'][number],
): AttendanceBreakDto => ({
  id: row.id,
  breakTime: row.breakTime && breakTimeRef(row.breakTime),
  startedAt: row.startedAt,
  endedAt: row.endedAt,
});

export const employeeRef = (row: EmployeeRef) => ({
  id: row.userId,
  code: formatEmployeeCode(row.employeeNo),
  name: row.user.name,
  department: row.department.name,
  designation: row.designation.name,
});

export const employeeName = (row: EmployeeRef): string =>
  `${formatEmployeeCode(row.employeeNo)} ${row.user.name}`;

function snapshot(row: DayRow, zone: string): AuditSnapshot {
  const time = (at: Date | null) => (at ? localClock(zone, at).time : '?');
  return {
    workShift: row.workShift?.name ?? null,
    status: row.status,
    behavior: row.behavior,
    note: row.note,
    sessions: row.sessions.map(
      (s) =>
        `${time(s.inAt)}-${time(s.outAt)}${s.workFromHome ? ' (home)' : ''}`,
    ),
    breaks: row.breaks.map(
      (b) =>
        `${b.breakTime?.name ?? 'Break'} ${time(b.startedAt)}-${time(b.endedAt)}`,
    ),
  };
}
