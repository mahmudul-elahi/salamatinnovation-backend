import { Decimal } from 'decimal.js';

type Amount = Decimal.Value | { toString(): string } | null | undefined;

/** A variant's stored prices (VariantPrice), as Prisma or a test gives them. */
export interface PriceInput {
  maxRetailPrice: Amount;
  retailPrice?: Amount;
  dealerPrice?: Amount;
  b2bPrice?: Amount;
  discountPercent?: Amount;
  discountFixed?: Amount;
}

/** What a running offer does to one variant; PRICE: it sells for `amount`. */
export interface OfferDiscount {
  offerId: string;
  title: string;
  type: 'PERCENT' | 'FIXED' | 'PRICE';
  amount: Amount;
}

/** Who is buying: dealers and B2B buyers pay their own price where set. */
export const CUSTOMER_TYPES = ['RETAIL', 'DEALER', 'B2B'] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

const dec = (value: Amount): Decimal =>
  value === null || value === undefined
    ? new Decimal(0)
    : new Decimal(value.toString());

/**
 * Laravel VariantSellingPriceService, which the storefront shares: the base
 * is the MRP; a running offer's discount wins over the variant's own; of the
 * variant's own, a percentage (when above 0) wins over a fixed amount. Never
 * below 0, rounded to 2 decimals (half up, as PHP round()).
 */
export function sellingPrice(
  price: PriceInput,
  offer?: OfferDiscount | null,
): Decimal {
  const regular = dec(price.maxRetailPrice);
  let discount: Decimal;
  if (offer && dec(offer.amount).gt(0)) {
    discount =
      offer.type === 'PERCENT'
        ? regular.times(dec(offer.amount)).dividedBy(100)
        : offer.type === 'FIXED'
          ? dec(offer.amount)
          : // An MRP lowered since is the most it costs.
            Decimal.max(regular.minus(dec(offer.amount)), 0);
  } else if (dec(price.discountPercent).gt(0)) {
    discount = regular.times(dec(price.discountPercent)).dividedBy(100);
  } else {
    discount = dec(price.discountFixed);
  }
  const result = regular
    .minus(discount)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  return Decimal.max(0, result);
}

/**
 * What this customer pays: a dealer pays the dealer price and a B2B buyer
 * the B2B price when the variant has one; everyone else, and they when it
 * has none, pays the selling price.
 */
export function priceFor(
  price: PriceInput,
  customerType: CustomerType,
  offer?: OfferDiscount | null,
): Decimal {
  const own =
    customerType === 'DEALER'
      ? price.dealerPrice
      : customerType === 'B2B'
        ? price.b2bPrice
        : null;
  if (own !== null && own !== undefined) {
    return dec(own).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }
  return sellingPrice(price, offer);
}
