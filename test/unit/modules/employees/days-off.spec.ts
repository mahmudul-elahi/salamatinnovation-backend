import { describe, expect, it, vi } from 'vitest';
import {
  daysOffDateError,
  daysOffOn,
  type DaysOffRow,
  sameDaysOff,
  withDaysOff,
} from '../../../../src/modules/employees/days-off.js';
import { DaysOffService } from '../../../../src/modules/employees/services/days-off.service.js';

const at = (day: string) => new Date(`${day}T00:00:00Z`);
const row = (
  day: string,
  weekendDays: DaysOffRow['weekendDays'] | null,
): DaysOffRow => ({
  startDate: at(day),
  followsShift: weekendDays === null,
  weekendDays: weekendDays ?? [],
});

describe('weekly days off', () => {
  it('are those of the last change up to the day', () => {
    const rows = [
      row('2026-12-01', ['FRIDAY']),
      row('2026-12-10', []),
      row('2026-12-20', null),
    ];
    const on = (day: string) => daysOffOn(rows, day);
    expect(on('2026-11-30')).toBeNull();
    expect(on('2026-12-01')).toEqual(['FRIDAY']);
    expect(on('2026-12-09')).toEqual(['FRIDAY']);
    expect(on('2026-12-10')).toEqual([]);
    expect(on('2026-12-20')).toBeNull();
  });

  it('replace those of the shift, unless there are none', () => {
    const shift = { name: 'Day', weekendDays: ['FRIDAY'] as const };
    expect(withDaysOff(shift, null)).toBe(shift);
    expect(withDaysOff(shift, []).weekendDays).toEqual([]);
    expect(withDaysOff(shift, ['MONDAY'])).toEqual({
      name: 'Day',
      weekendDays: ['MONDAY'],
    });
  });

  it('are the same in any order; none is not "as the shift"', () => {
    expect(sameDaysOff(['FRIDAY', 'MONDAY'], ['MONDAY', 'FRIDAY'])).toBe(true);
    expect(sameDaysOff(['FRIDAY'], ['MONDAY'])).toBe(false);
    expect(sameDaysOff([], null)).toBe(false);
    expect(sameDaysOff(null, null)).toBe(true);
  });

  it('change from the joining date to today', () => {
    const error = (day: string, joined = '2026-01-01') =>
      daysOffDateError(at(day), at(joined), at('2026-12-30'));
    expect(error('2026-12-30')).toBeNull();
    expect(error('2026-01-01')).toBeNull();
    expect(error('2025-12-31')).toContain('joining date');
    expect(error('2026-12-31')).toContain('future');
    expect(error('2027-02-01', '2027-02-01')).toBeNull();
  });
});

describe('DaysOffService', () => {
  /** The table of one employee, and what `set` leaves in it. */
  function setup(start: DaysOffRow[]) {
    let rows = [...start];
    const tx = {
      employeeDaysOff: {
        findMany: async () => rows,
        deleteMany: async ({ where }: any) => {
          rows = rows.filter((r) => r.startDate < where.startDate.gte);
        },
        create: async ({ data }: any) => {
          rows.push(
            row(
              data.startDate.toISOString().slice(0, 10),
              data.followsShift ? null : data.weekendDays,
            ),
          );
        },
      },
    };
    const service = new DaysOffService({
      today: () => at('2026-12-30'),
    } as never);
    const changed = vi.fn();
    service.onChange(changed);
    return {
      changed,
      set: async (days: DaysOffRow['weekendDays'] | null, from?: string) => {
        await service.set(
          tx as never,
          { userId: 'e', joiningDate: at('2026-01-01') },
          days,
          from,
          'actor',
        );
        return rows;
      },
    };
  }

  it('starts today, or on the day given', async () => {
    const { set, changed } = setup([]);
    expect(await set(['FRIDAY'])).toEqual([row('2026-12-30', ['FRIDAY'])]);
    expect(await set(['MONDAY'], '2026-12-01')).toEqual([
      row('2026-12-01', ['MONDAY']),
    ]);
    expect(changed).toHaveBeenLastCalledWith(
      expect.anything(),
      'e',
      at('2026-12-01'),
    );
  });

  it('does nothing when they are so already', async () => {
    const { set, changed } = setup([row('2026-12-01', ['FRIDAY'])]);
    await set(['FRIDAY']);
    await set(['FRIDAY'], '2026-12-15');
    expect(changed).not.toHaveBeenCalled();
    expect(await setup([]).set(null)).toEqual([]);
  });

  it('keeps no change that changes nothing', async () => {
    const { set } = setup([row('2026-12-01', ['FRIDAY'])]);
    await set(['MONDAY']);
    // Put back on the same day.
    expect(await set(['FRIDAY'])).toEqual([row('2026-12-01', ['FRIDAY'])]);
    expect(await set(null)).toEqual([
      row('2026-12-01', ['FRIDAY']),
      row('2026-12-30', null),
    ]);
    expect(await set(null, '2026-12-01')).toEqual([]);
  });
});
