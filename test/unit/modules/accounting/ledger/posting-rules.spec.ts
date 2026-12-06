import { BadRequestException } from '@nestjs/common';
import { PaymentDirection, SystemAccount } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import {
  type AccountRef,
  checkBalanced,
  type DraftLine,
  paymentLines,
  reversalLines,
} from '../../../../../src/modules/accounting/ledger/posting-rules.js';

const d = (value: Decimal.Value) => new Decimal(value);
const CASH: AccountRef = { accountId: 'cash-account' };
const CONTACT = 'contact-1';
const METHOD = 'method-1';

/** "Dr RECEIVABLES 100.00 (contact-1)" per line, for readable assertions. */
function show(lines: DraftLine[]): string[] {
  return lines.map((line) => {
    const name =
      'system' in line.account ? line.account.system : line.account.accountId;
    const side = line.debit.gt(0)
      ? `Dr ${name} ${line.debit.toFixed(2)}`
      : `Cr ${name} ${line.credit.toFixed(2)}`;
    const tags = [line.contactId, line.paymentMethodId].filter(Boolean);
    return tags.length ? `${side} (${tags.join(', ')})` : side;
  });
}

const payment = (
  direction: PaymentDirection,
  amounts: {
    amount: number;
    settled: number;
    advanceUsed?: number;
    advanceCreated?: number;
  },
  money: AccountRef | null = CASH,
) =>
  paymentLines({
    direction,
    contactId: CONTACT,
    money,
    paymentMethodId: METHOD,
    amount: d(amounts.amount),
    settled: d(amounts.settled),
    advanceUsed: d(amounts.advanceUsed ?? 0),
    advanceCreated: d(amounts.advanceCreated ?? 0),
  });

describe('paymentLines', () => {
  it('money received pays receivables', () => {
    expect(show(payment('IN', { amount: 1500, settled: 1500 }))).toEqual([
      'Dr cash-account 1500.00 (method-1)',
      `Cr ${SystemAccount.RECEIVABLES} 1500.00 (contact-1)`,
    ]);
  });

  it('money received with an advance used and a new advance left', () => {
    const lines = payment('IN', {
      amount: 1000,
      settled: 1200,
      advanceUsed: 300,
      advanceCreated: 100,
    });
    expect(show(lines)).toEqual([
      'Dr cash-account 1000.00 (method-1)',
      'Dr CUSTOMER_ADVANCES 300.00 (contact-1)',
      'Cr RECEIVABLES 1200.00 (contact-1)',
      'Cr CUSTOMER_ADVANCES 100.00 (contact-1)',
    ]);
    expect(() => checkBalanced(lines)).not.toThrow();
  });

  it('a customer advance with no dues', () => {
    expect(
      show(payment('IN', { amount: 700, settled: 0, advanceCreated: 700 })),
    ).toEqual([
      'Dr cash-account 700.00 (method-1)',
      'Cr CUSTOMER_ADVANCES 700.00 (contact-1)',
    ]);
  });

  it('money paid to a supplier settles payables, mirrored', () => {
    const lines = payment('OUT', {
      amount: 1000,
      settled: 1200,
      advanceUsed: 300,
      advanceCreated: 100,
    });
    expect(show(lines)).toEqual([
      'Dr PAYABLES 1200.00 (contact-1)',
      'Dr SUPPLIER_ADVANCES 100.00 (contact-1)',
      'Cr SUPPLIER_ADVANCES 300.00 (contact-1)',
      'Cr cash-account 1000.00 (method-1)',
    ]);
    expect(() => checkBalanced(lines)).not.toThrow();
  });

  it('an advance brought in from before posts against Opening balances, without a method', () => {
    expect(
      show(
        payment('IN', { amount: 500, settled: 0, advanceCreated: 500 }, null),
      ),
    ).toEqual([
      'Dr OPENING_BALANCES 500.00',
      'Cr CUSTOMER_ADVANCES 500.00 (contact-1)',
    ]);
    expect(
      show(
        payment('OUT', { amount: 500, settled: 0, advanceCreated: 500 }, null),
      ),
    ).toEqual([
      'Dr SUPPLIER_ADVANCES 500.00 (contact-1)',
      'Cr OPENING_BALANCES 500.00',
    ]);
  });

  it("a director's method: money goes to the director's account, still tagged with the method", () => {
    const lines = payment(
      'IN',
      { amount: 200, settled: 200 },
      { accountId: 'director-account' },
    );
    expect(show(lines)[0]).toBe('Dr director-account 200.00 (method-1)');
  });

  it('refuses amounts that do not add up', () => {
    expect(() => payment('IN', { amount: 100, settled: 90 })).toThrow(
      /does not balance/,
    );
  });
});

describe('reversalLines', () => {
  it('swaps every debit and credit, so the two entries cancel', () => {
    const lines = payment('IN', {
      amount: 1000,
      settled: 1200,
      advanceUsed: 300,
      advanceCreated: 100,
    });
    const reversed = reversalLines(lines);
    expect(show(reversed)).toEqual([
      'Cr cash-account 1000.00 (method-1)',
      'Cr CUSTOMER_ADVANCES 300.00 (contact-1)',
      'Dr RECEIVABLES 1200.00 (contact-1)',
      'Dr CUSTOMER_ADVANCES 100.00 (contact-1)',
    ]);
    const net = [...lines, ...reversed].reduce(
      (sum, l) => sum.plus(l.debit).minus(l.credit),
      d(0),
    );
    expect(net.toFixed(2)).toBe('0.00');
    expect(() => checkBalanced(reversed)).not.toThrow();
  });
});

describe('checkBalanced', () => {
  const line = (debit: number, credit: number): DraftLine => ({
    account: CASH,
    debit: d(debit),
    credit: d(credit),
  });

  it.each([
    [[line(100, 0)], /at least two lines/],
    [[line(100, 0), line(0, 90)], /must be equal/],
    [[line(100, 100), line(0, 0)], /not both/],
    [[line(0, 0), line(0, 0)], /not both/],
    [[line(-5, 0), line(0, -5)], /negative/],
    [[line(1.00001, 0), line(0, 1.00001)], /4 decimals/],
  ])('refuses %#', (lines, message) => {
    let error: unknown;
    try {
      checkBalanced(lines);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as Error).message).toMatch(message);
  });

  it('accepts a balanced entry', () => {
    expect(() =>
      checkBalanced([line(100, 0), line(50.5, 0), line(0, 150.5)]),
    ).not.toThrow();
  });
});
