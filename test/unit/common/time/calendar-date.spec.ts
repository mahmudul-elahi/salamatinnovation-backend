import { describe, expect, it } from 'vitest';
import {
  fromCalendarDate,
  listTimeZones,
  previousDay,
  toCalendarDate,
  todayIn,
  utcOffset,
} from '../../../../src/common/time/calendar-date.js';

describe('calendar dates', () => {
  it('round-trips YYYY-MM-DD through a DATE column value', () => {
    const date = fromCalendarDate('2026-03-01');
    expect(date.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    expect(toCalendarDate(date)).toBe('2026-03-01');
    expect(toCalendarDate(previousDay(date))).toBe('2026-02-28');
  });

  it.each([
    // 20:00 UTC is already the next day in Dhaka (UTC+6), not in London.
    ['Asia/Dhaka', '2026-12-01T20:00:00Z', '2026-12-02'],
    ['Europe/London', '2026-12-01T20:00:00Z', '2026-12-01'],
    ['America/New_York', '2026-12-02T03:00:00Z', '2026-12-01'],
  ])('knows what day it is in %s at %s', (zone, now, day) => {
    expect(toCalendarDate(todayIn(zone, new Date(now)))).toBe(day);
  });

  it.each([
    ['Asia/Dhaka', '+06:00'],
    ['Asia/Kolkata', '+05:30'],
    ['America/St_Johns', '-03:30'],
  ])('gives the UTC offset of %s', (zone, offset) => {
    // A date without daylight saving in any of these zones.
    expect(utcOffset(zone, new Date('2026-12-01T12:00:00Z'))).toBe(offset);
  });

  it('gives +00:00 for UTC itself', () => {
    expect(utcOffset('UTC')).toBe('+00:00');
  });

  it('lists IANA time zones', () => {
    expect(listTimeZones()).toContain('Asia/Dhaka');
  });
});
