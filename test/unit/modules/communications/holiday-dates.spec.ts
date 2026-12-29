import {
  holidaysByDay,
  occurrences,
} from '../../../../src/modules/communications/holiday-dates.js';

const holiday = (start: string, end: string, repeatsYearly = false) => ({
  name: start,
  startDate: new Date(start),
  endDate: new Date(end),
  repeatsYearly,
  payMultiplier: '2',
  departments: [] as { id: string }[],
});

describe('holiday dates', () => {
  it('happens once, unless it repeats', () => {
    const once = holiday('2025-12-16', '2025-12-16');
    expect(occurrences(once, '2025-12-01', '2027-12-31')).toHaveLength(1);
    expect(
      occurrences(
        { ...once, repeatsYearly: true },
        '2024-01-01',
        '2027-12-31',
      ).map((o) => o.start),
    ).toEqual(['2025-12-16', '2026-12-16', '2027-12-16']);
  });

  it('repeats over New Year', () => {
    expect(
      occurrences(
        holiday('2024-12-30', '2025-01-02', true),
        '2027-01-01',
        '2027-01-31',
      ),
    ).toEqual([{ start: '2026-12-30', end: '2027-01-02' }]);
  });

  it('gives the days of a department', () => {
    const all = [
      holiday('2026-12-30', '2027-01-03'),
      {
        ...holiday('2027-01-10', '2027-01-10'),
        departments: [{ id: 'sales' }],
      },
    ];
    const days = (department: string) => [
      ...holidaysByDay(all, '2027-01-01', '2027-01-31', department).keys(),
    ];
    expect(days('hr')).toEqual(['2027-01-01', '2027-01-02', '2027-01-03']);
    expect(days('sales')).toHaveLength(4);
  });

  it('takes the highest rate when holidays overlap', () => {
    const at = (...rates: string[]) =>
      holidaysByDay(
        rates.map((payMultiplier) => ({
          ...holiday('2027-01-10', '2027-01-10'),
          payMultiplier,
        })),
        '2027-01-01',
        '2027-01-31',
        'hr',
      ).get('2027-01-10')?.payMultiplier;
    expect(at('3', '1.5')).toBe('3');
    expect(at('1.5', '10')).toBe('10');
  });
});
