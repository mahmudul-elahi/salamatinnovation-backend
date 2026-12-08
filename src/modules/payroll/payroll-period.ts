import {
  fromCalendarDate,
  toCalendarDate,
} from '../../common/time/calendar-date.js';

export interface PayPeriod {
  from: string;
  to: string;
}

const shift = (day: string, by: number) =>
  toCalendarDate(new Date(fromCalendarDate(day).getTime() + by * 86_400_000));

/** The last calendar month, or week from Monday, that is over. */
export function lastPeriod(
  period: 'MONTHLY' | 'WEEKLY',
  today: string,
): PayPeriod {
  if (period === 'MONTHLY') {
    const to = shift(`${today.slice(0, 7)}-01`, -1);
    return { from: `${to.slice(0, 7)}-01`, to };
  }
  const sinceMonday = (fromCalendarDate(today).getUTCDay() + 6) % 7;
  const to = shift(today, -sinceMonday - 1);
  return { from: shift(to, -6), to };
}

export function daysBetween({ from, to }: PayPeriod): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = shift(day, 1)) days.push(day);
  return days;
}

/** "November 2026", or "2026-11-01 to 2026-11-15". */
export function periodName({ from, to }: PayPeriod): string {
  const wholeMonth =
    from.endsWith('-01') &&
    from.slice(0, 7) === to.slice(0, 7) &&
    shift(to, 1).endsWith('-01');
  return wholeMonth
    ? fromCalendarDate(from).toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
        timeZone: 'UTC',
      })
    : `${from} to ${to}`;
}
