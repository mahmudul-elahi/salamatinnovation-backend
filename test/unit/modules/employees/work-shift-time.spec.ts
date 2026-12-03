import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  assertShiftTimes,
  fromTimeColumn,
  shiftLength,
  TIME_OF_DAY_PATTERN,
  toTimeColumn,
  hoursOn,
  weeklyMinutes,
  weekdayIn,
  resolveWorkShift,
  type ShiftHours,
} from '../../../../src/modules/employees/work-shift-time.js';

describe('work shift times', () => {
  it('round-trips HH:mm through the TIME column representation', () => {
    for (const time of ['00:00', '08:30', '23:59']) {
      expect(fromTimeColumn(toTimeColumn(time))).toBe(time);
    }
  });

  it('accepts only 24-hour HH:mm', () => {
    expect(TIME_OF_DAY_PATTERN.test('08:00')).toBe(true);
    expect(TIME_OF_DAY_PATTERN.test('23:59')).toBe(true);
    for (const bad of ['8:00', '24:00', '12:60', '08:00:00', '8am']) {
      expect(TIME_OF_DAY_PATTERN.test(bad)).toBe(false);
    }
  });

  it('measures a day shift', () => {
    expect(shiftLength('08:00', '16:30')).toEqual({
      durationMinutes: 510,
      crossesMidnight: false,
    });
  });

  it('measures an overnight shift', () => {
    expect(shiftLength('22:00', '06:00')).toEqual({
      durationMinutes: 480,
      crossesMidnight: true,
    });
  });

  it('rejects a shift that starts and ends at the same time', () => {
    expect(() => assertShiftTimes('09:00', '09:00')).toThrow(
      BadRequestException,
    );
    expect(() => assertShiftTimes('09:00', '17:00')).not.toThrow();
  });
});

describe('shift hours by weekday', () => {
  const regular: ShiftHours = {
    type: 'REGULAR',
    startTime: '22:00',
    endTime: '06:00',
    weekendDays: ['FRIDAY'],
    days: [],
  };
  const scheduled: ShiftHours = {
    type: 'SCHEDULED',
    startTime: null,
    endTime: null,
    weekendDays: ['FRIDAY'],
    days: [
      { weekday: 'SUNDAY', startTime: '09:00', endTime: '13:00' },
      { weekday: 'MONDAY', startTime: '10:00', endTime: '18:00' },
    ],
  };

  it.each([
    [regular, 'MONDAY', { startTime: '22:00', endTime: '06:00' }],
    [regular, 'FRIDAY', null],
    [scheduled, 'SUNDAY', { startTime: '09:00', endTime: '13:00' }],
    [scheduled, 'TUESDAY', null],
    [scheduled, 'FRIDAY', null],
  ] as const)('%o on %s', (shift, weekday, hours) => {
    expect(hoursOn(shift, weekday)).toEqual(hours);
  });

  it('adds up a week, overnight hours included', () => {
    expect(weeklyMinutes(regular)).toBe(6 * 8 * 60);
    expect(weeklyMinutes(scheduled)).toBe(4 * 60 + 8 * 60);
  });

  it('reads the weekday in the branch time zone', () => {
    // 20:00 UTC on a Thursday is already Friday in Dhaka (UTC+6).
    const at = new Date('2026-12-03T20:00:00Z');
    expect(weekdayIn('UTC', at)).toBe('THURSDAY');
    expect(weekdayIn('Asia/Dhaka', at)).toBe('FRIDAY');
  });
});

describe('resolveWorkShift', () => {
  it.each([
    [
      'their own shift first',
      'own',
      ['dept'],
      { shift: 'own', source: 'employee' },
    ],
    [
      'the one department shift',
      null,
      ['dept'],
      { shift: 'dept', source: 'department' },
    ],
    ['no shift at all', null, [], { shift: null, source: 'none' }],
    [
      'a choice between several department shifts',
      null,
      ['early', 'late'],
      { shift: null, source: 'choose', options: ['early', 'late'] },
    ],
  ] as const)('an employee works %s', (_case, own, department, choice) => {
    expect(resolveWorkShift(own, department)).toEqual(choice);
  });
});
