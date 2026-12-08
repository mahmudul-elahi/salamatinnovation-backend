import {
  behaviorAt,
  closedSeconds,
  distanceMeters,
  ipMatches,
  isRunning,
  localClock,
  punchDay,
  scheduledMinutes,
  sessionsProblem,
  typedTimes,
  wallClock,
} from '../../../../src/modules/attendance/attendance-rules.js';
import type { ShiftHours } from '../../../../src/modules/employees/work-shift-time.js';

const DHAKA = 'Asia/Dhaka';
const regular = (startTime: string, endTime: string): ShiftHours => ({
  type: 'REGULAR',
  startTime,
  endTime,
  weekendDays: ['FRIDAY'],
  days: [],
});
const day = regular('10:00', '19:00');
const night = regular('22:00', '06:00');
const scheduled: ShiftHours = {
  type: 'SCHEDULED',
  startTime: null,
  endTime: null,
  weekendDays: [],
  days: [
    { weekday: 'MONDAY', startTime: '09:00', endTime: '17:00' },
    { weekday: 'TUESDAY', startTime: '12:00', endTime: '20:00' },
  ],
};
// 2026-12-07 is a Monday, 2026-12-11 a Friday.
const at = (date: string, time: string, zone = DHAKA) =>
  wallClock(zone, date, time);

describe('attendance rules', () => {
  it('turns wall clock times into moments and back', () => {
    expect(at('2026-12-07', '10:00').toISOString()).toBe(
      '2026-12-07T04:00:00.000Z',
    );
    expect(at('2026-07-01', '10:00', 'America/New_York').toISOString()).toBe(
      '2026-07-01T14:00:00.000Z',
    );
    // The morning after the clocks went forward.
    expect(at('2026-03-08', '03:30', 'America/New_York').toISOString()).toBe(
      '2026-03-08T07:30:00.000Z',
    );
    expect(localClock(DHAKA, new Date('2026-12-07T19:05:00Z'))).toEqual({
      day: '2026-12-08',
      time: '01:05',
    });
  });

  it.each([
    ['09:59', 'EARLY'],
    ['10:00', 'REGULAR'],
    ['10:10', 'REGULAR'],
    ['10:11', 'LATE'],
  ])('a punch at %s for 10:00 is %s', (time, behavior) => {
    expect(
      behaviorAt(day, '2026-12-07', DHAKA, at('2026-12-07', time), 10),
    ).toBe(behavior);
  });

  it('uses the hours of the weekday, and is never late on a day off', () => {
    const noon = (date: string) =>
      behaviorAt(scheduled, date, DHAKA, at(date, '12:00'), 10);
    expect(noon('2026-12-07')).toBe('LATE');
    expect(noon('2026-12-08')).toBe('REGULAR');
    expect(noon('2026-12-09')).toBe('REGULAR');
    expect(scheduledMinutes(scheduled, '2026-12-08')).toBe(480);
    expect(scheduledMinutes(day, '2026-12-11')).toBe(0);
  });

  it('counts the same moment differently per time zone', () => {
    const moment = new Date('2026-12-07T04:30:00Z');
    expect(behaviorAt(day, '2026-12-07', DHAKA, moment, 10)).toBe('LATE');
    expect(behaviorAt(day, '2026-12-07', 'Asia/Kolkata', moment, 10)).toBe(
      'REGULAR',
    );
  });

  it('keeps an overnight shift on the day it started', () => {
    const late = at('2026-12-08', '01:00');
    expect(punchDay(night, DHAKA, late)).toBe('2026-12-07');
    expect(behaviorAt(night, '2026-12-07', DHAKA, late, 10)).toBe('LATE');
    expect(punchDay(night, DHAKA, at('2026-12-08', '21:50'))).toBe(
      '2026-12-08',
    );
    expect(punchDay(day, DHAKA, late)).toBe('2026-12-08');
    // Friday is off, so Saturday 01:00 is Saturday.
    expect(punchDay(night, DHAKA, at('2026-12-12', '01:00'))).toBe(
      '2026-12-12',
    );
  });

  it('takes a session left open as forgotten 6 hours after the shift', () => {
    const running = (shift: ShiftHours | null, date: string, time: string) =>
      isRunning(
        shift,
        '2026-12-07',
        DHAKA,
        at('2026-12-07', '18:00'),
        at(date, time),
      );
    expect(running(day, '2026-12-07', '23:59')).toBe(true);
    expect(running(day, '2026-12-08', '01:00')).toBe(true);
    expect(running(day, '2026-12-08', '01:01')).toBe(false);
    expect(running(night, '2026-12-08', '12:00')).toBe(true);
    expect(running(night, '2026-12-08', '12:01')).toBe(false);
    expect(running(null, '2026-12-08', '10:00')).toBe(true);
    expect(running(null, '2026-12-08', '10:01')).toBe(false);
  });

  it('places typed times, past midnight too', () => {
    expect(
      typedTimes(day, '2026-12-07', DHAKA, { in: '10:00', out: '01:00' }),
    ).toEqual({
      inAt: at('2026-12-07', '10:00'),
      outAt: at('2026-12-08', '01:00'),
    });
    expect(
      typedTimes(night, '2026-12-07', DHAKA, { in: '02:00', out: '06:00' }),
    ).toEqual({
      inAt: at('2026-12-08', '02:00'),
      outAt: at('2026-12-08', '06:00'),
    });
    expect(
      typedTimes(day, '2026-12-07', DHAKA, {
        out: '19:00',
        inAt: at('2026-12-07', '10:05'),
      }).outAt,
    ).toEqual(at('2026-12-07', '19:00'));
  });

  it('refuses overlapping, open-ended and future sessions', () => {
    const s = (from: string, to: string | null) => ({
      inAt: at('2026-12-07', from),
      outAt: to ? at('2026-12-07', to) : null,
    });
    const now = at('2026-12-07', '20:00');
    const problem = (...rows: ReturnType<typeof s>[]) =>
      sessionsProblem(rows, now);
    expect(problem(s('14:00', null), s('10:00', '13:00'))).toBeNull();
    expect(problem(s('10:00', '13:00'), s('13:00', '14:00'))).toBeNull();
    expect(problem(s('10:00', '13:00'), s('12:00', '14:00'))).toMatch(
      'overlap',
    );
    expect(problem(s('10:00', null), s('12:00', '14:00'))).toMatch(
      'without a punch-out',
    );
    expect(problem(s('10:00', '21:00'))).toMatch('future');
    expect(problem(s('10:00', '09:00'))).toMatch('after its punch-in');
  });

  it('adds up finished spans only', () => {
    const from = at('2026-12-07', '10:00');
    expect(
      closedSeconds([
        { from, to: at('2026-12-07', '11:00') },
        { from, to: null },
      ]),
    ).toBe(3600);
  });

  it.each([
    ['203.0.113.7', ['203.0.113.7'], true],
    ['::ffff:203.0.113.7', ['203.0.113.0/24'], true],
    ['203.0.114.7', ['203.0.113.0/24'], false],
    ['2001:db8::5', ['203.0.113.7', '2001:db8::/32'], true],
    ['', ['0.0.0.0/0'], false],
  ])('%s in %j: %s', (ip, list, expected) => {
    expect(ipMatches(ip, list)).toBe(expected);
  });

  it('measures distances', () => {
    const shop = { latitude: 23.7925, longitude: 90.4078 };
    expect(distanceMeters(shop, shop)).toBe(0);
    expect(
      distanceMeters(shop, { latitude: 23.7935, longitude: 90.4078 }),
    ).toBeCloseTo(111.2, 0);
  });
});
