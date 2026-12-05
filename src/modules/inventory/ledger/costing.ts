import { Decimal } from 'decimal.js';

/** A branch's stock of one variant, as the ledger keeps it. */
export interface LevelState {
  quantity: number;
  /** What the units in stock cost together. */
  value: Decimal;
  /** value / quantity; the last one known while the quantity is 0 or less. */
  avgCost: Decimal;
}

/** Costs are kept to 4 decimals, like the columns. */
export const roundCost = (value: Decimal): Decimal =>
  value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

const ZERO = new Decimal(0);

function assertUnits(quantity: number): void {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new Error('A stock change is a whole number of units above 0.');
  }
}

/**
 * Units coming in, costing `totalCost` together (weighted average costing).
 * When the stock was 0 or below (sold ahead of receiving), the old value is
 * dropped: what is left in stock is valued at the new units' cost.
 */
export function receiveInto(
  level: LevelState,
  quantity: number,
  totalCost: Decimal,
): LevelState {
  assertUnits(quantity);
  if (totalCost.isNegative()) throw new Error('A cost is never below 0.');
  const next = level.quantity + quantity;
  const unitCost = totalCost.div(quantity);
  if (level.quantity <= 0) {
    if (next <= 0) {
      return { quantity: next, value: ZERO, avgCost: roundCost(unitCost) };
    }
    const value = roundCost(unitCost.times(next));
    return { quantity: next, value, avgCost: roundCost(value.div(next)) };
  }
  const value = roundCost(level.value.plus(totalCost));
  return { quantity: next, value, avgCost: roundCost(value.div(next)) };
}

export interface Issue {
  level: LevelState;
  /** What the units taken out cost (for profit). */
  cost: Decimal;
}

/**
 * Units going out. `knownCost` is what they cost together when known (a
 * serial unit's purchase price); otherwise they leave at the average. The
 * last units out take the whole remaining value, so rounding never leaves
 * a value behind an empty stock.
 */
export function issueFrom(
  level: LevelState,
  quantity: number,
  knownCost?: Decimal | null,
): Issue {
  assertUnits(quantity);
  const next = level.quantity - quantity;
  if (next <= 0) {
    // Everything in stock goes, plus any units beyond it at the average.
    const beyond = quantity - Math.max(level.quantity, 0);
    const cost = knownCost ?? level.value.plus(level.avgCost.times(beyond));
    return {
      level: { quantity: next, value: ZERO, avgCost: level.avgCost },
      cost: roundCost(cost),
    };
  }
  const cost = roundCost(
    knownCost ?? level.value.times(quantity).div(level.quantity),
  );
  const value = Decimal.max(roundCost(level.value.minus(cost)), ZERO);
  return {
    level: { quantity: next, value, avgCost: roundCost(value.div(next)) },
    cost,
  };
}
