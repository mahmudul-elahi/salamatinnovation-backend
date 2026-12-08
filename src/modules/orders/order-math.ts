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

/** A coupon never takes off more than the lines come to. */
export function orderTotals(
  lines: { lineTotal: Decimal; careCharge: Decimal }[],
  charges: { couponDiscount: Decimal; shippingCharge: Decimal },
) {
  const goodsTotal = sum(lines.map((l) => l.lineTotal));
  const careTotal = sum(lines.map((l) => l.careCharge));
  const couponDiscount = Decimal.min(
    charges.couponDiscount,
    goodsTotal.plus(careTotal),
  );
  const grandTotal = goodsTotal
    .plus(careTotal)
    .minus(couponDiscount)
    .plus(charges.shippingCharge);
  if (grandTotal.gte(MAX_TOTAL)) {
    throw new BadRequestException('The total is too large.');
  }
  return { goodsTotal, careTotal, couponDiscount, grandTotal };
}

/**
 * Splits an amount by weight into parts of whole paisa that add up to it
 * exactly. An amount no larger than the weights' sum never gives a part
 * larger than its weight.
 */
export function splitMoney(total: Decimal, weights: Decimal[]): Decimal[] {
  const all = sum(weights);
  if (all.isZero()) return weights.map(() => new Decimal(0));
  let before = new Decimal(0);
  let given = new Decimal(0);
  return weights.map((weight) => {
    before = before.plus(weight);
    const upTo = money(total.times(before).div(all));
    const part = upTo.minus(given);
    given = upTo;
    return part;
  });
}

/**
 * What each line is sold for once the coupon is spread over the goods (and
 * over the care plans, for what the goods can't take), so returns and
 * reports see the real price.
 */
export function netLines(
  lines: { lineTotal: Decimal; careCharge: Decimal }[],
  couponDiscount: Decimal,
): { goods: Decimal; care: Decimal }[] {
  const goodsTotal = sum(lines.map((l) => l.lineTotal));
  const offGoods = Decimal.min(couponDiscount, goodsTotal);
  const goods = splitMoney(
    offGoods,
    lines.map((l) => l.lineTotal),
  );
  const care = splitMoney(
    couponDiscount.minus(offGoods),
    lines.map((l) => l.careCharge),
  );
  return lines.map((line, i) => ({
    goods: line.lineTotal.minus(goods[i]),
    care: line.careCharge.minus(care[i]),
  }));
}
