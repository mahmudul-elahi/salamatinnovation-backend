import { Decimal } from 'decimal.js';

/** Whole taka, as Laravel: the charge is for the whole period. */
export function emiPlan(
  amount: Decimal,
  months: number,
  chargeRate: Decimal,
): { total: string; monthly: string } {
  const whole = (value: Decimal) =>
    value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  const total = whole(amount.plus(amount.times(chargeRate).div(100)));
  return {
    total: total.toFixed(2),
    monthly: whole(total.div(months)).toFixed(2),
  };
}
