import { BadRequestException } from '@nestjs/common';

/** 24-hour `HH:mm`, e.g. `08:00`, `22:30`. */
export const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const MINUTES_PER_DAY = 24 * 60;

/**
 * Prisma maps a TIME column to a Date on 1970-01-01 in UTC; only the time
 * part is stored. These convert between that and `HH:mm`.
 */
export function toTimeColumn(timeOfDay: string): Date {
  return new Date(`1970-01-01T${timeOfDay}:00.000Z`);
}

export function fromTimeColumn(value: Date): string {
  return value.toISOString().slice(11, 16);
}

function minutesOf(timeOfDay: string): number {
  const [hours, minutes] = timeOfDay.split(':').map(Number);
  return hours * 60 + minutes;
}

/** Length of a shift; an end before the start runs past midnight. */
export function shiftLength(
  startTime: string,
  endTime: string,
): { durationMinutes: number; crossesMidnight: boolean } {
  const start = minutesOf(startTime);
  const end = minutesOf(endTime);
  return {
    durationMinutes: (end - start + MINUTES_PER_DAY) % MINUTES_PER_DAY,
    crossesMidnight: end < start,
  };
}

export function assertShiftTimes(startTime: string, endTime: string): void {
  if (startTime === endTime) {
    throw new BadRequestException('startTime and endTime must differ.');
  }
}

export const WEEKDAYS = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
] as const;

export type WeekdayName = (typeof WEEKDAYS)[number];

/** Working hours on one day: wall-clock HH:mm. */
export interface DayHours {
  startTime: string;
  endTime: string;
}

/** What the helpers below need to know about a shift. */
export interface ShiftHours {
  type: 'REGULAR' | 'SCHEDULED';
  /** REGULAR only. */
  startTime: string | null;
  endTime: string | null;
  weekendDays: readonly WeekdayName[];
  /** SCHEDULED only: hours per weekday; a missing weekday has none. */
  days: readonly ({ weekday: WeekdayName } & DayHours)[];
}

/** The weekday of a calendar date, in the given time zone. */
export function weekdayIn(
  timeZone: string,
  at: Date = new Date(),
): WeekdayName {
  const name = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
  }).format(at);
  return name.toUpperCase() as WeekdayName;
}

/**
 * The hours of the shift on a weekday, or null for a day off (a weekend day,
 * or a SCHEDULED weekday without hours). Attendance reads the start to tell
 * early from late; payroll reads the length.
 */
export function hoursOn(
  shift: ShiftHours,
  weekday: WeekdayName,
): DayHours | null {
  if (shift.weekendDays.includes(weekday)) return null;
  if (shift.type === 'REGULAR') {
    return shift.startTime && shift.endTime
      ? { startTime: shift.startTime, endTime: shift.endTime }
      : null;
  }
  const day = shift.days.find((d) => d.weekday === weekday);
  return day ? { startTime: day.startTime, endTime: day.endTime } : null;
}

/** Scheduled minutes over a whole week (overnight hours counted correctly). */
export function weeklyMinutes(shift: ShiftHours): number {
  return WEEKDAYS.reduce((total, weekday) => {
    const hours = hoursOn(shift, weekday);
    return hours
      ? total + shiftLength(hours.startTime, hours.endTime).durationMinutes
      : total;
  }, 0);
}

/** Which shift an employee works, and why; `choose` lists the options. */
export type ShiftChoice<S> =
  | { shift: S; source: 'employee' | 'department' }
  | { shift: null; source: 'none' }
  | { shift: null; source: 'choose'; options: S[] };

/**
 * An employee works their own shift; without one, their department's shift
 * when it has exactly one. With several department shifts the employee
 * picks one (at punch-in); with none, there is no shift.
 */
export function resolveWorkShift<S>(
  own: S | null,
  departmentShifts: readonly S[],
): ShiftChoice<S> {
  if (own) return { shift: own, source: 'employee' };
  if (departmentShifts.length === 1) {
    return { shift: departmentShifts[0], source: 'department' };
  }
  if (departmentShifts.length === 0) return { shift: null, source: 'none' };
  return { shift: null, source: 'choose', options: [...departmentShifts] };
}
