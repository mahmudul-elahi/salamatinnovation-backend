import { DiscountType } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { devicePrice } from '../../../../src/modules/pre-owned/pre-owned.rules.js';

describe('devicePrice', () => {
  it.each([
    [null, 0, '0.00'],
    [DiscountType.FIXED, 500, '500.00'],
    [DiscountType.PERCENT, 12.5, '1250.00'],
    [DiscountType.FIXED, 20000, '10000.00'],
  ])('%s %d', (discountType, discountValue, off) => {
    const { unitPrice, unitDiscount } = devicePrice({
      price: 10000,
      discountType,
      discountValue,
    });
    expect(unitPrice.toFixed(2)).toBe('10000.00');
    expect(unitDiscount.toFixed(2)).toBe(off);
  });
});
