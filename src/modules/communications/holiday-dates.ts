import type { PrismaClient } from '@prisma/client';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../common/time/calendar-date.js';

/** Days are "YYYY-MM-DD". */
export interface HolidayDates {
  name: string;
  startDate: Date;
  endDate: Date;
  repeatsYearly: boolean;
  /** Times the normal rate, for hours worked that day. */
  payMultiplier: { toString(): string };
  /** None: for everyone. */
  departments: readonly { id: string }[];
}

/**
 * When a holiday falls between two days, each time from its start to its
 * end. One that repeats comes back on the same days of every later year.
 */
export function occurrences(
  holiday: Pick<HolidayDates, 'startDate' | 'endDate' | 'repeatsYearly'>,
  from: string,
  to: string,
): { start: string; end: string }[] {
  const { startDate, endDate } = holiday;
  const first = startDate.getUTCFullYear();
  const last = holiday.repeatsYearly ? Number(to.slice(0, 4)) : first;
  const found: { start: string; end: string }[] = [];
  // From the year before: it can run over New Year.
  const begin = holiday.repeatsYearly
    ? Math.max(first, Number(from.slice(0, 4)) - 1)
    : first;
  for (let year = begin; year <= last; year++) {
    const start = new Date(startDate);
    start.setUTCFullYear(year);
    const end = new Date(
      start.getTime() + (endDate.getTime() - startDate.getTime()),
    );
    const days = { start: toCalendarDate(start), end: toCalendarDate(end) };
    if (days.start <= to && days.end >= from) found.push(days);
  }
  return found;
}

export interface HolidayOnDay {
  name: string;
  /** Times the normal rate, "1.5"; the highest when holidays overlap. */
  payMultiplier: string;
}

/** The holidays of a department between two days, by day. */
export function holidaysByDay(
  holidays: readonly HolidayDates[],
  from: string,
  to: string,
  departmentId: string,
): Map<string, HolidayOnDay> {
  const days = new Map<string, HolidayOnDay>();
  for (const holiday of holidays) {
    const { departments } = holiday;
    if (departments.length && !departments.some((d) => d.id === departmentId)) {
      continue;
    }
    for (const { start, end } of occurrences(holiday, from, to)) {
      for (
        let day = fromCalendarDate(start < from ? from : start);
        toCalendarDate(day) <= (end > to ? to : end);
        day = new Date(day.getTime() + 86_400_000)
      ) {
        const key = toCalendarDate(day);
        const rate = holiday.payMultiplier.toString();
        const other = days.get(key)?.payMultiplier;
        days.set(key, {
          name: holiday.name,
          payMultiplier: other && Number(other) > Number(rate) ? other : rate,
        });
      }
    }
  }
  return days;
}

/** The holidays that can fall between two days. */
export function loadHolidays(
  db: Pick<PrismaClient, 'holiday'>,
  from: string,
  to: string,
): Promise<HolidayDates[]> {
  return db.holiday.findMany({
    where: {
      startDate: { lte: fromCalendarDate(to) },
      OR: [
        { endDate: { gte: fromCalendarDate(from) } },
        { repeatsYearly: true },
      ],
    },
    select: {
      name: true,
      startDate: true,
      endDate: true,
      repeatsYearly: true,
      payMultiplier: true,
      departments: { select: { id: true } },
    },
    orderBy: { startDate: 'asc' },
  });
}
