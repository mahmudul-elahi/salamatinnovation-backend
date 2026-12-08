import { Decimal } from 'decimal.js';
import {
  netLines,
  orderLine,
  orderTotals,
  splitMoney,
} from '../../../../src/modules/orders/order-math.js';
import { split } from '../../../../src/modules/orders/services/order-approval.service.js';

const d = (value: string | number) => new Decimal(value);
const texts = (values: Decimal[]) => values.map((v) => v.toFixed(2));

describe('order math', () => {
  it('charges a care plan on the discounted line', () => {
    const line = orderLine({
      quantity: 2,
      unitPrice: d(1500),
      unitDiscount: d(100),
      carePercent: d(6),
    });
    expect(line.lineTotal.toFixed(2)).toBe('2800.00');
    expect(line.careCharge.toFixed(2)).toBe('168.00');
  });

  it('refuses a discount above the price', () => {
    expect(() =>
      orderLine({
        quantity: 1,
        unitPrice: d(10),
        unitDiscount: d(11),
        carePercent: d(0),
      }),
    ).toThrow('greater than the unit price');
  });

  it('adds up, and caps the coupon at the lines', () => {
    const lines = [{ lineTotal: d(100), careCharge: d(6) }];
    const totals = (couponDiscount: number) =>
      orderTotals(lines, {
        couponDiscount: d(couponDiscount),
        shippingCharge: d(70),
      });
    expect(totals(10).grandTotal.toFixed(2)).toBe('166.00');
    expect(totals(500).couponDiscount.toFixed(2)).toBe('106.00');
    expect(totals(500).grandTotal.toFixed(2)).toBe('70.00');
  });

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

  it('takes the coupon off the goods first, then the care plans', () => {
    const lines = [
      { lineTotal: d(60), careCharge: d(6) },
      { lineTotal: d(40), careCharge: d(0) },
    ];
    const net = (coupon: number) =>
      netLines(lines, d(coupon)).map((l) => texts([l.goods, l.care]));
    expect(net(10)).toEqual([
      ['54.00', '6.00'],
      ['36.00', '0.00'],
    ]);
    expect(net(103)).toEqual([
      ['0.00', '3.00'],
      ['0.00', '0.00'],
    ]);
  });
});

describe('splitting an approved order into sales', () => {
  const item = {
    id: 'i1',
    variantId: 'v1',
    variant: { sku: 'SKU' },
    quantity: 3,
    unitPrice: d(100),
    lineTotal: d(300),
    careCharge: d(10),
    carePlanId: 'c',
    carePlanName: 'Care',
    giftVariantId: null as string | null,
  };
  const row = (more: object = {}, couponDiscount = d(100)) =>
    ({
      items: [{ ...item, ...more }],
      couponDiscount,
    }) as unknown as Parameters<typeof split>[0];

  it('gives each branch its lines, adding up exactly', () => {
    const parts = split(row(), {
      items: [
        {
          itemId: 'i1',
          units: [
            { branchId: 'a', quantity: 1 },
            { branchId: 'b', quantity: 2 },
          ],
        },
      ],
    });
    const [a, b] = [parts.get('a')!, parts.get('b')!];
    expect(a.total.plus(b.total).toFixed(2)).toBe('210.00');
    expect(a.items[0]).toMatchObject({
      unitPrice: '100.00',
      discountValue: '33.33',
      agreedCare: { id: 'c', name: 'Care', charge: '3.33' },
    });
    expect(b.items[0]).toMatchObject({ discountValue: '66.67', quantity: 2 });
  });

  it('refuses missing lines, wrong counts and gifts it does not have', () => {
    const units = [{ branchId: 'a', quantity: 3 }];
    expect(() => split(row(), { items: [] })).toThrow('every line');
    expect(() =>
      split(row(), { items: [{ itemId: 'i1', units: [{ branchId: 'a' }] }] }),
    ).toThrow('the order has 3, you gave 1');
    expect(() =>
      split(row(), {
        items: [{ itemId: 'i1', units, gifts: [{ branchId: 'a' }] }],
      }),
    ).toThrow('no gift');
    expect(() =>
      split(row({ giftVariantId: 'g' }), {
        items: [
          { itemId: 'i1', units, gifts: [{ branchId: 'a', quantity: 4 }] },
        ],
      }),
    ).toThrow('at most 3 gifts');
  });
});
