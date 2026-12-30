import { BlockList, isIP } from 'node:net';
import { PunchBehavior } from '@prisma/client';
import {
  fromCalendarDate,
  previousDay,
  toCalendarDate,
  utcOffset,
} from '../../common/time/calendar-date.js';
import {
  daysOffOn,
  type DaysOffRow,
  withDaysOff,
} from '../employees/days-off.js';
import {
  type DayHours,
  hoursOn,
  type ShiftHours,
  shiftLength,
  WEEKDAYS,
} from '../employees/work-shift-time.js';

const HOUR = 3_600_000;

/** How long after its shift an earlier day's session can be punched out. */
const AFTER_SHIFT_MS = 6 * HOUR;
/** The same, from the punch-in, on a day without shift hours. */
const WITHOUT_SHIFT_MS = 16 * HOUR;

/** Days are "YYYY-MM-DD", times of day "HH:mm". */
export function localClock(
  timeZone: string,
  at: Date,
): { day: string; time: string } {
  const text = at.toLocaleString('sv-SE', { timeZone });
  return { day: text.slice(0, 10), time: text.slice(11, 16) };
}

/** The moment a wall clock in the time zone shows this day and time. */
export function wallClock(timeZone: string, day: string, time: string): Date {
  const at = (near: Date) =>
    new Date(`${day}T${time}:00${utcOffset(timeZone, near)}`);
  // The offset can differ at the guessed moment, so look it up once more.
  return at(at(new Date(`${day}T${time}:00Z`)));
}

export const nextDay = (day: string): string =>
  toCalendarDate(new Date(fromCalendarDate(day).getTime() + 24 * HOUR));

/** The shift's hours on a calendar day; null on a day off or without a shift. */
export const hoursOfDay = (
  shift: ShiftHours | null,
  day: string,
): DayHours | null =>
  shift && hoursOn(shift, WEEKDAYS[fromCalendarDate(day).getUTCDay()]);

export const scheduledMinutes = (
  shift: ShiftHours | null,
  day: string,
): number => {
  const hours = hoursOfDay(shift, day);
  return hours
    ? shiftLength(hours.startTime, hours.endTime).durationMinutes
    : 0;
};

/** What someone is meant to work, as far as the rules need to know. */
export interface Schedule {
  shift: ShiftHours | null;
  /** Shifts swapped with someone, by day, with that person's days off. */
  swapped?: ReadonlyMap<string, ShiftHours>;
  /** Their own weekly days off over time, oldest first. */
  daysOff?: readonly DaysOffRow[];
}

/** The shift of a day with the days off that count, and whether it is one. */
export function plannedDay(
  { shift, swapped, daysOff }: Schedule,
  day: string,
): { shift: ShiftHours | null; off: boolean } {
  const other = swapped?.get(day);
  if (other) return { shift: other, off: !hoursOfDay(other, day) };
  const own = daysOffOn(daysOff ?? [], day);
  const planned = shift && withDaysOff(shift, own);
  return {
    shift: planned,
    off: planned
      ? !hoursOfDay(planned, day)
      : // Their own day off counts without a shift as well.
        (own?.includes(WEEKDAYS[fromCalendarDate(day).getUTCDay()]) ?? false),
  };
}

const isOvernight = (hours: DayHours | null): hours is DayHours =>
  hours !== null && shiftLength(hours.startTime, hours.endTime).crossesMidnight;

/**
 * The day a punch belongs to: today at the branch, or yesterday while
 * yesterday's overnight hours still run.
 */
export function punchDay(
  shift: ShiftHours | null,
  timeZone: string,
  at: Date,
): string {
  const { day, time } = localClock(timeZone, at);
  const yesterday = toCalendarDate(previousDay(fromCalendarDate(day)));
  const hours = hoursOfDay(shift, yesterday);
  return isOvernight(hours) && time < hours.endTime ? yesterday : day;
}

/**
 * Whether an open session is still being worked. One left open on an
 * earlier day is taken as forgotten some hours after the shift: it no longer
 * blocks a new punch-in, and needs a correction.
 */
