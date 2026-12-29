import { Decimal } from 'decimal.js';
import {
  type BookedMove,
  csvDelimiter,
  matchStatement,
  readStatement,
  statementAmount,
  statementDay,
} from '../../../../src/modules/closing/bank-statement.js';

describe('bank statement', () => {
  it('finds what separates the columns', () => {
    expect(csvDelimiter('Date,Amount\n2026-12-01,"1,500"')).toBe(',');
    expect(csvDelimiter('Date;Amount\n01/12/2026;1,500.00')).toBe(';');
    expect(csvDelimiter('Date\tAmount\n01/12/2026\t5')).toBe('\t');
  });

  it.each([
    ['2026-12-05', '2026-12-05'],
    ['05/12/2026', '2026-12-05'],
    ['5-Dec-26', '2026-12-05'],
    ['05 December 2026 10:15', '2026-12-05'],
    ['Dec 5, 2026', '2026-12-05'],
    ['31/02/2026', null],
    ['Opening balance', null],
    [1500, null],
  ])('reads the date %s, day first', (cell, day) => {
    expect(statementDay(cell)).toBe(day);
  });

  it.each([
    [1500, '1500'],
    ['1,500.50', '1500.5'],
    ['BDT 1,500.00', '1500'],
    ['(1,500)', '-1500'],
    ['1500 Dr', '-1500'],
    ['1500 Cr', '1500'],
    ['-20', '-20'],
    ['', null],
  ])('reads the amount %s', (cell, amount) => {
    expect(statementAmount(cell)?.toString() ?? null).toBe(amount);
  });

  it('reads the rows under the heading, wherever that is', () => {
    const lines = readStatement([
      ['Account', '0123456'],
      ['Txn Date', 'Particulars', 'Withdrawal', 'Deposit', 'Balance'],
      ['', 'Opening balance', '', '', '1000'],
      ['01/12/2026', 'Cash SLIP-1', '', '740.00', '1740'],
      ['02/12/2026', 'Cheque 55', '100', '', '1640'],
      ['Total', '', '100', '740', ''],
    ]);
    expect(
      lines?.map((l) => [l.date, l.description, l.amount.toString()]),
    ).toEqual([
      ['2026-12-01', 'Cash SLIP-1', '740'],
      ['2026-12-02', 'Cheque 55', '-100'],
    ]);
    expect(
      readStatement([
        ['Date', 'Amount'],
        ['2026-12-01', '-5'],
      ])?.[0]?.amount.toString(),
    ).toBe('-5');
    expect(readStatement([['Name', 'Phone']])).toBeNull();
  });

  it('matches each line with one entry of the books', () => {
    const line = (date: string, amount: string, description = '') => ({
      date,
      description,
      amount: new Decimal(amount),
    });
    const move = (
      entryId: string,
      date: string,
      amount: string,
      code = '',
    ): BookedMove => ({
      entryId,
      date,
      codes: [code],
      amount: new Decimal(amount),
    });
    const found = matchStatement(
      [
        line('2026-12-01', '740'),
        line('2026-12-01', '740'),
        line('2026-12-05', '90', 'Payment RV-000012'),
        line('2026-12-08', '-50'),
        line('2026-12-20', '10'),
      ],
      [
        move('a', '2026-12-03', '740'),
        // Too far away to be the second 740.
        move('b', '2026-12-05', '740'),
        move('c', '2026-12-06', '95', 'RV-000012'),
        move('d', '2026-12-08', '-55'),
        move('e', '2026-12-08', '70'),
      ],
    );
    expect(found.map((l) => [l.status, l.move?.entryId ?? null])).toEqual([
      ['MATCHED', 'a'],
      ['MISSING', null],
      ['MISMATCH', 'c'],
      ['MISMATCH', 'd'],
      ['MISSING', null],
    ]);
  });
});
