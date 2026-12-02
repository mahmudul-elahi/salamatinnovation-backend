import { toCalendarDate } from '../../common/time/calendar-date.js';

/**
 * Rules of dated job history. Each type (department, designation, status,
 * salary) is a chain of rows that never overlap: every row but the current
 * one ends the day before the next one starts, and the current row has no
 * end date.
 */

/** The row a change lands on, as far as the rules need to know. */
export interface ChainRow {
  id: string;
  startDate: Date;
}

/** What to do with the chain to record a new value from `startDate` on. */
export type ChangePlan =
  /** No current row: start the chain. */
  | { kind: 'start' }
  /** End the current row the day before, then add the new one. */
  | { kind: 'append'; closeId: string }
  /** Same start day as the current row: it was wrong, replace its value. */
  | { kind: 'correct'; rowId: string }
  /**
   * Same start day, back to the value the previous row had: the current row
   * goes and the previous row is current again (A, B, then back to A on B's
   * first day is just A).
   */
  | { kind: 'reopen'; deleteId: string; reopenId: string };

/**
 * How to record a change starting on `startDate`, which must not be before
 * the current row's start (check with `jobChangeDateError` first).
 */
export function planChange(
  current: ChainRow | null,
  previous: (ChainRow & { sameValue: boolean }) | null,
  startDate: Date,
): ChangePlan {
  if (!current) return { kind: 'start' };
  const start = startDate.getTime();
  const currentStart = current.startDate.getTime();
  if (start < currentStart) {
    throw new Error('A change cannot start before the current row.');
  }
  if (start > currentStart) {
    return { kind: 'append', closeId: current.id };
  }
  if (previous?.sameValue) {
    return { kind: 'reopen', deleteId: current.id, reopenId: previous.id };
  }
  return { kind: 'correct', rowId: current.id };
}

/**
 * Why a change dated `startDate` is not allowed, or null if it is. A change
 * may not start before the joining date or the current value's start, nor
 * after today (except on the current value's own start day, which may be in
 * the future for someone who has not joined yet).
 */
export function jobChangeDateError({
  startDate,
  today,
  joiningDate,
  currentStart,
  what,
}: {
  startDate: Date;
  today: Date;
  joiningDate: Date;
  currentStart: Date | null;
  /** e.g. "department", for the message. */
  what: string;
}): string | null {
  if (startDate < joiningDate) {
    return `A change cannot start before the joining date (${toCalendarDate(joiningDate)}).`;
  }
  if (currentStart && startDate < currentStart) {
    return `The current ${what} started on ${toCalendarDate(currentStart)}. A change must start on or after that day.`;
  }
  const latest = currentStart && currentStart > today ? currentStart : today;
  if (startDate > latest) {
    return 'A change cannot start in the future.';
  }
  return null;
}

/**
 * The day an edit made today takes effect: today, or the current row's
 * start if that is later (an employee who joins next month).
 */
export function effectiveDate(today: Date, currentStart: Date | null): Date {
  return currentStart && currentStart > today ? currentStart : today;
}

/**
 * Why the chain's first row cannot move to a new joining date, or null if
 * it can: it must still start before the second row does.
 */
export function joiningDateMoveError(
  newJoiningDate: Date,
  secondStart: Date | null,
  what: string,
): string | null {
  if (secondStart && newJoiningDate >= secondStart) {
    return `The joining date must be before the first change of ${what} (${toCalendarDate(secondStart)}).`;
  }
  return null;
}
