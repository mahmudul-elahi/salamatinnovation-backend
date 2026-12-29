import { AttendanceStatus, PunchBehavior } from '@prisma/client';
import { fromCalendarDate } from '../../common/time/calendar-date.js';
import type { AwayDay } from './away-days.js';
import type { ShiftHours } from '../employees/work-shift-time.js';
import { hoursOfDay, nextDay, scheduledMinutes } from './attendance-rules.js';

/**
 * One day of an employee on the report. Codes: P present, L present but
 * late, A absent, OFF a day off, H a holiday, LV on leave all day. Days
 * without one have no code yet (today before the first punch, the future),
 * or never had (before they joined, after they left, no shift).
 *
 * Coming in wins over everything; then a manager's mark, the day off, the
 * holiday and the leave.
 */
export type DayCode = 'P' | 'L' | 'A' | 'OFF' | 'H' | 'LV' | null;

/** Statuses that count as worked. */
export const COUNTED: AttendanceStatus[] = [
  AttendanceStatus.APPROVED,
  AttendanceStatus.PENDING,
];

export interface WorkedDay {
  id: string;
  behavior: PunchBehavior;
  scheduledMinutes: number;
  workedSeconds: number;
  isHalfDay: boolean;
}

export interface MonthDay {
  date: string;
  code: DayCode;
  behavior: PunchBehavior | null;
  attendanceId: string | null;
  scheduledMinutes: number;
  workedSeconds: number;
  overtimeSeconds: number;
  /** Paid leave, hours and half days included; up to today. */
  leaveSeconds: number;
  /** Over, and worked for half a day only (the shift's halfDayHours). */
  isHalfDay: boolean;
  /** The holiday, the leave type, or the note of a manager's mark. */
  label: string | null;
}

/** Every day of "2026-12". */
export function daysOf(month: string): string[] {
  const days: string[] = [];
  for (let d = `${month}-01`; d.startsWith(month); d = nextDay(d)) days.push(d);
  return days;
}

export const overtime = (workedSeconds: number, minutes: number): number =>
  Math.max(0, workedSeconds - minutes * 60);

export function monthDays(
  days: readonly string[],
  input: {
    shift: ShiftHours | null;
    /** Shifts swapped with someone, by day. */
    swapped?: ReadonlyMap<string, ShiftHours>;
    /** By day, rejected and cancelled ones left out. */
    worked: ReadonlyMap<string, WorkedDay>;
    away?: ReadonlyMap<string, AwayDay>;
    /** First and last day of work, and today at the company. */
    joined: string;
    left: string | null;
    today: string;
  },
): MonthDay[] {
  const { worked, joined, left, today } = input;
  return days.map((date) => {
    const shift = input.swapped?.get(date) ?? input.shift;
    const employed = date >= joined && (!left || date <= left);
    const away = employed ? input.away?.get(date) : undefined;
    const leave = away?.leave;
    const label =
      (away?.mark ? away.mark.note : (away?.holiday?.name ?? leave?.name)) ??
      null;
    const minutes = scheduledMinutes(shift, date);
    const partSeconds =
      !leave?.isPaid || leave.part === 'full' || date > today
        ? 0
        : leave.part === 'half'
          ? minutes * 30
          : leave.part;

    const day = worked.get(date);
    if (day) {
      return {
        date,
        code: day.behavior === PunchBehavior.LATE ? 'L' : 'P',
        behavior: day.behavior,
        attendanceId: day.id,
        scheduledMinutes: day.scheduledMinutes,
        workedSeconds: day.workedSeconds,
        overtimeSeconds: overtime(day.workedSeconds, day.scheduledMinutes),
        leaveSeconds: partSeconds,
        isHalfDay: day.isHalfDay && date < today,
        label,
      };
    }
    const off = employed && shift && !hoursOfDay(shift, date);
    const missed = employed && shift && date < today;
    const code: DayCode =
      away?.mark?.code ??
      (off
        ? 'OFF'
        : away?.holiday
          ? 'H'
          : leave?.part === 'full'
            ? 'LV'
            : missed
              ? 'A'
              : null);
    const onLeave = code === 'LV' && date <= today;
    return {
      date,
      code,
      behavior: null,
      attendanceId: null,
      scheduledMinutes: code === 'A' || onLeave ? minutes : 0,
      workedSeconds: 0,
      overtimeSeconds: 0,
      leaveSeconds:
        onLeave && leave?.isPaid
          ? minutes * 60
          : code === 'A' && !away?.mark
            ? partSeconds
            : 0,
      isHalfDay: false,
      label,
    };
  });
}

export interface MonthTotals {
  present: number;
  early: number;
  regular: number;
  late: number;
  halfDays: number;
  absent: number;
  off: number;
  holiday: number;
  /** Whole days, paid or not. */
  leave: number;
  scheduledSeconds: number;
  workedSeconds: number;
  overtimeSeconds: number;
  leaveSeconds: number;
}

export function monthTotals(days: readonly MonthDay[]): MonthTotals {
  const count = (test: (day: MonthDay) => boolean) => days.filter(test).length;
  const sum = (of: (day: MonthDay) => number) =>
    days.reduce((total, day) => total + of(day), 0);
  return {
    present: count((d) => d.behavior !== null),
    early: count((d) => d.behavior === PunchBehavior.EARLY),
    regular: count((d) => d.behavior === PunchBehavior.REGULAR),
    late: count((d) => d.behavior === PunchBehavior.LATE),
    halfDays: count((d) => d.isHalfDay),
    absent: count((d) => d.code === 'A'),
    off: count((d) => d.code === 'OFF'),
    holiday: count((d) => d.code === 'H'),
    leave: count((d) => d.code === 'LV'),
    scheduledSeconds: sum((d) => d.scheduledMinutes * 60),
    workedSeconds: sum((d) => d.workedSeconds),
    overtimeSeconds: sum((d) => d.overtimeSeconds),
    leaveSeconds: sum((d) => d.leaveSeconds),
  };
}

/** Laravel's attendance stats: shares of the marked days, and availability. */
export function monthStats(totals: MonthTotals, thresholdPercent: number) {
  const marked = totals.present + totals.absent;
  const share = (n: number, of: number, digits: number) =>
    of > 0 ? Number(((n / of) * 100).toFixed(digits)) : 0;
  const availability = share(totals.workedSeconds, totals.scheduledSeconds, 2);
  return {
    percent: {
      early: share(totals.early, marked, 1),
      regular: share(totals.regular, marked, 1),
      late: share(totals.late, marked, 1),
      absent: share(totals.absent, marked, 1),
    },
    balanceSeconds: Math.max(
      0,
      totals.scheduledSeconds - totals.workedSeconds - totals.leaveSeconds,
    ),
    availabilityPercent: availability,
    thresholdPercent,
    availability:
      thresholdPercent > 0 && totals.scheduledSeconds > 0
        ? availability >= thresholdPercent
          ? ('good' as const)
          : ('bad' as const)
        : null,
  };
}

/** The weekday's three letters, for report headings. */
export const weekdayShort = (day: string): string =>
  fromCalendarDate(day).toLocaleDateString('en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  });
