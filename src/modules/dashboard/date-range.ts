import {
  previousDay,
  toCalendarDate,
} from '../../common/time/calendar-date.js';

/** Laravel's range types 0 to 7, and today. Weeks start on Monday. */
export enum RangeName {
  Total = 'TOTAL',
  Today = 'TODAY',
  Last7Days = 'LAST_7_DAYS',
  ThisWeek = 'THIS_WEEK',
  LastWeek = 'LAST_WEEK',
  ThisMonth = 'THIS_MONTH',
  LastMonth = 'LAST_MONTH',
  ThisYear = 'THIS_YEAR',
  LastYear = 'LAST_YEAR',
}

/** First and last day; null is open-ended. */
export interface DateRange {
  from: Date | null;
  to: Date | null;
}

export type ChartUnit = 'day' | 'month' | 'year';

const DAY = 86_400_000;

export function namedRange(name: RangeName, today: Date): DateRange {
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  const on = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
  const days = (start: Date, count: number): DateRange => ({
    from: start,
    to: new Date(start.getTime() + (count - 1) * DAY),
  });
  // Days since Monday.
  const weekday = (today.getUTCDay() + 6) % 7;
  const monday = new Date(today.getTime() - weekday * DAY);
  switch (name) {
    case RangeName.Total:
      return { from: null, to: null };
    case RangeName.Today:
      return days(today, 1);
    case RangeName.Last7Days:
      return days(new Date(today.getTime() - 6 * DAY), 7);
    case RangeName.ThisWeek:
      return days(monday, 7);
    case RangeName.LastWeek:
      return days(new Date(monday.getTime() - 7 * DAY), 7);
    case RangeName.ThisMonth:
      return { from: on(year, month, 1), to: on(year, month + 1, 0) };
    case RangeName.LastMonth:
      return { from: on(year, month - 1, 1), to: on(year, month, 0) };
    case RangeName.ThisYear:
      return { from: on(year, 0, 1), to: on(year, 11, 31) };
    case RangeName.LastYear:
      return { from: on(year - 1, 0, 1), to: previousDay(on(year, 0, 1)) };
  }
}

/** Days up to two months, months up to three years, then years. */
export function chartUnit(from: Date, to: Date): ChartUnit {
  const days = (to.getTime() - from.getTime()) / DAY + 1;
  if (days <= 62) return 'day';
  return days <= 3 * 366 ? 'month' : 'year';
}

/** Every period from first to last: "2026-12-08", "2026-12" or "2026". */
export function chartPeriods(from: Date, to: Date, unit: ChartUnit): string[] {
  const length = { day: 10, month: 7, year: 4 }[unit];
  const last = toCalendarDate(to).slice(0, length);
  const periods: string[] = [];
  let at = new Date(
    Date.UTC(
      from.getUTCFullYear(),
      unit === 'year' ? 0 : from.getUTCMonth(),
      unit === 'day' ? from.getUTCDate() : 1,
    ),
  );
  for (;;) {
    const period = toCalendarDate(at).slice(0, length);
    periods.push(period);
    if (period >= last) return periods;
    at = new Date(
      Date.UTC(
        at.getUTCFullYear() + (unit === 'year' ? 1 : 0),
        at.getUTCMonth() + (unit === 'month' ? 1 : 0),
        at.getUTCDate() + (unit === 'day' ? 1 : 0),
      ),
    );
  }
}
