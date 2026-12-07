import { DiscountType, SaleItemKind } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { saleInvoiceRows } from '../../../../src/modules/sales/documents/invoice-rows.js';
import {
  lineAmounts,
  type LineInput,
  saleLines,
  saleTotals,
} from '../../../../src/modules/sales/sale-math.js';

const D = (value: number | string) => new Decimal(value);
const line = (input: Partial<LineInput> = {}) => {
  const full: LineInput = {
    kind: SaleItemKind.STOCK,
    quantity: 1,
    unitPrice: D(1000),
    discountType: null,
    discountValue: D(0),
    carePercent: null,
    ...input,
  };
  return { ...full, ...lineAmounts(full) };
};
const charges = {
  taxPercent: null,
  taxAmount: D(0),
  shippingCost: D(0),
  extraCharge: D(0),
};
const posted = (lines: ReturnType<typeof saleLines>) => {
  const debit = lines.reduce((s, l) => s.plus(l.debit), D(0));
  const credit = lines.reduce((s, l) => s.plus(l.credit), D(0));
  expect(debit.toFixed(2)).toBe(credit.toFixed(2));
  return lines.map((l) => [
    'system' in l.account ? l.account.system : null,
    l.debit.toFixed(2),
    l.credit.toFixed(2),
  ]);
};

describe('lineAmounts', () => {
  it('takes a fixed discount off the whole line', () => {
    const l = line({
      quantity: 3,
      discountType: DiscountType.FIXED,
      discountValue: D(100),
    });
    expect(l.lineTotal.toFixed(2)).toBe('2900.00');
  });

  it('takes a percentage, rounded to the paisa', () => {
    const l = line({
      unitPrice: D('99.99'),
      discountType: DiscountType.PERCENT,
      discountValue: D('12.5'),
    });
    expect(l.discountAmount.toFixed(2)).toBe('12.50');
    expect(l.lineTotal.toFixed(2)).toBe('87.49');
  });

  it('charges care on the discounted price (Laravel: 6% of 2800)', () => {
    const l = line({
      unitPrice: D(3000),
      discountType: DiscountType.FIXED,
      discountValue: D(200),
      carePercent: D(6),
    });
    expect(l.careCharge.toFixed(2)).toBe('168.00');
  });

  it('refuses a discount above the line', () => {
    expect(() =>
      line({ discountType: DiscountType.FIXED, discountValue: D(1001) }),
    ).toThrow('more than its line');
  });
});

describe('saleTotals', () => {
  it('adds charges and takes trade-ins off', () => {
    const totals = saleTotals(
      [
        line({ carePercent: D(5) }),
        line({ kind: SaleItemKind.TRADE_IN, unitPrice: D(400) }),
      ],
      {
        taxPercent: D('7.5'),
        taxAmount: D(999),
        shippingCost: D(60),
        extraCharge: D(15),
      },
    );
    expect(totals.subTotal.toFixed(2)).toBe('1000.00');
    expect(totals.taxAmount.toFixed(2)).toBe('75.00');
    expect(totals.gross.toFixed(2)).toBe('1200.00');
    expect(totals.grandTotal.toFixed(2)).toBe('800.00');
  });

  it('refuses totals the columns cannot hold', () => {
    expect(() =>
      saleTotals([line({ quantity: 100_000, unitPrice: D(1e6) })], charges),
    ).toThrow('too large');
  });
});

describe('saleLines', () => {
  it('bills the customer and takes the cost out of inventory', () => {
    expect(
      posted(saleLines('c', saleTotals([line()], charges), D(700))),
    ).toEqual([
      ['RECEIVABLES', '1000.00', '0.00'],
      ['SALES', '0.00', '1000.00'],
      ['COST_OF_GOODS_SOLD', '700.00', '0.00'],
      ['INVENTORY', '0.00', '700.00'],
    ]);
  });

  it('owes the customer when the trade-in is worth more', () => {
    const totals = saleTotals(
      [line(), line({ kind: SaleItemKind.TRADE_IN, unitPrice: D(1500) })],
      charges,
    );
    expect(posted(saleLines('c', totals, D(0)))).toEqual([
      ['INVENTORY', '1500.00', '0.00'],
      ['SALES', '0.00', '1000.00'],
      ['PAYABLES', '0.00', '500.00'],
    ]);
  });

  it('posts nothing for a free sale without cost', () => {
    const totals = saleTotals([line({ unitPrice: D(0) })], charges);
    expect(saleLines('c', totals, D(0))).toEqual([]);
  });
});

describe('saleInvoiceRows', () => {
  it('groups units on the same terms, and keeps gifts apart', () => {
    const item = (serial: string, kind: SaleItemKind = SaleItemKind.STOCK) => ({
      kind,
      variantId: 'v',
      serial,
      quantity: 1,
      unitPrice: '0',
      discountAmount: '0',
      lineTotal: '0',
      carePlanName: null,
      careCharge: '0',
      warrantyUntil: null,
      variant: { sku: 'X', name: null, product: { name: 'Phone' } },
    });
    const rows = saleInvoiceRows([
      item('A'),
      item('B'),
      item('C', SaleItemKind.GIFT),
    ]);
    expect(rows.map((r) => [r.quantity, r.serials, r.isGift])).toEqual([
      [2, ['A', 'B'], false],
      [1, ['C'], true],
    ]);
  });
});
