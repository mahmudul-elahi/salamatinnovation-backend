import { AttendanceStatus, PunchBehavior } from '@prisma/client';
import { fromCalendarDate } from '../../common/time/calendar-date.js';
import type { ShiftHours } from '../employees/work-shift-time.js';
import { hoursOfDay, nextDay, scheduledMinutes } from './attendance-rules.js';

/**
 * One day of an employee on the report. Codes: P present, L present but
 * late, A absent, OFF a day off. Days without one have no code yet (today
 * before the first punch, the future), or never had (before they joined,
 * after they left, no shift).
 */
export type DayCode = 'P' | 'L' | 'A' | 'OFF' | null;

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
}

export interface MonthDay {
  date: string;
  code: DayCode;
  behavior: PunchBehavior | null;
  attendanceId: string | null;
  scheduledMinutes: number;
  workedSeconds: number;
  overtimeSeconds: number;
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
    /** By day, rejected and cancelled ones left out. */
    worked: ReadonlyMap<string, WorkedDay>;
    /** First and last day of work, and today at the company. */
    joined: string;
    left: string | null;
    today: string;
  },
): MonthDay[] {
  const { shift, worked, joined, left, today } = input;
  return days.map((date) => {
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
      };
    }
    const employed = shift && date >= joined && (!left || date <= left);
    const off = employed && !hoursOfDay(shift, date);
    const missed = employed && !off && date < today;
    return {
      date,
      code: off ? 'OFF' : missed ? 'A' : null,
      behavior: null,
      attendanceId: null,
      scheduledMinutes: missed ? scheduledMinutes(shift, date) : 0,
      workedSeconds: 0,
      overtimeSeconds: 0,
    };
  });
}

export interface MonthTotals {
  present: number;
  early: number;
  regular: number;
  late: number;
  absent: number;
  off: number;
  scheduledSeconds: number;
  workedSeconds: number;
  overtimeSeconds: number;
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
    absent: count((d) => d.code === 'A'),
    off: count((d) => d.code === 'OFF'),
    scheduledSeconds: sum((d) => d.scheduledMinutes * 60),
    workedSeconds: sum((d) => d.workedSeconds),
    overtimeSeconds: sum((d) => d.overtimeSeconds),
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
    balanceSeconds: Math.max(0, totals.scheduledSeconds - totals.workedSeconds),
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
