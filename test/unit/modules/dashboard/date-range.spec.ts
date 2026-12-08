import { describe, expect, it } from 'vitest';
import {
  chartPeriods,
  chartUnit,
  namedRange,
  RangeName,
} from '../../../../src/modules/dashboard/date-range.js';
import { tradingResult } from '../../../../src/modules/dashboard/dashboard.service.js';

const on = (day: string) => new Date(`${day}T00:00:00.000Z`);
const range = (name: RangeName, today: string) => {
  const { from, to } = namedRange(name, on(today));
  return [from, to].map((d) => d?.toISOString().slice(0, 10) ?? null);
};

describe('namedRange', () => {
  it.each([
    [RangeName.Total, '2026-12-08', [null, null]],
    [RangeName.Today, '2026-12-08', ['2026-12-08', '2026-12-08']],
    [RangeName.Last7Days, '2026-12-08', ['2026-12-02', '2026-12-08']],
    // A Tuesday, a Sunday and a Monday.
    [RangeName.ThisWeek, '2026-12-08', ['2026-12-07', '2026-12-13']],
    [RangeName.ThisWeek, '2026-12-13', ['2026-12-07', '2026-12-13']],
    [RangeName.LastWeek, '2026-12-07', ['2026-11-30', '2026-12-06']],
    [RangeName.ThisMonth, '2028-02-10', ['2028-02-01', '2028-02-29']],
    [RangeName.LastMonth, '2027-01-31', ['2026-12-01', '2026-12-31']],
    [RangeName.ThisYear, '2026-12-08', ['2026-01-01', '2026-12-31']],
    [RangeName.LastYear, '2026-12-08', ['2025-01-01', '2025-12-31']],
  ])('%s on %s', (name, today, expected) => {
    expect(range(name, today)).toEqual(expected);
  });
});

describe('charts', () => {
  it('uses days, then months, then years', () => {
    expect(chartUnit(on('2026-12-01'), on('2026-12-31'))).toBe('day');
    expect(chartUnit(on('2026-01-01'), on('2026-12-31'))).toBe('month');
    expect(chartUnit(on('2020-01-01'), on('2026-12-31'))).toBe('year');
  });

  it('leaves no period out', () => {
    expect(chartPeriods(on('2026-02-27'), on('2026-03-02'), 'day')).toEqual([
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
      '2026-03-02',
    ]);
    expect(chartPeriods(on('2026-11-30'), on('2027-01-01'), 'month')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
    ]);
    expect(chartPeriods(on('2024-12-31'), on('2026-01-01'), 'year')).toEqual([
      '2024',
      '2025',
      '2026',
    ]);
  });
});

describe('tradingResult', () => {
  const totals = (sales: string) => {
    const of = (total: string) => ({ count: 1, total });
    return tradingResult({
      sales: of(sales),
      purchaseReturns: of('50.50'),
      purchases: of('700.00'),
      saleReturns: of('100.00'),
      expenses: of('25.25'),
    });
  };

  it("follows Laravel's formula", () => {
    expect(totals('1000.00')).toMatchObject({
      result: '225.25',
      status: 'profit',
    });
    expect(totals('0.00')).toMatchObject({ result: '-774.75', status: 'loss' });
    expect(totals('774.75')).toMatchObject({
      result: '0.00',
      status: 'profit',
    });
  });
});
