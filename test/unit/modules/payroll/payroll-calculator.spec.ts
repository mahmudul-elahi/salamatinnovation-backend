import type { AwayDay } from '../../../../src/modules/attendance/away-days.js';
import type { DaysOffRow } from '../../../../src/modules/employees/days-off.js';
import type { ShiftHours } from '../../../../src/modules/employees/work-shift-time.js';
import {
  type Attended,
  calculatePay,
  type ComponentValue,
  payDays,
  type PayResult,
} from '../../../../src/modules/payroll/payroll-calculator.js';
import { daysBetween } from '../../../../src/modules/payroll/payroll-period.js';

// November 2026: 30 days, Fridays off on 6, 13, 20 and 27, so 26 working
// days of 8 hours. At 30000 a day is worth 1000.
const NOVEMBER = daysBetween({ from: '2026-11-01', to: '2026-11-30' });
const FRIDAYS = ['06', '13', '20', '27'].map((d) => `2026-11-${d}`);
const WORKDAYS = NOVEMBER.filter((d) => !FRIDAYS.includes(d));
const shift: ShiftHours = {
  type: 'REGULAR',
  startTime: '10:00',
  endTime: '18:00',
  weekendDays: ['FRIDAY'],
  days: [],
};

interface Case {
  worked?: string[];
  minutes?: number;
  late?: boolean;
  limits?: Attended['limits'];
  extra?: [string, Attended][];
  away?: [string, AwayDay][];
  basis?: 'HOURLY' | 'DAILY_LOG' | 'NONE';
  considerOvertime?: boolean;
  components?: ComponentValue[];
  joined?: string;
  hourLeavePaysWholeDay?: boolean;
  latesPerLostDay?: number;
  days?: string[];
  shift?: ShiftHours | null;
  swapped?: [string, ShiftHours][];
  daysOff?: DaysOffRow[];
  dayOffRate?: string;
}

const run = (c: Case) =>
  calculatePay({
    days: payDays(c.days ?? NOVEMBER, {
      shift: c.shift === undefined ? shift : c.shift,
      swapped: new Map(c.swapped),
      daysOff: c.daysOff,
      attended: new Map([
        ...(c.worked ?? WORKDAYS).map((day): [string, Attended] => [
          day,
          {
            minutes: c.minutes ?? 480,
            scheduledMinutes: 480,
            late: c.late ?? false,
            limits: c.limits ?? null,
          },
        ]),
        ...(c.extra ?? []),
      ]),
      away: new Map(c.away),
      joined: c.joined ?? '2020-01-01',
      hourLeavePaysWholeDay: c.hourLeavePaysWholeDay ?? true,
      dayOffRate: c.dayOffRate ?? '2',
    }),
    monthlySalary: 30000,
    basis: c.basis ?? 'HOURLY',
    considerOvertime: c.considerOvertime ?? false,
    latesPerLostDay: c.latesPerLostDay ?? 0,
    components: c.components ?? [],
  });
const FEAST = { name: 'Feast', payMultiplier: '2' };
const net = (c: Case) => (run(c) as PayResult).netSalary.toFixed(2);
const items = (c: Case) =>
  (run(c) as PayResult).items.map(
    (i) => `${i.type} ${i.label} ${i.amount.toFixed(2)}`,
  );
const first = (n: number) => WORKDAYS.slice(0, n);
const leave = (part: 'full' | 'half' | number, isPaid = true): AwayDay => ({
  leave: { name: 'Leave', isPaid, part },
});

