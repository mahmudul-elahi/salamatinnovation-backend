import { Decimal } from 'decimal.js';

export interface SoldLine {
  quantity: number;
  /** Returned on other returns. */
  returned: number;
}

/**
 * The share of a sold line's amount that `quantity` units carry. Rounded on
 * the running total, so returning all of it, in any steps, adds up exactly.
 */
export function shareOf(
  amount: Decimal,
  line: SoldLine,
  quantity: number,
  places = 2,
): Decimal {
  const upTo = (units: number) =>
    amount
      .times(units)
      .div(line.quantity)
      .toDecimalPlaces(places, Decimal.ROUND_HALF_UP);
  return upTo(line.returned + quantity).minus(upTo(line.returned));
}

/** The most that may be given back: all that was paid, care plan included. */
export function mostRefundable(
  paid: Decimal,
  line: SoldLine,
  quantity: number,
): Decimal {
  // A price per unit may round up by a paisa each.
  return shareOf(paid, line, quantity).plus(
    line.quantity === 1 ? 0 : new Decimal(quantity).div(100),
  );
}
