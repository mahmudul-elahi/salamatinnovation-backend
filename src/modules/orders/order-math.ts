import { BadRequestException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { sum } from '../accounting/ledger/allocation.js';

const money = (value: Decimal) =>
  value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** What the amount columns hold (11 digits before the point). */
const MAX_TOTAL = new Decimal(10).pow(11);

export interface OrderLineTerms {
  quantity: number;
  unitPrice: Decimal;
  /** Off each unit. */
  unitDiscount: Decimal;
  carePercent: Decimal;
}

/** A care plan costs its percentage of the discounted line. */
export function orderLine(line: OrderLineTerms) {
  if (line.unitDiscount.gt(line.unitPrice)) {
    throw new BadRequestException(
      'A discount cannot be greater than the unit price.',
    );
  }
  const lineTotal = money(
    line.unitPrice.minus(line.unitDiscount).times(line.quantity),
  );
  return {
    lineTotal,
    careCharge: money(lineTotal.times(line.carePercent).div(100)),
  };
}

export function orderTotals(
  lines: { lineTotal: Decimal; careCharge: Decimal }[],
  charges: { couponDiscount: Decimal; shippingCharge: Decimal },
) {
  const goodsTotal = sum(lines.map((l) => l.lineTotal));
  const careTotal = sum(lines.map((l) => l.careCharge));
  // Never more than the goods come to.
  const couponDiscount = Decimal.min(charges.couponDiscount, goodsTotal);
  const grandTotal = goodsTotal
    .plus(careTotal)
    .minus(couponDiscount)
    .plus(charges.shippingCharge);
  if (grandTotal.gte(MAX_TOTAL)) {
    throw new BadRequestException('The total is too large.');
  }
  return { goodsTotal, careTotal, couponDiscount, grandTotal };
}