describe('calculatePay', () => {
  describe.each(['HOURLY', 'DAILY_LOG'] as const)('%s', (basis) => {
    it('pays a full month, and days off with it', () => {
      expect(net({ basis })).toBe('30000.00');
      // 4 Fridays and 13 days of the 30.
      expect(net({ basis, worked: first(13) })).toBe('17000.00');
    });

    it('pays holidays and paid leave, not unpaid leave', () => {
      const [last] = WORKDAYS.slice(-1);
      const at = (away: AwayDay) =>
        net({ basis, worked: first(25), away: [[last, away]] });
      expect(at({ holiday: FEAST })).toBe('30000.00');
      expect(at(leave('full'))).toBe('30000.00');
      expect(at(leave('full', false))).toBe('29000.00');
      expect(at({ mark: { code: 'OFF', note: null } })).toBe('30000.00');
      expect(at({ holiday: FEAST, mark: { code: 'A', note: null } })).toBe(
        '29000.00',
      );
    });

    it('pays half days, and hours as the setting says', () => {
      const [last] = WORKDAYS.slice(-1);
      const at = (part: 'half' | number, hourLeavePaysWholeDay: boolean) =>
        net({
          basis,
          worked: first(25),
          away: [[last, leave(part)]],
          hourLeavePaysWholeDay,
        });
      expect(at('half', true)).toBe('29500.00');
      expect(at(7200, true)).toBe('30000.00');
      expect(at(7200, false)).toBe('29250.00');
    });

    it('pays whole and half days by the rule of the shift', () => {
      const [last] = WORKDAYS.slice(-1);
      const at = (minutes: number, away?: AwayDay) =>
        net({
          basis,
          worked: first(25),
          extra: [
            [
              last,
              {
                minutes,
                scheduledMinutes: 480,
                late: false,
                limits: { half: 240, full: 450 },
              },
            ],
          ],
          away: away && [[last, away]],
        });
      expect(at(450)).toBe('30000.00');
      expect(at(449)).toBe('29500.00');
      expect(at(240)).toBe('29500.00');
      // Too short for half a day: only what was worked.
      expect(at(120)).toBe('29250.00');
      expect(at(300, leave('half'))).toBe('30000.00');
      expect(at(300, leave('half', false))).toBe('29500.00');
      expect(at(120, leave('half'))).toBe('29750.00');
    });

    it('keeps extra hours apart from a day cut to half', () => {
      const day = (minutes: number): Attended => ({
        minutes,
        scheduledMinutes: 480,
        late: false,
        limits: { half: 240, full: 450 },
      });
      const c: Case = {
        basis,
        worked: first(24),
        extra: [
          [WORKDAYS[24], day(720)],
          [WORKDAYS[25], day(240)],
        ],
      };
      expect(net(c)).toBe('29500.00');
      // Four hours more, at 125 an hour and a half.
      expect(net({ ...c, considerOvertime: true })).toBe('30250.00');
    });

    it('pays hours worked on a holiday by its multiplier', () => {
      const [last] = WORKDAYS.slice(-1);
      const at = (minutes: number, rate: string, considerOvertime = false) =>
        items({
          basis,
          considerOvertime,
          worked: first(25),
          extra: [
            [
              last,
              { minutes, scheduledMinutes: 480, late: false, limits: null },
            ],
          ],
          away: [[last, { holiday: { name: 'Feast', payMultiplier: rate } }]],
        });
      const basic = 'BASIC Basic salary (earned) 30000.00';
      expect(at(480, '2')).toEqual([basic, 'EARNING Holiday work 1000.00']);
      expect(at(240, '1.5')).toEqual([basic, 'EARNING Holiday work 250.00']);
      expect(at(480, '1')).toEqual([basic]);
      // Two hours past the shift, only when overtime counts.
      expect(at(600, '2')).toEqual([basic, 'EARNING Holiday work 1000.00']);
      expect(at(600, '2', true)).toEqual([
        basic,
        'EARNING Holiday work 1500.00',
      ]);
    });

    describe('work on a day off', () => {
      const basic = 'BASIC Basic salary (earned) 30000.00';
      const onFriday = (minutes: number): Case => ({
        basis,
        extra: [
          [
            FRIDAYS[0],
            { minutes, scheduledMinutes: 0, late: false, limits: null },
          ],
        ],
      });

      it('pays its hours again, by the setting', () => {
        const day = onFriday(480);
        expect(items(day)).toEqual([basic, 'EARNING Day off work 1000.00']);
        expect(items(onFriday(240))).toContain('EARNING Day off work 500.00');
        expect(items({ ...day, dayOffRate: '1.5' })).toContain(
          'EARNING Day off work 500.00',
        );
        expect(items({ ...day, dayOffRate: '1' })).toEqual([basic]);
        // Two hours past the shift, only when overtime counts.
        expect(items(onFriday(600))).toContain('EARNING Day off work 1000.00');
        expect(items({ ...onFriday(600), considerOvertime: true })).toEqual([
          basic,
          'EARNING Day off work 1500.00',
        ]);
        expect((run(day) as PayResult).work).toMatchObject({
          paidDays: 4,
          dayOffMinutes: 480,
          holidayMinutes: 0,
        });
      });

      it('pays a holiday on it once, by the higher rate', () => {
        const at = (holiday: string, dayOffRate: string) =>
          items({
            ...onFriday(480),
            dayOffRate,
            away: [
              [FRIDAYS[0], { holiday: { ...FEAST, payMultiplier: holiday } }],
            ],
          }).slice(1);
        expect(at('2', '2')).toEqual(['EARNING Holiday work 1000.00']);
        expect(at('3', '2')).toEqual(['EARNING Holiday work 2000.00']);
        expect(at('1.5', '2')).toEqual(['EARNING Day off work 1000.00']);
      });

      it("keeps to a manager's mark", () => {
        const at = (day: string, code: 'A' | 'OFF') =>
          items({
            basis,
            worked: WORKDAYS.filter((d) => d !== day),
            extra: [
              [
                day,
                {
                  minutes: 480,
                  scheduledMinutes: 480,
                  late: false,
                  limits: null,
                },
              ],
            ],
            away: [[day, { mark: { code, note: null } }]],
          });
        // Marked off on their day off anyway: it still is one.
        expect(at(FRIDAYS[0], 'OFF')).toHaveLength(2);
        expect(at(FRIDAYS[0], 'A')).toEqual([basic]);
        // A mark alone makes no weekly day off.
        expect(at(WORKDAYS[0], 'OFF')).toEqual([basic]);
      });

      it('goes by their own days off, from the day they changed', () => {
        // Mondays off from the 9th on; the Fridays after it are worked.
        const daysOff: DaysOffRow[] = [
          {
            startDate: new Date('2026-11-09T00:00:00Z'),
            followsShift: false,
            weekendDays: ['MONDAY'],
          },
        ];
        const mondays = ['09', '16', '23', '30'].map((d) => `2026-11-${d}`);
        const worked = NOVEMBER.filter(
          (d) => d !== FRIDAYS[0] && !mondays.includes(d),
        );
        expect(items({ basis, daysOff, worked })).toEqual([basic]);
        // The 2nd is a Monday before the change.
        expect(
          net({
            basis,
            daysOff,
            worked: worked.filter((d) => !d.endsWith('02')),
          }),
        ).toBe('29000.00');
        expect(
          items({ basis, daysOff, worked: [...worked, mondays[0]] }),
        ).toEqual([basic, 'EARNING Day off work 1000.00']);
        // Without any: every Friday counts.
        expect(
          net({ basis, daysOff: [{ ...daysOff[0], weekendDays: [] }] }),
        ).toBe('27000.00');
      });

      it('swapped for a working day pays as usual', () => {
        const swapped: [string, ShiftHours][] = [
          [FRIDAYS[0], { ...shift, weekendDays: [] }],
          [WORKDAYS[0], { ...shift, weekendDays: ['SUNDAY'] }],
        ];
        expect(
          items({ basis, swapped, worked: [FRIDAYS[0], ...WORKDAYS.slice(1)] }),
        ).toEqual([basic]);
      });
    });

    it('pays nothing before the joining date, days off included', () => {
      const joined = '2026-11-16';
      const worked = WORKDAYS.filter((d) => d >= joined);
      expect(net({ basis, joined, worked })).toBe('15000.00');
    });

    it('skips someone who never came, unless on paid leave', () => {
      expect(run({ basis, worked: [] })).toBe('NO_ATTENDANCE');
      expect(
        net({
          basis,
          worked: [],
          away: WORKDAYS.map((d): [string, AwayDay] => [d, leave('full')]),
        }),
      ).toBe('30000.00');
    });

    it('pays overtime at one and a half', () => {
      // An hour more on each of the 26 days, at 125 an hour.
      expect(items({ basis, minutes: 540, considerOvertime: true })).toEqual([
        'BASIC Basic salary (earned) 30000.00',
        'EARNING Overtime 4875.00',
      ]);
      expect(net({ basis, minutes: 540 })).toBe('30000.00');
    });

    it('takes a day for every third late arrival, when set', () => {
      const late = { basis, late: true, worked: first(8) };
      expect(net(late)).toBe('12000.00');
      expect(items({ ...late, latesPerLostDay: 3 })).toContain(
        'DEDUCTION Late 8 days 2000.00',
      );
    });
  });

  it('by the hour short days count in part; by the day in full', () => {
    expect(net({ minutes: 240 })).toBe('17000.00');
    expect(net({ minutes: 240, basis: 'DAILY_LOG' })).toBe('30000.00');
  });

  it('adds leave hours to work only up to a full day', () => {
    const [day] = WORKDAYS;
    expect(net({ away: [[day, leave('half')]], considerOvertime: true })).toBe(
      '30000.00',
    );
  });

  it('needs a shift to count hours, whatever attendance says', () => {
    expect(run({ shift: null, worked: first(1) })).toBe('NO_SHIFT');
    expect(net({ shift: null, worked: first(1), basis: 'DAILY_LOG' })).toBe(
      '1000.00',
    );
  });

  it('a part of a month is its share of the salary', () => {
    const days = NOVEMBER.slice(0, 7);
    expect(net({ days, basis: 'NONE' })).toBe('7000.00');
    expect(net({ days })).toBe('7000.00');
  });

  const component = (
    name: string,
    kind: ComponentValue['kind'],
    base: ComponentValue['base'],
    amount: number,
  ): ComponentValue => ({ componentId: name, name, kind, base, amount });
  const components = [
    component('Tax', 'STATUTORY', 'PERCENT_GROSS', 10),
    component('Fund', 'DEDUCTION', 'PERCENT_BASIC', 5),
    component('Mobile', 'ALLOWANCE', 'FIXED', 500),
    component('House', 'ALLOWANCE', 'PERCENT_BASIC', 10),
  ];

  it('takes percentages of what was earned, or of the gross', () => {
    expect(items({ components, worked: first(13) })).toEqual([
      'BASIC Basic salary (earned) 17000.00',
      'EARNING Mobile 500.00',
      'EARNING House 1700.00',
      'DEDUCTION Tax 1920.00',
      'DEDUCTION Fund 850.00',
    ]);
    expect(net({ components, worked: first(13) })).toBe('16430.00');
  });

  it('never goes below 0, and NONE is only the salary', () => {
    const fine = [component('Fine', 'DEDUCTION', 'FIXED', 99999)];
    expect(net({ components: fine })).toBe('0.00');
    expect(items({ components, basis: 'NONE', worked: [] })).toEqual([
      'BASIC Basic salary 30000.00',
    ]);
  });
});