export function isRunning(
  shift: ShiftHours | null,
  day: string,
  timeZone: string,
  inAt: Date,
  now: Date,
): boolean {
  if (punchDay(shift, timeZone, now) <= day) return true;
  const hours = hoursOfDay(shift, day);
  if (!hours) return now.getTime() - inAt.getTime() <= WITHOUT_SHIFT_MS;
  const end =
    wallClock(timeZone, day, hours.startTime).getTime() +
    scheduledMinutes(shift, day) * 60_000;
  return now.getTime() <= end + AFTER_SHIFT_MS;
}

/** Early, on time (within the tolerance) or late; regular on a day off. */
export function behaviorAt(
  shift: ShiftHours | null,
  day: string,
  timeZone: string,
  at: Date,
  toleranceMinutes: number,
): PunchBehavior {
  const hours = hoursOfDay(shift, day);
  if (!hours) return PunchBehavior.REGULAR;
  const start = wallClock(timeZone, day, hours.startTime).getTime();
  if (at.getTime() < start) return PunchBehavior.EARLY;
  return at.getTime() <= start + toleranceMinutes * 60_000
    ? PunchBehavior.REGULAR
    : PunchBehavior.LATE;
}

/** Puts a time on a shift's day: on an overnight shift, one before its end is after midnight. */
const placeOn =
  (hours: DayHours | null, day: string, timeZone: string) =>
  (time: string): Date =>
    wallClock(
      timeZone,
      isOvernight(hours) && time < hours.endTime ? nextDay(day) : day,
      time,
    );

/**
 * Times typed for a day. On an overnight shift a start before the shift's
 * end is after midnight; an end at or before the start is the next day.
 */
export function typedTimes(
  shift: ShiftHours | null,
  day: string,
  timeZone: string,
  times: { in?: string | null; out?: string | null; inAt?: Date | null },
): { inAt: Date | null; outAt: Date | null } {
  const place = placeOn(hoursOfDay(shift, day), day, timeZone);
  const inAt = times.in ? place(times.in) : (times.inAt ?? null);
  if (!times.out) return { inAt, outAt: null };
  let outAt = wallClock(timeZone, day, times.out);
  if (inAt) {
    // The first such time after the start.
    const from = localClock(timeZone, inAt).day;
    outAt = wallClock(timeZone, from, times.out);
    if (outAt <= inAt) outAt = wallClock(timeZone, nextDay(from), times.out);
  }
  return { inAt, outAt };
}

export interface SessionTimes {
  inAt: Date;
  outAt: Date | null;
}

/** What is wrong with a day's sessions, or null. */
export function sessionsProblem(
  sessions: readonly SessionTimes[],
  now: Date,
): string | null {
  const sorted = [...sessions].sort((a, b) => +a.inAt - +b.inAt);
  for (const [i, { inAt, outAt }] of sorted.entries()) {
    if (inAt > now || (outAt && outAt > now)) {
      return 'A punch cannot be in the future.';
    }
    if (outAt && outAt <= inAt)
      return 'A punch-out must be after its punch-in.';
    const next = sorted[i + 1];
    if (next && outAt && next.inAt < outAt) return 'Two sessions overlap.';
    if (next && !outAt) {
      return 'A session without a punch-out is followed by another one.';
    }
  }
  return null;
}

/** Seconds between start and end; 0 while it is open. */
export const closedSeconds = (
  rows: readonly { from: Date; to: Date | null }[],
): number =>
  rows.reduce(
    (sum, { from, to }) => (to ? sum + Math.round((+to - +from) / 1000) : sum),
    0,
  );

/** A shift as the pay rules read it. */
export interface ShiftRules {
  hours: ShiftHours;
  /** Punching in this late is on time; null: the company's tolerance. */
  graceMinutes: number | null;
  /** Working this long, but not a full day, is half a day; null: no rule. */
  halfDayMinutes: number | null;
  /** Working this long is a full day; null: the shift's length. */
  fullDayMinutes: number | null;
  /** Breaks at a fixed time; they are paid. */
  fixedBreaks: readonly DayHours[];
}

/** When a fixed break is on a shift's day. */
export function breakWindow(
  shift: ShiftHours | null,
  day: string,
  timeZone: string,
  { startTime, endTime }: DayHours,
): { from: Date; to: Date } {
  const from = placeOn(hoursOfDay(shift, day), day, timeZone)(startTime);
  const { durationMinutes } = shiftLength(startTime, endTime);
  return { from, to: new Date(from.getTime() + durationMinutes * 60_000) };
}

