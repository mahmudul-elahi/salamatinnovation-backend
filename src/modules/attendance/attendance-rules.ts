import { BlockList, isIP } from 'node:net';
import { PunchBehavior } from '@prisma/client';
import {
  fromCalendarDate,
  previousDay,
  toCalendarDate,
  utcOffset,
} from '../../common/time/calendar-date.js';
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
  const hours = hoursOfDay(shift, day);
  const place = (time: string) =>
    wallClock(
      timeZone,
      isOvernight(hours) && time < hours.endTime ? nextDay(day) : day,
      time,
    );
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
