import { parseFilters } from '../../../../src/modules/reports/report-filters.js';
import { REPORTS } from '../../../../src/modules/reports/reports.service.js';

const A = '3f0e8a52-7d1c-4b69-9a57-0c2d5b1e6f01';
const B = '3f0e8a52-7d1c-4b69-9a57-0c2d5b1e6f02';

describe('parseFilters', () => {
  it('splits ids and statuses, and ignores empty values', () => {
    expect(
      parseFilters(
        { branchId: `${A}, ${B}`, customerId: [A], status: 'due', search: '' },
        ['branchId', 'customerId', 'status', 'search'],
        ['DUE', 'PAID'],
      ),
    ).toEqual({ branchId: [A, B], customerId: [A], status: ['DUE'] });
  });

  it.each([
    [{ customerId: A }, /customerId/],
    [{ branchId: 'x' }, /branchId/],
    [{ from: '2026-02-30' }, /from/],
    [{ from: '2026-02-02', to: '2026-02-01' }, /on or before/],
    [{ status: 'LOST' }, /one of: DUE/],
  ])('refuses %j', (raw, message) => {
    let response: unknown;
    try {
      parseFilters(raw, ['from', 'to', 'branchId', 'status'], ['DUE']);
    } catch (error) {
      response = (error as { getResponse(): unknown }).getResponse();
    }
    expect(JSON.stringify(response)).toMatch(message);
  });
});

describe('REPORTS', () => {
  it('have their own keys, and columns that are always printed', () => {
    const keys = REPORTS.map((report) => report.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const report of REPORTS) {
      expect(report.columns.some((column) => column.always)).toBe(true);
    }
  });
});
