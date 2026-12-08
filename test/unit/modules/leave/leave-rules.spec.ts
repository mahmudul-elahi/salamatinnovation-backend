import {
  accruals,
  isEligible,
  isUnlimited,
  leaveDays,
  leaveYear,
} from '../../../../src/modules/leave/leave-rules.js';

const monthly = { accrual: 'MONTHLY', days: 1, prorate: false } as const;
const list = (
  type: Parameters<typeof accruals>[0],
  joined: string,
  until: string,
  year = leaveYear(1, '2026-06-15'),
) =>
  accruals(type, year, joined, until).map(
    (a) => `${a.periodStart} ${a.days.toString()}`,
  );

describe('leave rules', () => {
  it.each([
    [1, '2026-12-08', '2026-01-01', '2026-12-31'],
    [7, '2026-06-30', '2025-07-01', '2026-06-30'],
    [7, '2026-07-01', '2026-07-01', '2027-06-30'],
    [3, '2028-02-29', '2027-03-01', '2028-02-29'],
  ])('a year from month %i holds %s', (month, day, start, end) => {
    expect(leaveYear(month, day)).toEqual({ start, end });
  });

  it('grants each month that has begun, the current one included', () => {
    expect(list(monthly, '2020-01-01', '2026-03-01')).toEqual([
      '2026-01-01 1',
      '2026-02-01 1',
      '2026-03-01 1',
    ]);
    expect(list(monthly, '2020-01-01', '2026-12-31')).toHaveLength(12);
    // As in Laravel, also for the months before someone joined.
    expect(list(monthly, '2026-03-20', '2026-03-31')).toHaveLength(3);
  });

  it('pro-rates to half days from the joining date', () => {
    const type = { ...monthly, prorate: true };
    expect(list(type, '2026-02-15', '2026-03-31')).toEqual([
      '2026-02-01 0.5',
      '2026-03-01 1',
    ]);
    expect(
      list(
        { accrual: 'YEARLY', days: 10, prorate: true },
        '2026-07-01',
        '2026-07-01',
      ),
    ).toEqual(['2026-01-01 5']);
  });

  it('grants nothing for a type without days', () => {
    expect(list({ ...monthly, days: 0 }, '2020-01-01', '2026-12-31')).toEqual(
      [],
    );
  });

  it('counts working days, and half a day for half days and hours', () => {
    const off = (day: string) => day === '2026-12-11' || day === '2026-12-16';
    const days = (...args: [Parameters<typeof leaveDays>[0], string, string]) =>
      leaveDays(...args, off);
    expect(days('MULTI_DAY', '2026-12-10', '2026-12-17')).toBe(6);
    expect(days('SINGLE_DAY', '2026-12-10', '2026-12-10')).toBe(1);
    expect(days('SINGLE_DAY', '2026-12-11', '2026-12-11')).toBe(0);
    expect(days('HALF_DAY', '2026-12-10', '2026-12-10')).toBe(0.5);
    expect(days('HOURS', '2026-12-10', '2026-12-10')).toBe(0.5);
  });

  it('is open to the statuses listed, or to all', () => {
    const lists = {
      paidLeaveStatusIds: ['permanent'],
      unpaidLeaveStatusIds: [],
    };
    expect(isEligible({ isPaid: true }, 'permanent', lists)).toBe(true);
    expect(isEligible({ isPaid: true }, 'probation', lists)).toBe(false);
    expect(isEligible({ isPaid: false }, 'probation', lists)).toBe(true);
  });

  it('has no limit only for unpaid leave without days', () => {
    expect(isUnlimited({ isPaid: false, days: 0 })).toBe(true);
    expect(isUnlimited({ isPaid: false, days: 5 })).toBe(false);
    expect(isUnlimited({ isPaid: true, days: 0 })).toBe(false);
  });
});
