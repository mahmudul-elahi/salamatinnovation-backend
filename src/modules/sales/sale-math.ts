import { BadRequestException } from '@nestjs/common';
import { DiscountType, SaleItemKind, SystemAccount } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { sum } from '../accounting/ledger/allocation.js';
import {
  credit,
  debit,
  type DraftLine,
} from '../accounting/ledger/posting-rules.js';
import { costLines } from './backorders.service.js';

const ZERO = new Decimal(0);
/** What the amount columns hold (11 digits before the point). */
const MAX_TOTAL = new Decimal(10).pow(11);

const money = (value: Decimal) =>
  value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const percentOf = (value: Decimal, percent: Decimal) =>
  money(value.times(percent).div(100));

export interface LineInput {
  kind: SaleItemKind;
  quantity: number;
  unitPrice: Decimal;
  discountType: DiscountType | null;
  discountValue: Decimal;
  /** The care plan's percentage, if one was taken. */
  carePercent: Decimal | null;
}

export interface LineAmounts {
  discountAmount: Decimal;
  /** Quantity x price - discount. */
  lineTotal: Decimal;
  careCharge: Decimal;
}

/**
 * One line. A fixed discount is off the whole line (as Laravel stores it);
 * a care plan costs its percentage of the discounted price.
 */
export function lineAmounts(line: LineInput): LineAmounts {
  const full = line.unitPrice.times(line.quantity);
  let discountAmount = ZERO;
  if (line.discountType === DiscountType.FIXED) {
    discountAmount = line.discountValue;
  } else if (line.discountType === DiscountType.PERCENT) {
    discountAmount = percentOf(full, line.discountValue);
  }
  if (discountAmount.gt(full)) {
    throw new BadRequestException(
      `A discount of ${discountAmount.toFixed(2)} is more than its line (${full.toFixed(2)}).`,
    );
  }
  const lineTotal = full.minus(discountAmount);
  return {
    discountAmount,
    lineTotal,
    careCharge: line.carePercent
      ? percentOf(lineTotal, line.carePercent)
      : ZERO,
  };
}

export interface SaleCharges {
  /** Of the subtotal; wins over taxAmount. */
  taxPercent: Decimal | null;
  taxAmount: Decimal;
  shippingCost: Decimal;
  extraCharge: Decimal;
}

export interface SaleTotals {
  subTotal: Decimal;
  discountTotal: Decimal;
  careTotal: Decimal;
  taxAmount: Decimal;
  tradeInTotal: Decimal;
  /** Everything the customer buys, before the trade-in. */
  gross: Decimal;
  /** Below 0 when the trade-in is worth more. */
  grandTotal: Decimal;
}

export function saleTotals(
  lines: ({ kind: SaleItemKind } & LineAmounts)[],
  charges: SaleCharges,
): SaleTotals {
  const sold = lines.filter((l) => l.kind !== SaleItemKind.TRADE_IN);
  const tradeIns = lines.filter((l) => l.kind === SaleItemKind.TRADE_IN);
  const subTotal = sum(sold.map((l) => l.lineTotal));
  const careTotal = sum(sold.map((l) => l.careCharge));
  const tradeInTotal = sum(tradeIns.map((l) => l.lineTotal));
  const taxAmount = charges.taxPercent
    ? percentOf(subTotal, charges.taxPercent)
    : charges.taxAmount;
  const gross = subTotal
    .plus(careTotal)
    .plus(taxAmount)
    .plus(charges.shippingCost)
    .plus(charges.extraCharge);
  if (Decimal.max(gross, tradeInTotal).gte(MAX_TOTAL)) {
    throw new BadRequestException('The total is too large.');
  }
  return {
    subTotal,
    discountTotal: sum(sold.map((l) => l.discountAmount)),
    careTotal,
    taxAmount,
    tradeInTotal,
    gross,
    grandTotal: gross.minus(tradeInTotal),
  };
}

/**
 * A sale's entry. Dr Receivables (what the customer owes), Dr Inventory
 * (the trade-in) / Cr Sales, Cr Payables (what we owe the customer when the
 * trade-in is worth more); and Dr Cost of goods sold / Cr Inventory.
 */
export function saleLines(
  customerId: string,
  { gross, tradeInTotal, grandTotal }: SaleTotals,
  cost: Decimal,
): DraftLine[] {
  const contact = { contactId: customerId };
  return [
    debit(
      { system: SystemAccount.RECEIVABLES },
      Decimal.max(grandTotal, ZERO),
      contact,
    ),
    debit({ system: SystemAccount.INVENTORY }, tradeInTotal),
    credit({ system: SystemAccount.SALES }, gross),
    credit(
      { system: SystemAccount.PAYABLES },
      Decimal.max(grandTotal.neg(), ZERO),
      contact,
    ),
    ...costLines(cost),
  ].filter((line) => line.debit.gt(0) || line.credit.gt(0));
}
