import type { PunchBehavior } from '@prisma/client';
import {
  daysOf,
  monthDays,
  monthStats,
  monthTotals,
} from '../../../../src/modules/attendance/attendance-month.js';
import type { AwayDay } from '../../../../src/modules/attendance/away-days.js';
import type { ShiftHours } from '../../../../src/modules/employees/work-shift-time.js';

const shift: ShiftHours = {
  type: 'REGULAR',
  startTime: '10:00',
  endTime: '18:00',
  weekendDays: ['FRIDAY'],
  days: [],
};
const worked = (behavior: PunchBehavior, hours: number, minutes = 480) => ({
  id: 'x',
  behavior,
  scheduledMinutes: minutes,
  workedSeconds: hours * 3600,
  isHalfDay: false,
});

describe('attendance month', () => {
  it('knows the days of a month', () => {
    expect(daysOf('2028-02')).toHaveLength(29);
    expect(daysOf('2026-12').at(-1)).toBe('2026-12-31');
  });

  // December 2026: the 4th and 11th are Fridays.
  const days = monthDays(daysOf('2026-12'), {
    shift,
    worked: new Map([
      ['2026-12-03', worked('LATE', 7)],
      ['2026-12-04', worked('REGULAR', 2, 0)],
      ['2026-12-05', worked('EARLY', 9)],
    ]),
    joined: '2026-12-02',
    left: null,
    today: '2026-12-08',
  });
  const codes = days.map((d) => d.code);

  it('counts a swapped day by the other shift', () => {
    const [friday, saturday] = monthDays(['2026-12-04', '2026-12-05'], {
      shift,
      swapped: new Map([
        ['2026-12-04', { ...shift, endTime: '14:00', weekendDays: [] }],
      ]),
      worked: new Map(),
      joined: '2026-12-02',
      left: null,
      today: '2026-12-08',
    });
    expect(friday).toMatchObject({ code: 'A', scheduledMinutes: 240 });
    expect(saturday).toMatchObject({ code: 'A', scheduledMinutes: 480 });
  });

  it('counts their own days off, not those of the shift', () => {
    const daysOff = [
      {
        startDate: new Date('2026-12-05T00:00:00Z'),
        followsShift: false,
        weekendDays: ['MONDAY' as const],
      },
    ];
    const codesOf = (own: ShiftHours | null) =>
      monthDays(['2026-12-04', '2026-12-07', '2026-12-11'], {
        shift: own,
        daysOff,
        worked: new Map(),
        joined: '2026-12-02',
        left: null,
        today: '2026-12-20',
      }).map((d) => d.code);
    expect(codesOf(shift)).toEqual(['OFF', 'OFF', 'A']);
    // Also when there is no shift to compare with.
    expect(codesOf(null)).toEqual([null, 'OFF', null]);
  });

  it('shows a half day once it is over', () => {
    const half = { ...worked('REGULAR', 5), isHalfDay: true };
    const [past, today] = monthDays(['2026-12-07', '2026-12-08'], {
      shift,
      worked: new Map([
        ['2026-12-07', half],
        ['2026-12-08', half],
      ]),
      joined: '2026-12-02',
      left: null,
      today: '2026-12-08',
    });
    expect([past.isHalfDay, today.isHalfDay]).toEqual([true, false]);
    expect(monthTotals([past, today]).halfDays).toBe(1);
  });

  it('gives each day a code', () => {
    expect(codes.slice(0, 11)).toEqual([
      null, // before joining
      'A',
      'L',
      'P', // worked on a day off
      'P',
      'A',
      'A',
      null, // today, not punched yet
      null,
      null,
      'OFF',
    ]);
  });

  it('adds them up, and rates availability', () => {
    const totals = monthTotals(days);
    expect(totals).toMatchObject({
      present: 3,
      early: 1,
      regular: 1,
      late: 1,
      absent: 3,
      scheduledSeconds: 5 * 8 * 3600,
      workedSeconds: 18 * 3600,
      overtimeSeconds: 3 * 3600,
    });
    expect(monthStats(totals, 90)).toEqual({
      percent: { early: 16.7, regular: 16.7, late: 16.7, absent: 50 },
      balanceSeconds: 22 * 3600,
      availabilityPercent: 45,
      thresholdPercent: 90,
      availability: 'bad',
    });
    expect(monthStats(totals, 45).availability).toBe('good');
    expect(monthStats(totals, 0).availability).toBeNull();
  });

  it('has no absences after someone left, or without a shift', () => {
    const base = {
      worked: new Map(),
      joined: '2026-01-01',
      today: '2027-01-01',
    };
    const left = monthDays(daysOf('2026-12'), {
      ...base,
      shift,
      left: '2026-12-02',
    });
    expect(monthTotals(left).absent).toBe(2);
    const none = monthDays(daysOf('2026-12'), {
      ...base,
      shift: null,
      left: null,
    });
    expect(none.every((d) => d.code === null)).toBe(true);
  });

  it('knows holidays, leave and marks; coming in wins', () => {
    const leave = (part: 'full' | 'half' | number, isPaid = true) => ({
      leave: { name: 'Sick', isPaid, part },
    });
    const away = monthDays(daysOf('2026-12').slice(0, 10), {
      shift,
      worked: new Map([['2026-12-01', worked('REGULAR', 4)]]),
      away: new Map<string, AwayDay>([
        ['2026-12-01', leave('half')],
        ['2026-12-02', leave('full')],
        ['2026-12-03', leave('full', false)],
        [
          '2026-12-04',
          { holiday: { name: 'Feast', payMultiplier: '2' }, ...leave('full') },
        ],
        [
          '2026-12-05',
          { holiday: { name: 'Feast', payMultiplier: '2' }, ...leave('full') },
        ],
        ['2026-12-06', leave(7200)],
        [
          '2026-12-07',
          {
            holiday: { name: 'Feast', payMultiplier: '2' },
            mark: { code: 'A' as const, note: 'Was open' },
          },
        ],
        ['2026-12-10', leave('full')],
      ]),
      joined: '2026-01-01',
      left: null,
      today: '2026-12-08',
    });
    expect(away.map((d) => d.code)).toEqual([
      'P',
      'LV',
      'LV',
      'OFF',
      'H',
      'A',
      'A',
      null,
      null,
      'LV',
    ]);
    expect(away[6].label).toBe('Was open');
    expect(monthTotals(away)).toMatchObject({
      leave: 3,
      holiday: 1,
      absent: 2,
      // Half a day, a full day, two hours; not the unpaid or future one.
      leaveSeconds: (4 + 8 + 2) * 3600,
      scheduledSeconds: 5 * 8 * 3600,
    });
  });
});
