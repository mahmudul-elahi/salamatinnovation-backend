import { BadRequestException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { moneyText } from '../../../common/validation/money.js';
import { variantName, variantSignature } from '../catalog-text.js';
import type {
  VariantInputDto,
  VariantPriceFieldsDto,
} from '../dto/product.dto.js';

/** An attribute value as the variant rules need it. */
export interface ValueInfo {
  id: string;
  attributeId: string;
  attributeName: string;
  value: string;
}

/** A requested variant with what is worked out from its values. */
export interface PlannedVariant {
  input: VariantInputDto;
  signature: string;
  name: string;
  sortOrder: number;
}

export interface VariantPlan {
  /** The product's attributes in display order. */
  attributeIds: string[];
  variants: PlannedVariant[];
}

/**
 * Checks the requested variants against each other and works out their
 * identity: every variant has one value of each of the same attributes,
 * no combination, SKU or barcode twice.
 */
export function planVariants(
  inputs: readonly VariantInputDto[],
  values: ReadonlyMap<string, ValueInfo>,
  attributeOrder?: readonly string[],
  currentOrder: readonly string[] = [],
): VariantPlan {
  const first = inputs[0];
  const firstAttributes = (first?.attributeValueIds ?? []).map(
    (id) => valueOf(values, id).attributeId,
  );
  // Given order, else the product's current one when the attributes are
  // the same, else the first variant's.
  const attributeIds =
    attributeOrder && attributeOrder.length > 0
      ? [...attributeOrder]
      : sameSet(currentOrder, firstAttributes)
        ? [...currentOrder]
        : firstAttributes;
  const expected = [...attributeIds].sort().join('|');
  const signatures = new Map<string, number>();
  const skus = new Map<string, number>();
  const barcodes = new Map<string, number>();

  const variants = inputs.map((input, index) => {
    const row = index + 1;
    const info = input.attributeValueIds.map((id) => valueOf(values, id));
    const attrs = info.map((v) => v.attributeId);
    if (new Set(attrs).size !== attrs.length) {
      throw new BadRequestException(
        `Variant ${row}: one value per attribute (${info.map((v) => v.value).join(', ')}).`,
      );
    }
    if ([...attrs].sort().join('|') !== expected) {
      throw new BadRequestException(
        attributeIds.length === 0
          ? `Variant ${row}: this product has no options, so its variant has no values.`
          : `Variant ${row}: every variant needs one value of each attribute of the product.`,
      );
    }
    const signature = variantSignature(input.attributeValueIds);
    const name = variantName(info, attributeIds);
    repeated(signatures, signature, row, `the values ${name || '(none)'}`);
    repeated(skus, input.sku.toLowerCase(), row, `SKU ${input.sku}`);
    if (input.barcode) {
      repeated(barcodes, input.barcode, row, `barcode ${input.barcode}`);
    }
    return { input, signature, name, sortOrder: row };
  });
  return { attributeIds, variants };
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return (
    a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|')
  );
}

function valueOf(values: ReadonlyMap<string, ValueInfo>, id: string) {
  const value = values.get(id);
  if (!value) throw new BadRequestException(`Attribute value ${id} not found.`);
  return value;
}

function repeated(
  seen: Map<string, number>,
  key: string,
  row: number,
  what: string,
): void {
  const other = seen.get(key);
  if (other !== undefined) {
    throw new BadRequestException(
      `Variants ${other} and ${row} have the same ${what}.`,
    );
  }
  seen.set(key, row);
}

/** A variant's stored prices as comparable text (2 decimals) or null. */
export interface PriceValues {
  maxRetailPrice: string;
  retailPrice: string | null;
  dealerPrice: string | null;
  b2bPrice: string | null;
  discountPercent: string | null;
  discountFixed: string | null;
}

export const PRICE_FIELDS = [
  'maxRetailPrice',
  'retailPrice',
  'dealerPrice',
  'b2bPrice',
  'discountPercent',
  'discountFixed',
] as const satisfies readonly (keyof PriceValues)[];

/** Stored prices (Prisma decimals) as text. */
export function priceValues(
  price: Record<(typeof PRICE_FIELDS)[number], { toString(): string } | null>,
): PriceValues {
  return {
    maxRetailPrice: moneyText(price.maxRetailPrice)!,
    retailPrice: moneyText(price.retailPrice),
    dealerPrice: moneyText(price.dealerPrice),
    b2bPrice: moneyText(price.b2bPrice),
    discountPercent: moneyText(price.discountPercent),
    discountFixed: moneyText(price.discountFixed),
  };
}

/**
 * The prices after applying the sent fields to the current ones (none for a
 * new variant). Left-out fields keep their value; null clears one.
 */
export function mergePrices(
  current: PriceValues | null,
  sent: VariantPriceFieldsDto & { salePrice?: string },
  label: string,
): PriceValues {
  const pick = (field: (typeof PRICE_FIELDS)[number]) => {
    const value = sent[field];
    if (value === undefined) return current?.[field] ?? null;
    return moneyText(value);
  };
  const mrp = pick('maxRetailPrice');
  if (!mrp) {
    throw new BadRequestException(
      `${label}: maxRetailPrice (MRP) is required.`,
    );
  }
  const next: PriceValues = {
    maxRetailPrice: mrp,
    retailPrice: pick('retailPrice'),
    dealerPrice: pick('dealerPrice'),
    b2bPrice: pick('b2bPrice'),
    discountPercent: pick('discountPercent'),
    discountFixed: pick('discountFixed'),
  };
  if (sent.salePrice !== undefined) {
    if (sent.discountPercent != null || sent.discountFixed != null) {
      throw new BadRequestException(
        `${label}: send salePrice or a discount, not both.`,
      );
    }
    next.discountPercent = null;
    next.discountFixed = new Decimal(mrp).minus(sent.salePrice).toFixed(2);
    if (new Decimal(next.discountFixed).isNegative()) {
      throw new BadRequestException(
        `${label}: the sale price is above the MRP (${mrp}).`,
      );
    }
  }
  checkPrices(next, label);
  return next;
}

/** No price above the MRP, no discount larger than it. */
export function checkPrices(price: PriceValues, label: string): void {
  const mrp = new Decimal(price.maxRetailPrice);
  for (const field of ['retailPrice', 'dealerPrice', 'b2bPrice'] as const) {
    const value = price[field];
    if (value !== null && new Decimal(value).gt(mrp)) {
      throw new BadRequestException(
        `${label}: ${field} (${value}) is above the MRP (${price.maxRetailPrice}).`,
      );
    }
  }
  if (
    price.discountFixed !== null &&
    new Decimal(price.discountFixed).gt(mrp)
  ) {
    throw new BadRequestException(
      `${label}: discountFixed (${price.discountFixed}) is above the MRP (${price.maxRetailPrice}).`,
    );
  }
}

export function samePrices(a: PriceValues | null, b: PriceValues): boolean {
  return a !== null && PRICE_FIELDS.every((field) => a[field] === b[field]);
}