/**
 * Seconds of the fixed breaks spent punched out between two sessions. Who
 * stays punched in has them in the session already, and leaving for good
 * is not a break, so the break counts once either way.
 */
export function paidBreakSeconds(
  rules: ShiftRules | null,
  day: string,
  timeZone: string,
  sessions: readonly SessionTimes[],
): number {
  if (!rules?.fixedBreaks.length) return 0;
  const windows = rules.fixedBreaks
    .map((fixed) => breakWindow(rules.hours, day, timeZone, fixed))
    .sort((a, b) => +a.from - +b.from);
  const sorted = [...sessions].sort((a, b) => +a.inAt - +b.inAt);
  let seconds = 0;
  for (const [i, { outAt }] of sorted.entries()) {
    const next = sorted[i + 1];
    if (!outAt || !next) continue;
    // Overlapping breaks count once.
    let at = +outAt;
    for (const { from, to } of windows) {
      const start = Math.max(at, +from);
      const end = Math.min(+next.inAt, +to);
      if (end <= start) continue;
      seconds += Math.round((end - start) / 1000);
      at = end;
    }
  }
  return seconds;
}

/** From how many minutes a day is half and whole; null without the rule. */
export function dayLimits(
  rules: Pick<ShiftRules, 'halfDayMinutes' | 'fullDayMinutes'> | null,
  scheduled: number,
): { half: number; full: number } | null {
  if (!rules || scheduled <= 0) return null;
  const { halfDayMinutes, fullDayMinutes } = rules;
  if (halfDayMinutes === null && fullDayMinutes === null) return null;
  // A short day of the week never asks for more than its own length.
  const full = Math.min(fullDayMinutes ?? scheduled, scheduled);
  return { half: Math.min(halfDayMinutes ?? full, full), full };
}

export interface DayWork {
  /** Closed sessions and the fixed breaks between them. */
  workedSeconds: number;
  paidBreakSeconds: number;
  /** What pay looks at: the lateness a shift forgives is added. */
  payMinutes: number;
  /** Long enough for half a day, too short for a whole one. */
  isHalfDay: boolean;
}

/** What was worked on a day, by the rules of its shift. */
export function dayWork(
  rules: ShiftRules | null,
  day: string,
  timeZone: string,
  sessions: readonly SessionTimes[],
  scheduled: number,
): DayWork {
  const closed = sessions.map((s) => ({ from: s.inAt, to: s.outAt }));
  const paidBreak = paidBreakSeconds(rules, day, timeZone, sessions);
  const workedSeconds = closedSeconds(closed) + paidBreak;
  const limits = dayLimits(rules, scheduled);

  const start = hoursOfDay(rules?.hours ?? null, day)?.startTime;
  const first = Math.min(...sessions.map((s) => +s.inAt));
  const late =
    start && sessions.length > 0
      ? Math.round((first - +wallClock(timeZone, day, start)) / 1000)
      : 0;
  const forgiven =
    late > 0 && late <= (rules?.graceMinutes ?? 0) * 60
      ? Math.min(late, Math.max(0, scheduled * 60 - workedSeconds))
      : 0;
  const payMinutes =
    limits || paidBreak || forgiven
      ? Math.floor((workedSeconds + forgiven) / 60)
      : // Whole minutes of each session, as in Laravel.
        closed.reduce((sum, s) => sum + Math.floor(closedSeconds([s]) / 60), 0);
  return {
    workedSeconds,
    paidBreakSeconds: paidBreak,
    payMinutes,
    isHalfDay:
      limits !== null && payMinutes >= limits.half && payMinutes < limits.full,
  };
}

/** Whether the address is one of these or in one of these networks. */
export function ipMatches(ip: string, list: readonly string[]): boolean {
  // IPv4 over an IPv6 socket arrives as ::ffff:203.0.113.7.
  const address = ip.replace(/^::ffff:(?=\d+\.)/i, '');
  const family = (value: string) => (isIP(value) === 6 ? 'ipv6' : 'ipv4');
  if (!isIP(address)) return false;
  const block = new BlockList();
  for (const entry of list) {
    const [network, prefix] = entry.split('/');
    if (prefix) block.addSubnet(network, Number(prefix), family(network));
    else block.addAddress(network, family(network));
  }
  return block.check(address, family(address));
}

/** Metres between two points on the earth. */
export function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
