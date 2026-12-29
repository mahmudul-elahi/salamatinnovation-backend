import { BadRequestException } from '@nestjs/common';
import { DiscountType, type SalesChannel } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { toCalendarDate } from '../../common/time/calendar-date.js';
import { splitMoney, sum } from '../accounting/ledger/allocation.js';

export interface CouponTargetIds {
  productId: string | null;
  categoryId: string | null;
  brandId: string | null;
  preOwnedId: string | null;
  /** Every used device. */
  allPreOwned: boolean;
}

export interface CouponTerms {
  code: string;
  discountType: DiscountType;
  discountValue: Decimal;
  minPurchase: Decimal | null;
  /** None: everything. */
  targets: CouponTargetIds[];
}

/** A line of a basket, as a coupon sees it. */
export interface CouponLine {
  productId: string;
  brandId: string | null;
  /** The product's category and every one above it. */
  categoryIds: string[];
  /** A used device. */
  preOwnedId: string | null;
  /** What it costs before the coupon, without its care plan. */
  amount: Decimal;
}

/**
 * Used devices are only meant when the coupon names them, is for all of
 * them, or is for everything (as Laravel).
 */
function isMeant(targets: CouponTargetIds[], line: CouponLine): boolean {
  if (targets.length === 0) return true;
  if (line.preOwnedId) {
    return targets.some(
      (t) => t.allPreOwned || t.preOwnedId === line.preOwnedId,
    );
  }
  return targets.some(
    (t) =>
      t.productId === line.productId ||
      (t.brandId !== null && t.brandId === line.brandId) ||
      (t.categoryId !== null && line.categoryIds.includes(t.categoryId)),
  );
}

/**
 * What the coupon takes off each line, or a 400 when the basket does not
 * qualify. The minimum looks at the whole basket; a discount never takes
 * off more than the lines it is for.
 */
export function couponShares(
  coupon: CouponTerms,
  lines: CouponLine[],
): Decimal[] {
  const total = sum(lines.map((l) => l.amount));
  if (coupon.minPurchase && total.lt(coupon.minPurchase)) {
    throw new BadRequestException(
      `Coupon ${coupon.code} needs a purchase of ${coupon.minPurchase.toFixed(2)} or more.`,
    );
  }
  const amounts = lines.map((line) =>
    isMeant(coupon.targets, line) ? line.amount : new Decimal(0),
  );
  const meant = sum(amounts);
  if (meant.isZero()) {
    throw new BadRequestException(
      `Coupon ${coupon.code} is not for these products.`,
    );
  }
  const discount =
    coupon.discountType === DiscountType.PERCENT
      ? meant
          .times(coupon.discountValue)
          .div(100)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : coupon.discountValue;
  return splitMoney(Decimal.min(discount, meant), amounts);
}

export const COUPON_STATES = [
  'ACTIVE',
  'SCHEDULED',
  'EXPIRED',
  'INACTIVE',
] as const;
export type CouponState = (typeof COUPON_STATES)[number];

/** Worked out from the dates, so nothing has to expire coupons at night. */
export function couponState(
  coupon: { isActive: boolean; startDate: Date; endDate: Date },
  today: Date,
): CouponState {
  if (!coupon.isActive) return 'INACTIVE';
  if (coupon.startDate > today) return 'SCHEDULED';
  return coupon.endDate < today ? 'EXPIRED' : 'ACTIVE';
}

/** A 400 when the coupon can't be used today, or not here. */
export function assertUsable(
  coupon: {
    code: string;
    isActive: boolean;
    startDate: Date;
    endDate: Date;
    channels: SalesChannel[];
  },
  today: Date,
  channel: SalesChannel,
): void {
  const state = couponState(coupon, today);
  if (state !== 'ACTIVE') {
    throw new BadRequestException(
      state === 'INACTIVE'
        ? `Coupon ${coupon.code} is switched off.`
        : state === 'EXPIRED'
          ? `Coupon ${coupon.code} ended on ${toCalendarDate(coupon.endDate)}.`
          : `Coupon ${coupon.code} starts on ${toCalendarDate(coupon.startDate)}.`,
    );
  }
  if (!coupon.channels.includes(channel)) {
    throw new BadRequestException(
      `Coupon ${coupon.code} is not for ${channel === 'POS' ? 'sales at the counter' : 'online orders'}.`,
    );
  }
}
