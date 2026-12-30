import { toCalendarDate } from '../../common/time/calendar-date.js';
import type { WeekdayName } from './work-shift-time.js';

/**
 * An employee's weekly days off from a day on, until the next row. They
 * replace the `weekendDays` of the shift; with `followsShift` those count
 * again.
 */
export interface DaysOffRow {
  startDate: Date;
  followsShift: boolean;
  weekendDays: readonly WeekdayName[];
}

/** What Prisma loads of them, oldest first. */
export const daysOffSelect = {
  select: { startDate: true, followsShift: true, weekendDays: true },
  orderBy: { startDate: 'asc' },
} as const;

/** An employee's own days off on a day ("YYYY-MM-DD"); null: the shift's. */
export function daysOffOn(
  rows: readonly DaysOffRow[],
  day: string,
): readonly WeekdayName[] | null {
  const row = rows.findLast((r) => toCalendarDate(r.startDate) <= day);
  return row && !row.followsShift ? row.weekendDays : null;
}

/** A shift with the days off that count for one employee. */
export const withDaysOff = <S extends { weekendDays: readonly WeekdayName[] }>(
  shift: S,
  own: readonly WeekdayName[] | null,
): S => (own ? { ...shift, weekendDays: [...own] } : shift);

/** The same days, in any order; null only equals null. */
export const sameDaysOff = (
  a: readonly WeekdayName[] | null,
  b: readonly WeekdayName[] | null,
): boolean =>
  a === null || b === null
    ? a === b
    : a.length === b.length && a.every((day) => b.includes(day));

/** Why days off cannot change from this day on, or null when they can. */
export function daysOffDateError(
  startDate: Date,
  joiningDate: Date,
  today: Date,
): string | null {
  if (startDate < joiningDate) {
    return `weekendDaysFrom cannot be before the joining date (${toCalendarDate(joiningDate)}).`;
  }
  // Someone who joins later starts with them.
  return startDate > (joiningDate > today ? joiningDate : today)
    ? 'weekendDaysFrom cannot be in the future.'
    : null;
}
