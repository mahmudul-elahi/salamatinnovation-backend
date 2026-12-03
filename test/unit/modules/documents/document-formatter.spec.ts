import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { DocumentFormatter } from '../../../../src/modules/documents/document-formatter.js';

const base = {
  timeZone: 'Asia/Dhaka',
  dateFormat: 'DD-MM-YYYY',
  timeFormat: '12h',
  currencySymbol: '৳',
  currencyPosition: 'prefix_with_space',
  decimalSeparator: '.',
  thousandSeparator: ',',
  decimals: 2,
} as const;
const nbsp = ' ';

describe('DocumentFormatter', () => {
  it('formats money the way the company settings say', () => {
    const f = new DocumentFormatter(base);
    expect(f.money(1250.5)).toBe(`৳${nbsp}1,250.50`);
    expect(f.money(new Prisma.Decimal('1234567.005'))).toBe(
      `৳${nbsp}1,234,567.01`,
    );
    expect(f.money(-20)).toBe(`-৳${nbsp}20.00`);
    expect(f.money(null)).toBe('');
    expect(
      new DocumentFormatter({
        ...base,
        currencyPosition: 'suffix_only',
        decimalSeparator: ',',
        thousandSeparator: '.',
        decimals: 0,
      }).money('98765.4'),
    ).toBe('98.765৳');
    expect(
      new DocumentFormatter({ ...base, thousandSeparator: 'none' }).number(
        1234.5,
        1,
      ),
    ).toBe('1234.5');
  });

  it('formats dates in the business time zone and format', () => {
    const f = new DocumentFormatter(base);
    // 20:30 UTC is already the next day in Dhaka (UTC+6).
    const at = new Date('2026-12-03T20:30:00Z');
    expect(f.date(at)).toBe('04-12-2026');
    expect(f.dateTime(at)).toBe('04-12-2026 02:30 AM');
    expect(
      new DocumentFormatter({
        ...base,
        dateFormat: 'YYYY/MM/DD',
        timeFormat: '24h',
      }).dateTime(at),
    ).toBe('2026/12/04 02:30');
    // A calendar date (@db.Date) is not shifted.
    expect(f.date(new Date('2026-12-03T00:00:00Z'), { calendar: true })).toBe(
      '03-12-2026',
    );
  });
});
