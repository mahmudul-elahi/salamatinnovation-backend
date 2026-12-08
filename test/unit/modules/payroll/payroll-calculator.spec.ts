import type { AwayDay } from '../../../../src/modules/attendance/away-days.js';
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
}

const run = (c: Case) =>
  calculatePay({
    days: payDays(c.days ?? NOVEMBER, {
      shift: c.shift === undefined ? shift : c.shift,
      attended: new Map([
        ...(c.worked ?? WORKDAYS).map((day): [string, Attended] => [
          day,
          {
            minutes: c.minutes ?? 480,
            scheduledMinutes: 480,
            late: c.late ?? false,
          },
        ]),
        ...(c.extra ?? []),
      ]),
      away: new Map(c.away),
      joined: c.joined ?? '2020-01-01',
      hourLeavePaysWholeDay: c.hourLeavePaysWholeDay ?? true,
    }),
    monthlySalary: 30000,
    basis: c.basis ?? 'HOURLY',
    considerOvertime: c.considerOvertime ?? false,
    latesPerLostDay: c.latesPerLostDay ?? 0,
    components: c.components ?? [],
  });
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
      expect(at({ holiday: 'Feast' })).toBe('30000.00');
      expect(at(leave('full'))).toBe('30000.00');
      expect(at(leave('full', false))).toBe('29000.00');
      expect(at({ mark: { code: 'OFF', note: null } })).toBe('30000.00');
      expect(at({ holiday: 'Feast', mark: { code: 'A', note: null } })).toBe(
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

    it('pays nothing extra for work on a day off', () => {
      const extra: [string, Attended][] = [
        [FRIDAYS[0], { minutes: 480, scheduledMinutes: 0, late: false }],
      ];
      expect(net({ basis, extra, considerOvertime: true })).toBe('30000.00');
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
