import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import {
  type Charges,
  computeTotals,
  diffLines,
  landedCosts,
  purchaseLines,
  purchaseReturnLines,
} from '../../../../src/modules/purchases/purchase-math.js';

const line = (quantity: number, unitPrice: Decimal.Value) => ({
  quantity,
  unitPrice: new Decimal(unitPrice),
});
const charges = (over: Partial<Charges> = {}): Charges => ({
  discountType: null,
  discountValue: new Decimal(0),
  taxAmount: new Decimal(0),
  shippingCost: new Decimal(0),
  ...over,
});
const total = (values: Decimal[]) => Decimal.sum(...values).toFixed(4);

describe('computeTotals', () => {
  it('takes the discount off, then adds tax and shipping', () => {
    const result = computeTotals(
      [line(2, '100'), line(1, '33.33')],
      charges({
        discountType: 'PERCENT',
        discountValue: new Decimal('7.5'),
        taxAmount: new Decimal(10),
        shippingCost: new Decimal(5),
      }),
    );
    expect(result.subTotal.toFixed(2)).toBe('233.33');
    expect(result.discountAmount.toFixed(4)).toBe('17.5000');
    expect(result.grandTotal.toFixed(2)).toBe('230.83');
  });

  it('ignores a discount value without a type', () => {
    const result = computeTotals(
      [line(1, 100)],
      charges({ discountValue: new Decimal(50) }),
    );
    expect(result.grandTotal.toFixed(2)).toBe('100.00');
  });

  it('refuses a discount above the subtotal, over 100 percent, and totals no column holds', () => {
    const discount = (discountType: 'FIXED' | 'PERCENT', value: number) => () =>
      computeTotals(
        [line(1, 100)],
        charges({ discountType, discountValue: new Decimal(value) }),
      );
    expect(discount('FIXED', 101)).toThrow(/more than the subtotal/);
    expect(discount('PERCENT', 101)).toThrow(/at most 100/);
    expect(() =>
      computeTotals([line(1_000_000, '99999999999')], charges()),
    ).toThrow(/too large/);
  });
});

describe('landedCosts', () => {
  it('spreads by value and adds up exactly', () => {
    const lines = [line(1, 100), line(3, 50), line(7, '0.01')];
    const costs = landedCosts(lines, new Decimal('260.07'));
    expect(total(costs)).toBe('260.0700');
    expect(costs[0].toNumber()).toBeCloseTo(104, 1);
  });

  it('spreads shipping on free goods by quantity', () => {
    const costs = landedCosts([line(1, 0), line(3, 0)], new Decimal(100));
    expect(costs.map((c) => c.toFixed(2))).toEqual(['25.00', '75.00']);
  });

  it('never goes negative or loses a fraction, whatever the numbers', () => {
    for (let run = 0; run < 200; run++) {
      const lines = Array.from({ length: 1 + (run % 13) }, (_, i) =>
        line(1 + ((run * 7 + i) % 9), (((run + 3) * (i + 11)) % 997) / 100),
      );
      const grand = new Decimal((run * 7919) % 100_003).div(100);
      const costs = landedCosts(lines, grand);
      expect(total(costs)).toBe(grand.toFixed(4));
      expect(costs.every((c) => c.gte(0))).toBe(true);
    }
  });
});

describe('diffLines', () => {
  it('keeps equal lines once each and reports the rest', () => {
    const key = (value: string) => value;
    const result = diffLines(['a', 'a', 'b'], ['a', 'c'], key, key);
    expect(result).toEqual({
      kept: [{ existing: 'a', wanted: 'a' }],
      removed: ['a', 'b'],
      added: ['c'],
    });
  });
});

describe('posting lines', () => {
  const balance = (lines: { debit: Decimal; credit: Decimal }[]) =>
    lines.reduce((n, l) => n.plus(l.debit).minus(l.credit), new Decimal(0));

  it('owes the supplier, or takes the money at once', () => {
    const due = purchaseLines(new Decimal(10), { supplierId: 's' });
    expect(due[1]).toMatchObject({ contactId: 's' });
    const paid = purchaseLines(new Decimal(10), {
      money: { accountId: 'cash' },
      paymentMethodId: 'm',
    });
    expect(paid[1]).toMatchObject({ paymentMethodId: 'm' });
    expect(balance(due).isZero() && balance(paid).isZero()).toBe(true);
    expect(purchaseLines(new Decimal(0), { supplierId: 's' })).toEqual([]);
  });

  it('books the difference between refund and cost of returned goods', () => {
    for (const [value, cost, lines] of [
      [100, 100, 2],
      [90, 100, 3],
      [110, 100, 3],
      [0, 100, 2],
    ]) {
      const posted = purchaseReturnLines(
        's',
        new Decimal(value),
        new Decimal(cost),
      );
      expect(posted).toHaveLength(lines);
      expect(balance(posted).isZero()).toBe(true);
    }
  });
});
