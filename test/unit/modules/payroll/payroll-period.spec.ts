import {
  daysBetween,
  lastPeriod,
  periodName,
} from '../../../../src/modules/payroll/payroll-period.js';

describe('payroll period', () => {
  it.each([
    ['MONTHLY', '2026-12-08', '2026-11-01', '2026-11-30'],
    ['MONTHLY', '2026-01-01', '2025-12-01', '2025-12-31'],
    ['MONTHLY', '2028-03-31', '2028-02-01', '2028-02-29'],
    // 2026-12-07 is a Monday.
    ['WEEKLY', '2026-12-07', '2026-11-30', '2026-12-06'],
    ['WEEKLY', '2026-12-13', '2026-11-30', '2026-12-06'],
  ] as const)('%s on %s: %s to %s', (period, today, from, to) => {
    expect(lastPeriod(period, today)).toEqual({ from, to });
  });

  it('names whole months', () => {
    expect(periodName({ from: '2026-11-01', to: '2026-11-30' })).toBe(
      'November 2026',
    );
    expect(periodName({ from: '2026-11-01', to: '2026-11-29' })).toBe(
      '2026-11-01 to 2026-11-29',
    );
    expect(daysBetween({ from: '2026-11-29', to: '2026-12-01' })).toEqual([
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
    ]);
  });
});
