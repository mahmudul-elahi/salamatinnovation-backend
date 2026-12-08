export interface Tier {
  id: string;
  name: string;
  minPoints: number;
}

/** The highest tier reached (Laravel PointService), or none. */
export function tierFor<T extends Tier>(
  tiers: readonly T[],
  points: number,
): T | null {
  return tiers
    .filter((tier) => tier.minPoints <= points)
    .reduce<T | null>(
      (best, tier) => (best && best.minPoints >= tier.minPoints ? best : tier),
      null,
    );
}

/** The next one to reach, or none. */
export function nextTier<T extends Tier>(
  tiers: readonly T[],
  points: number,
): T | null {
  return tiers
    .filter((tier) => tier.minPoints > points)
    .reduce<T | null>(
      (best, tier) => (best && best.minPoints <= tier.minPoints ? best : tier),
      null,
    );
}

/**
 * The points of an order for what the customer kept. `key` pairs order
 * lines with sold units: the variant, or the unit of a used device.
 */
export function earnedPoints(
  lines: readonly { key: string; quantity: number; points: number }[],
  kept: ReadonlyMap<string, number>,
): number {
  const left = new Map(kept);
  let total = 0;
  for (const { key, quantity, points } of lines) {
    const units = Math.min(left.get(key) ?? 0, quantity);
    left.set(key, (left.get(key) ?? 0) - units);
    total += Math.floor((points * units) / quantity);
  }
  return total;
}
