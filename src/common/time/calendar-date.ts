/**
 * Calendar dates (`YYYY-MM-DD`) as DATE columns store them: midnight UTC.
 * Use these for days that have no time of day, such as a joining date or the
 * start of a job history row.
 */

/** `2026-03-01` as the Date a DATE column holds (midnight UTC). */
export function fromCalendarDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** A DATE column's value as `YYYY-MM-DD`. */
export function toCalendarDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** The day before, as a DATE column value. */
export function previousDay(date: Date): Date {
  return new Date(date.getTime() - 24 * 60 * 60 * 1000);
}

/** Today's date in the time zone, e.g. in `Asia/Dhaka` (UTC+6) at 20:00 UTC it is already tomorrow. */
export function todayIn(timeZone: string, now: Date = new Date()): Date {
  // en-CA formats as YYYY-MM-DD.
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return fromCalendarDate(day);
}

/** Every IANA time zone the runtime knows, e.g. "Asia/Dhaka". */
export function listTimeZones(): string[] {
  return Intl.supportedValuesOf('timeZone');
}

/** The zone's current offset from UTC, e.g. "+06:00" or "-03:30". */
export function utcOffset(timeZone: string, now: Date = new Date()): string {
  const name = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'longOffset',
  })
    .formatToParts(now)
    .find((part) => part.type === 'timeZoneName')?.value;
  // "GMT+06:00", or plain "GMT" for UTC itself.
  const offset = name?.replace('GMT', '') ?? '';
  return offset === '' ? '+00:00' : offset;
}
