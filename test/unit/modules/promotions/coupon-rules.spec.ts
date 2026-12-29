import { DiscountType, SalesChannel } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import {
  assertUsable,
  type CouponLine,
  couponShares,
  couponState,
  type CouponTargetIds,
  type CouponTerms,
} from '../../../../src/modules/promotions/coupon-rules.js';

const d = (value: string | number) => new Decimal(value);
const target = (ids: Partial<CouponTargetIds>): CouponTargetIds => ({
  productId: null,
  categoryId: null,
  brandId: null,
  preOwnedId: null,
  allPreOwned: false,
  ...ids,
});
const line = (amount: number, more: Partial<CouponLine> = {}): CouponLine => ({
  productId: 'p1',
  brandId: 'b1',
  categoryIds: ['phones', 'electronics'],
  preOwnedId: null,
  amount: d(amount),
  ...more,
});
const other = { productId: 'p2', brandId: null, categoryIds: ['covers'] };

describe('couponShares', () => {
  const shares = (terms: Partial<CouponTerms>, lines: CouponLine[]) =>
    couponShares(
      {
        code: 'X',
        discountType: DiscountType.PERCENT,
        discountValue: d(10),
        minPurchase: null,
        targets: [],
        ...terms,
      },
      lines,
    ).map((share) => share.toFixed(2));

  it('spreads a percentage over everything', () => {
    expect(shares({}, [line(1000), line(55, other)])).toEqual([
      '100.00',
      '5.50',
    ]);
  });

  it.each([
    ['product', { productId: 'p1' }],
    ['brand', { brandId: 'b1' }],
    ['category', { categoryId: 'phones' }],
    ['category above', { categoryId: 'electronics' }],
  ])('only touches lines of its %s', (_name, ids) => {
    expect(
      shares({ targets: [target(ids)] }, [line(1000), line(50, other)]),
    ).toEqual(['100.00', '0.00']);
  });

  it('never takes off more than the lines it is for', () => {
    const fixed = { discountType: DiscountType.FIXED, discountValue: d(80) };
    expect(
      shares({ ...fixed, targets: [target({ productId: 'p2' })] }, [
        line(1000),
        line(50, other),
      ]),
    ).toEqual(['0.00', '50.00']);
  });

  it('is for a used device only by name, or when for everything', () => {
    const used = line(500, { preOwnedId: 'u1' });
    expect(shares({}, [used])).toEqual(['50.00']);
    expect(shares({ targets: [target({ preOwnedId: 'u1' })] }, [used])).toEqual(
      ['50.00'],
    );
    expect(() =>
      shares({ targets: [target({ productId: 'p1' })] }, [used]),
    ).toThrow('not for these products');
  });

  it('compares the minimum with the whole basket', () => {
    const terms = {
      minPurchase: d(1050),
      targets: [target({ productId: 'p1' })],
    };
    expect(shares(terms, [line(1000), line(50, other)])).toEqual([
      '100.00',
      '0.00',
    ]);
    expect(() => shares(terms, [line(1000)])).toThrow('1050.00 or more');
  });
});

describe('when and where a coupon works', () => {
  const day = (text: string) => new Date(`${text}T00:00:00Z`);
  const coupon = {
    code: 'X',
    isActive: true,
    startDate: day('2026-12-05'),
    endDate: day('2026-12-10'),
    channels: [SalesChannel.ONLINE] as SalesChannel[],
  };

  it.each([
    ['2026-12-04', 'SCHEDULED'],
    ['2026-12-05', 'ACTIVE'],
    ['2026-12-10', 'ACTIVE'],
    ['2026-12-11', 'EXPIRED'],
  ])('on %s it is %s', (today, state) => {
    expect(couponState(coupon, day(today))).toBe(state);
    expect(couponState({ ...coupon, isActive: false }, day(today))).toBe(
      'INACTIVE',
    );
  });

  it('says why it does not work', () => {
    const use = (today: string, channel: SalesChannel = 'ONLINE') =>
      assertUsable(coupon, day(today), channel);
    expect(() => use('2026-12-11')).toThrow('ended on 2026-12-10');
    expect(() => use('2026-12-01')).toThrow('starts on 2026-12-05');
    expect(() => use('2026-12-06', 'POS')).toThrow('not for sales at the');
    expect(() => use('2026-12-06')).not.toThrow();
  });
});
