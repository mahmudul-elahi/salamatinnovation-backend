import { LeaveAccrual, LeaveDuration } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { fromCalendarDate } from '../../common/time/calendar-date.js';
import { nextDay } from '../attendance/attendance-rules.js';

/** Days are "YYYY-MM-DD". */
export interface LeaveYear {
  start: string;
  end: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const dayCount = (from: string, to: string) =>
  Math.round((+fromCalendarDate(to) - +fromCalendarDate(from)) / 86_400_000) +
  1;

/** The last day of the month a day is in. */
export function monthEnd(day: string): string {
  const [year, month] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/** The leave year a day is in: twelve months from the start month. */
export function leaveYear(startMonth: number, day: string): LeaveYear {
  const [year, month] = day.split('-').map(Number);
  const first = month >= startMonth ? year : year - 1;
  return {
    start: `${first}-${pad(startMonth)}-01`,
    end: monthEnd(
      startMonth === 1
        ? `${first}-12-01`
        : `${first + 1}-${pad(startMonth - 1)}-01`,
    ),
  };
}

export interface AccrualType {
  accrual: LeaveAccrual;
  days: Decimal.Value;
  prorate: boolean;
}

/**
 * What a type grants in a leave year, for the periods begun by `until`: the
 * current month counts from its first day. Pro-rated types give nothing
 * before the employee joined, and their share of the period they joined in,
 * to the nearest half day.
 */
export function accruals(
  type: AccrualType,
  year: LeaveYear,
  joined: string,
  until: string,
): { periodStart: string; days: Decimal }[] {
  const full = new Decimal(type.days);
  const periods: { start: string; end: string }[] = [];
  if (type.accrual === LeaveAccrual.YEARLY) {
    periods.push(year);
  } else {
    for (
      let start = year.start;
      start <= year.end;
      start = nextDay(monthEnd(start))
    ) {
      periods.push({ start, end: monthEnd(start) });
    }
  }
  return periods
    .filter(({ start }) => start <= until)
    .map(({ start, end }) => {
      let days = full;
      if (type.prorate && joined > end) days = new Decimal(0);
      else if (type.prorate && joined > start) {
        days = full
          .times(dayCount(joined, end))
          .div(dayCount(start, end))
          .times(2)
          .round()
          .div(2);
      }
      return { periodStart: start, days };
    })
    .filter(({ days }) => days.gt(0));
}

/** Working days a request takes; half a day for half days and hours. */
export function leaveDays(
  duration: LeaveDuration,
  start: string,
  end: string,
  isOff: (day: string) => boolean,
): number {
  let days = 0;
  for (let day = start; day <= end; day = nextDay(day)) {
    if (!isOff(day)) days++;
  }
  return duration === LeaveDuration.HALF_DAY || duration === LeaveDuration.HOURS
    ? days / 2
    : days;
}

/** An empty list lets every employee status have this kind of leave. */
export const isEligible = (
  type: { isPaid: boolean },
  statusId: string,
  lists: { paidLeaveStatusIds: string[]; unpaidLeaveStatusIds: string[] },
): boolean => {
  const ids = type.isPaid
    ? lists.paidLeaveStatusIds
    : lists.unpaidLeaveStatusIds;
  return ids.length === 0 || ids.includes(statusId);
};

/** Unpaid leave without a number of days can be taken without limit. */
export const isUnlimited = (type: {
  isPaid: boolean;
  days: { toString(): string };
}): boolean => !type.isPaid && new Decimal(type.days.toString()).isZero();
