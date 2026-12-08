import { Decimal } from 'decimal.js';

/**
 * What an asset is still worth: straight-line, by the yearly rate, else over
 * the lifespan. Counted in whole months since it was bought.
 */
export function assetValue(
  asset: { purchaseCost: Decimal.Value; purchaseDate: Date | null },
  category: { depreciationRate: Decimal.Value; lifespanMonths: number | null },
  today: Date,
): Decimal {
  const cost = new Decimal(asset.purchaseCost);
  const bought = asset.purchaseDate;
  if (!bought || bought >= today) return cost;
  const months =
    (today.getUTCFullYear() - bought.getUTCFullYear()) * 12 +
    today.getUTCMonth() -
    bought.getUTCMonth() -
    (today.getUTCDate() < bought.getUTCDate() ? 1 : 0);
  const rate = new Decimal(category.depreciationRate);
  const lost = rate.gt(0)
    ? rate.div(100).times(months).div(12)
    : category.lifespanMonths
      ? new Decimal(months).div(category.lifespanMonths)
      : new Decimal(0);
  return cost.times(Decimal.max(0, new Decimal(1).minus(lost)));
}
