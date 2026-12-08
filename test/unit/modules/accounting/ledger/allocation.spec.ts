import { BadRequestException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import {
  type OpenDocument,
  planAllocation,
  splitMoney,
} from '../../../../../src/modules/accounting/ledger/allocation.js';

const d = (value: Decimal.Value) => new Decimal(value);

function doc(
  id: string,
  date: string,
  total: number,
  paid = 0,
  sequence = 1,
): OpenDocument {
  return {
    type: 'SALE',
    id,
    number: `PS-${id}`,
    date: new Date(`${date}T00:00:00.000Z`),
    sequence,
    total: d(total),
    paid: d(paid),
  };
}

const amounts = (plan: ReturnType<typeof planAllocation>) =>
  plan.allocations.map((a) => [a.document.id, a.amount.toFixed(2)]);

describe('planAllocation (Laravel applyCustomerPayment)', () => {
  it('pays due documents oldest first; the last one partly', () => {
    const plan = planAllocation({
      amount: d(1500),
      advance: d(0),
      documents: [doc('B', '2026-12-02', 1000), doc('A', '2026-12-01', 1000)],
    });
    expect(amounts(plan)).toEqual([
      ['A', '1000.00'],
      ['B', '500.00'],
    ]);
    expect(plan.settled.toFixed(2)).toBe('1500.00');
    expect(plan.advanceUsed.toFixed(2)).toBe('0.00');
    expect(plan.advanceCreated.toFixed(2)).toBe('0.00');
  });

  it('orders same-day documents by number', () => {
    const plan = planAllocation({
      amount: d(100),
      advance: d(0),
      documents: [
        doc('second', '2026-12-01', 100, 0, 7),
        doc('first', '2026-12-01', 100, 0, 3),
      ],
    });
    expect(amounts(plan)).toEqual([['first', '100.00']]);
  });

  it('pays only what is still due on partly paid documents', () => {
    const plan = planAllocation({
      amount: d(800),
      advance: d(0),
      documents: [
        doc('A', '2026-12-01', 1000, 600),
        doc('B', '2026-12-02', 300),
      ],
    });
    expect(amounts(plan)).toEqual([
      ['A', '400.00'],
      ['B', '300.00'],
    ]);
    expect(plan.advanceCreated.toFixed(2)).toBe('100.00');
  });

  it('uses the earlier advance first, then the new money', () => {
    const plan = planAllocation({
      amount: d(1000),
      advance: d(300),
      documents: [doc('A', '2026-12-01', 1200)],
    });
    expect(amounts(plan)).toEqual([['A', '1200.00']]);
    expect(plan.advanceUsed.toFixed(2)).toBe('300.00');
    // 1000 new + 300 advance - 1200 paid: 100 of the new money is left.
    expect(plan.advanceCreated.toFixed(2)).toBe('100.00');
  });

  it('keeps the unused part of the advance as it is', () => {
    const plan = planAllocation({
      amount: d(50),
      advance: d(500),
      documents: [doc('A', '2026-12-01', 200)],
    });
    expect(plan.advanceUsed.toFixed(2)).toBe('200.00');
    // None of the new money paid anything: all of it becomes an advance.
    expect(plan.advanceCreated.toFixed(2)).toBe('50.00');
  });

  it('turns everything into an advance when nothing is due', () => {
    const plan = planAllocation({
      amount: d(700),
      advance: d(100),
      documents: [doc('A', '2026-12-01', 500, 500)],
    });
    expect(plan.allocations).toEqual([]);
    expect(plan.advanceUsed.toFixed(2)).toBe('0.00');
    expect(plan.advanceCreated.toFixed(2)).toBe('700.00');
  });

  it('always balances: amount + advance used = settled + new advance', () => {
    for (const [amount, advance] of [
      [1, 0],
      [999.99, 0.01],
      [2500, 750],
      [10, 10_000],
    ]) {
      const plan = planAllocation({
        amount: d(amount),
        advance: d(advance),
        documents: [
          doc('A', '2026-11-01', 333.33),
          doc('B', '2026-11-15', 1234.56, 34.56),
          doc('C', '2026-12-01', 99.99),
        ],
      });
      expect(
        d(amount)
          .plus(plan.advanceUsed)
          .eq(plan.settled.plus(plan.advanceCreated)),
      ).toBe(true);
      expect(plan.advanceCreated.gte(0)).toBe(true);
    }
  });

  describe('chosen documents', () => {
    const documents = [
      doc('A', '2026-12-01', 1000),
      doc('B', '2026-12-02', 1000),
    ];

    it('pays exactly what was asked, the rest becomes an advance', () => {
      const plan = planAllocation({
        amount: d(1500),
        advance: d(0),
        documents,
        requested: [
          { documentType: 'SALE', documentId: 'B', amount: d(1000) },
          { documentType: 'SALE', documentId: 'A', amount: d(200) },
        ],
      });
      expect(amounts(plan)).toEqual([
        ['A', '200.00'],
        ['B', '1000.00'],
      ]);
      expect(plan.advanceCreated.toFixed(2)).toBe('300.00');
    });

    it('refuses more than is due, more than is available, unknown and repeated documents', () => {
      const refuse = (
        requested: { documentId: string; amount: number }[],
        message: RegExp,
        amount = 5000,
      ) => {
        let error: unknown;
        try {
          planAllocation({
            amount: d(amount),
            advance: d(0),
            documents,
            requested: requested.map((r) => ({
              documentType: 'SALE',
              documentId: r.documentId,
              amount: d(r.amount),
            })),
          });
        } catch (err) {
          error = err;
        }
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as Error).message).toMatch(message);
      };
      refuse([{ documentId: 'A', amount: 1000.01 }], /PS-A has 1000.00 due/);
      refuse([{ documentId: 'X', amount: 1 }], /not a due SALE/);
      refuse(
        [
          { documentId: 'A', amount: 1 },
          { documentId: 'A', amount: 1 },
        ],
        /listed twice/,
      );
      refuse([{ documentId: 'A', amount: 0 }], /above 0/);
      refuse(
        [
          { documentId: 'A', amount: 1000 },
          { documentId: 'B', amount: 100 },
        ],
        /more than the 1000.00 paid/,
        1000,
      );
    });
  });
});

describe('splitMoney', () => {
  const texts = (values: Decimal[]) => values.map((v) => v.toFixed(2));

  it('splits money to the paisa, never above a weight', () => {
    expect(texts(splitMoney(d(100), [d(1), d(1), d(1)]))).toEqual([
      '33.33',
      '33.34',
      '33.33',
    ]);
    expect(texts(splitMoney(d('0.02'), [d('0.01'), d('0.01'), d(0)]))).toEqual([
      '0.01',
      '0.01',
      '0.00',
    ]);
    expect(texts(splitMoney(d(5), [d(0), d(0)]))).toEqual(['0.00', '0.00']);
  });
});
