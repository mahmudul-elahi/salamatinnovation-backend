import { BadRequestException } from '@nestjs/common';
import { DiscountType, SystemAccount } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { sum } from '../accounting/ledger/allocation.js';
import {
  type AccountRef,
  credit,
  debit,
  type DraftLine,
} from '../accounting/ledger/posting-rules.js';

const ZERO = new Decimal(0);
/** What the amount columns hold (11 digits before the point). */
const MAX_TOTAL = new Decimal(10).pow(11);

export interface PricedLine {
  quantity: number;
  unitPrice: Decimal;
}

/** The invoice-level amounts as typed. */
export interface Charges {
  discountType: DiscountType | null;
  discountValue: Decimal;
  taxAmount: Decimal;
  shippingCost: Decimal;
}

export interface Totals {
  subTotal: Decimal;
  discountAmount: Decimal;
  grandTotal: Decimal;
}

/**
 * Subtotal - discount + tax (an amount) + shipping, in whole paisa, as the
 * frontend shows it. No discount type means no discount.
 */
export function computeTotals(lines: PricedLine[], charges: Charges): Totals {
  const subTotal = sum(lines.map((l) => l.unitPrice.times(l.quantity)));
  let discountAmount = ZERO;
  if (charges.discountType === DiscountType.FIXED) {
    discountAmount = charges.discountValue;
    if (discountAmount.gt(subTotal)) {
      throw new BadRequestException(
        `The discount (${discountAmount.toFixed(2)}) is more than the subtotal (${subTotal.toFixed(2)}).`,
      );
    }
  } else if (charges.discountType === DiscountType.PERCENT) {
    if (charges.discountValue.gt(100)) {
      throw new BadRequestException('A discount is at most 100 percent.');
    }
    discountAmount = subTotal
      .times(charges.discountValue)
      .div(100)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }
  const grandTotal = subTotal
    .minus(discountAmount)
    .plus(charges.taxAmount)
    .plus(charges.shippingCost);
  if (Decimal.max(subTotal, grandTotal).gte(MAX_TOTAL)) {
    throw new BadRequestException('The total is too large.');
  }
  return { subTotal, discountAmount, grandTotal };
}

/**
 * What each line costs with its share of discount, tax and shipping, by
 * value (by quantity when everything was free). Rounded on the running
 * total, so the lines always add up to the grand total exactly.
 */
export function landedCosts(
  lines: PricedLine[],
  grandTotal: Decimal,
): Decimal[] {
  const values = lines.map((l) => l.unitPrice.times(l.quantity));
  const weights = sum(values).isZero()
    ? lines.map((l) => new Decimal(l.quantity))
    : values;
  const total = sum(weights);
  let running = ZERO;
  let given = ZERO;
  return weights.map((weight) => {
    running = running.plus(weight);
    const upTo = grandTotal
      .times(running)
      .div(total)
      .toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
    const cost = upTo.minus(given);
    given = upTo;
    return cost;
  });
}

export interface LineChanges<E, W> {
  kept: { existing: E; wanted: W }[];
  removed: E[];
  added: W[];
}

/**
 * Which saved lines an edit leaves as they are. Only the others touch the
 * stock, so a purchase with a unit sold since can still be corrected
 * elsewhere.
 */
export function diffLines<E, W>(
  existing: E[],
  wanted: W[],
  keyOfExisting: (line: E) => string,
  keyOfWanted: (line: W) => string,
): LineChanges<E, W> {
  const left = new Map<string, E[]>();
  for (const line of existing) {
    const key = keyOfExisting(line);
    left.set(key, [...(left.get(key) ?? []), line]);
  }
  const kept: { existing: E; wanted: W }[] = [];
  const added: W[] = [];
  for (const line of wanted) {
    const match = left.get(keyOfWanted(line))?.shift();
    if (match) kept.push({ existing: match, wanted: line });
    else added.push(line);
  }
  return { kept, removed: [...left.values()].flat(), added };
}

/**
 * Goods bought: Dr Inventory / Cr Payables (the supplier), or Cr the
 * payment method for an unrecorded purchase. Nothing when all was free.
 */
export function purchaseLines(
  total: Decimal,
  from: { supplierId: string } | { money: AccountRef; paymentMethodId: string },
): DraftLine[] {
  if (total.isZero()) return [];
  return [
    debit({ system: SystemAccount.INVENTORY }, total),
    'supplierId' in from
      ? credit({ system: SystemAccount.PAYABLES }, total, {
          contactId: from.supplierId,
        })
      : credit(from.money, total, { paymentMethodId: from.paymentMethodId }),
  ];
}

/**
 * Goods sent back: Dr Payables (what the supplier gives for them) / Cr
 * Inventory (what they cost). The difference is a loss or gain in cost of
 * goods sold.
 */
export function purchaseReturnLines(
  supplierId: string,
  total: Decimal,
  cost: Decimal,
): DraftLine[] {
  const loss = cost.minus(total);
  const cogs = { system: SystemAccount.COST_OF_GOODS_SOLD };
  return [
    debit({ system: SystemAccount.PAYABLES }, total, { contactId: supplierId }),
    debit(cogs, Decimal.max(loss, ZERO)),
    credit({ system: SystemAccount.INVENTORY }, cost),
    credit(cogs, Decimal.max(loss.neg(), ZERO)),
  ].filter((line) => line.debit.gt(0) || line.credit.gt(0));
}
