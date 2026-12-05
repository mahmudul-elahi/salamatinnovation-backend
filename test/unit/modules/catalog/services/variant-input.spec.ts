import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { VariantInputDto } from '../../../../../src/modules/catalog/dto/product.dto.js';
import {
  checkPrices,
  mergePrices,
  planVariants,
  type PriceValues,
  samePrices,
  type ValueInfo,
} from '../../../../../src/modules/catalog/services/variant-input.js';

const values = new Map<string, ValueInfo>(
  [
    ['ram8', 'ram', 'RAM', '8GB'],
    ['ram12', 'ram', 'RAM', '12GB'],
    ['s256', 'storage', 'Storage', '256GB'],
    ['s512', 'storage', 'Storage', '512GB'],
    ['black', 'color', 'Color', 'Black'],
  ].map(([id, attributeId, attributeName, value]) => [
    id!,
    {
      id: id!,
      attributeId: attributeId!,
      attributeName: attributeName!,
      value: value!,
    },
  ]),
);

const variant = (
  sku: string,
  attributeValueIds: string[],
  extra: Partial<VariantInputDto> = {},
): VariantInputDto => ({
  sku,
  attributeValueIds,
  maxRetailPrice: '1000',
  ...extra,
});

describe('planVariants', () => {
  it('names variants in the product attribute order and signs them by their values', () => {
    const plan = planVariants(
      [
        variant('A', ['black', 's256', 'ram8']),
        variant('B', ['ram12', 'black', 's512']),
      ],
      values,
      ['ram', 'storage', 'color'],
    );
    expect(plan.attributeIds).toEqual(['ram', 'storage', 'color']);
    expect(plan.variants.map((v) => v.name)).toEqual([
      '8GB / 256GB / Black',
      '12GB / 512GB / Black',
    ]);
    expect(plan.variants[0]!.signature).toBe('black|ram8|s256');
    expect(plan.variants.map((v) => v.sortOrder)).toEqual([1, 2]);
  });

  it('takes the attribute order from the first variant by default', () => {
    const plan = planVariants([variant('A', ['s256', 'ram8'])], values);
    expect(plan.attributeIds).toEqual(['storage', 'ram']);
    expect(plan.variants[0]!.name).toBe('256GB / 8GB');
  });

  it('accepts one variant without values for a product without options', () => {
    const plan = planVariants([variant('A', [])], values);
    expect(plan.attributeIds).toEqual([]);
    expect(plan.variants[0]).toMatchObject({ name: '', signature: '' });
  });

  it.each([
    [
      'two values of one attribute',
      [variant('A', ['ram8', 'ram12'])],
      /one value per attribute/,
    ],
    [
      'variants that differ in attributes',
      [variant('A', ['ram8', 's256']), variant('B', ['ram8'])],
      /one value of each attribute/,
    ],
    [
      'the same combination twice',
      [variant('A', ['ram8']), variant('B', ['ram8'])],
      /Variants 1 and 2 have the same the values 8GB/,
    ],
    [
      'the same SKU twice, case aside',
      [variant('sku-1', ['ram8']), variant('SKU-1', ['ram12'])],
      /same SKU/,
    ],
    [
      'the same barcode twice',
      [
        variant('A', ['ram8'], { barcode: '123' }),
        variant('B', ['ram12'], { barcode: '123' }),
      ],
      /same barcode/,
    ],
    ['an unknown value', [variant('A', ['nope'])], /nope not found/],
    [
      'two variants without values',
      [variant('A', []), variant('B', [])],
      /same the values \(none\)/,
    ],
  ])('refuses %s', (_case, inputs, message) => {
    expect(() => planVariants(inputs, values)).toThrow(message);
  });

  it('refuses an attribute order that does not match the variants', () => {
    expect(() =>
      planVariants([variant('A', ['ram8'])], values, ['ram', 'storage']),
    ).toThrow(BadRequestException);
  });
});

describe('mergePrices', () => {
  const current: PriceValues = {
    maxRetailPrice: '3999.00',
    retailPrice: '3799.00',
    dealerPrice: '3500.00',
    b2bPrice: null,
    discountPercent: null,
    discountFixed: '700.00',
  };

  it('keeps left-out fields, clears nulls and normalises amounts', () => {
    expect(
      mergePrices(current, { dealerPrice: null, b2bPrice: '3600' }, 'V'),
    ).toEqual({ ...current, dealerPrice: null, b2bPrice: '3600.00' });
  });

  it('needs an MRP for a new variant', () => {
    expect(() => mergePrices(null, {}, 'Variant 2')).toThrow(
      'Variant 2: maxRetailPrice (MRP) is required.',
    );
  });

  it('turns a sale price into a fixed discount off the MRP (Laravel variant-update)', () => {
    expect(mergePrices(current, { salePrice: '3299' }, 'V')).toMatchObject({
      discountPercent: null,
      discountFixed: '700.00',
    });
    expect(
      mergePrices(
        { ...current, discountPercent: '10.00' },
        { maxRetailPrice: '4500', salePrice: '4000' },
        'V',
      ),
    ).toMatchObject({
      maxRetailPrice: '4500.00',
      discountPercent: null,
      discountFixed: '500.00',
    });
  });

  it('refuses a sale price with a discount, or above the MRP', () => {
    expect(() =>
      mergePrices(current, { salePrice: '3000', discountFixed: '1' }, 'V'),
    ).toThrow(/not both/);
    expect(() => mergePrices(current, { salePrice: '4000' }, 'V')).toThrow(
      /above the MRP/,
    );
  });

  it('refuses prices and discounts above the MRP', () => {
    for (const field of ['retailPrice', 'dealerPrice', 'b2bPrice'] as const) {
      expect(() =>
        checkPrices({ ...current, [field]: '4000.00' }, 'V'),
      ).toThrow(`V: ${field} (4000.00) is above the MRP (3999.00).`);
    }
    expect(() =>
      checkPrices({ ...current, discountFixed: '4000.00' }, 'V'),
    ).toThrow(/discountFixed/);
    expect(() =>
      checkPrices({ ...current, retailPrice: '3999.00' }, 'V'),
    ).not.toThrow();
  });

  it('compares prices field by field', () => {
    expect(samePrices(current, { ...current })).toBe(true);
    expect(samePrices(current, { ...current, b2bPrice: '1.00' })).toBe(false);
    expect(samePrices(null, current)).toBe(false);
  });
});

describe('planVariants attribute order on edit', () => {
  it("keeps the product's current order when the attributes are the same", () => {
    const plan = planVariants(
      [variant('A', ['black', 's256'])],
      values,
      undefined,
      ['storage', 'color'],
    );
    expect(plan.attributeIds).toEqual(['storage', 'color']);
    expect(plan.variants[0]!.name).toBe('256GB / Black');
  });

  it("takes the first variant's order when the attributes changed", () => {
    const plan = planVariants(
      [variant('A', ['black', 'ram8'])],
      values,
      undefined,
      ['storage', 'color'],
    );
    expect(plan.attributeIds).toEqual(['color', 'ram']);
  });
});
