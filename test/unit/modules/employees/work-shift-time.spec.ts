import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  assertShiftTimes,
  fromTimeColumn,
  shiftLength,
  TIME_OF_DAY_PATTERN,
  toTimeColumn,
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
