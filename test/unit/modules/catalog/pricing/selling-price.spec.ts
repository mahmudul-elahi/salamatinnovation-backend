import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  type OfferDiscount,
  type PriceInput,
  priceFor,
  sellingPrice,
} from '../../../../../src/modules/catalog/pricing/selling-price.js';

const d = (value: string) => new Prisma.Decimal(value);

const offer = (type: OfferDiscount['type'], amount: string): OfferDiscount => ({
  offerId: 'offer-1',
  title: 'Winter sale',
  type,
  amount,
});

// Ported from Laravel
// tests/Feature/Services/Pos/Product/VariantSellingPriceServiceTest.php:
// a variant with an MRP of 3999.
describe('sellingPrice (Laravel VariantSellingPriceService)', () => {
  const base: PriceInput = { maxRetailPrice: d('3999') };

  it("applies the variant's fixed discount", () => {
    expect(sellingPrice({ ...base, discountFixed: d('700') }).toFixed(2)).toBe(
      '3299.00',
    );
  });

  it('lets a percent discount win over a fixed one', () => {
    expect(
      sellingPrice({
        ...base,
        discountPercent: d('10'),
        discountFixed: d('700'),
      }).toFixed(2),
    ).toBe('3599.10');
  });

  it("lets an active offer win over the variant's own discount", () => {
    expect(
      sellingPrice(
        { ...base, discountFixed: d('700') },
        offer('PERCENT', '20'),
      ).toFixed(2),
    ).toBe('3199.20');
  });

  it('ignores an expired offer (the offer source leaves it out)', () => {
    expect(
      sellingPrice({ ...base, discountFixed: d('700') }, null).toFixed(2),
    ).toBe('3299.00');
  });

  it('returns the regular price when there is no discount', () => {
    expect(sellingPrice(base).toFixed(2)).toBe('3999.00');
  });

  it('applies a fixed offer, and an offer of 0 is no offer', () => {
    expect(sellingPrice(base, offer('FIXED', '1000')).toFixed(2)).toBe(
      '2999.00',
    );
    expect(
      sellingPrice(
        { ...base, discountFixed: d('700') },
        offer('FIXED', '0'),
      ).toFixed(2),
    ).toBe('3299.00');
  });

  it('sells for the price an offer names, never above the MRP', () => {
    const own = { ...base, discountFixed: d('700') };
    expect(sellingPrice(own, offer('PRICE', '2500')).toFixed(2)).toBe(
      '2500.00',
    );
    expect(sellingPrice(own, offer('PRICE', '4500')).toFixed(2)).toBe(
      '3999.00',
    );
  });

  it('uses the fixed discount when the percent is 0', () => {
    expect(
      sellingPrice({
        ...base,
        discountPercent: d('0'),
        discountFixed: d('500'),
      }).toFixed(2),
    ).toBe('3499.00');
  });

  it('never goes below 0 and rounds half up to 2 decimals', () => {
    expect(sellingPrice({ ...base, discountFixed: d('5000') }).toFixed(2)).toBe(
      '0.00',
    );
    // 0.125 off 1.00 leaves 0.875, which rounds up.
    expect(
      sellingPrice({
        maxRetailPrice: d('1'),
        discountPercent: d('12.5'),
      }).toFixed(2),
    ).toBe('0.88');
  });

  it('accepts plain strings and numbers as well as Prisma decimals', () => {
    expect(
      sellingPrice({ maxRetailPrice: '24999', discountFixed: 1000 }).toFixed(2),
    ).toBe('23999.00');
  });
});

describe('priceFor', () => {
  const price: PriceInput = {
    maxRetailPrice: d('124999'),
    retailPrice: d('119999'),
    dealerPrice: d('112000'),
    b2bPrice: d('114500'),
    discountFixed: d('5000'),
  };

  it.each([
    ['RETAIL', '119999.00'],
    ['DEALER', '112000.00'],
    ['B2B', '114500.00'],
  ] as const)('%s pays %s', (customerType, expected) => {
    expect(priceFor(price, customerType).toFixed(2)).toBe(expected);
  });

  it('falls back to the selling price when the variant has no own price', () => {
    const noOwn = { maxRetailPrice: d('3999'), discountFixed: d('700') };
    expect(priceFor(noOwn, 'DEALER').toFixed(2)).toBe('3299.00');
    expect(priceFor(noOwn, 'B2B').toFixed(2)).toBe('3299.00');
  });

  it('gives retail customers the running offer', () => {
    expect(priceFor(price, 'RETAIL', offer('PERCENT', '10')).toFixed(2)).toBe(
      '112499.10',
    );
  });
});
