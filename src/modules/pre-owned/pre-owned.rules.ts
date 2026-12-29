import {
  DiscountType,
  type Prisma,
  ProductStatus,
  SerialStatus,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { OPEN_STATUSES } from '../orders/order-status.js';

/** A device's price and what comes off it, in money. */
export function devicePrice(device: {
  price: { toString(): string };
  discountType: DiscountType | null;
  discountValue: { toString(): string };
}): { unitPrice: Decimal; unitDiscount: Decimal } {
  const unitPrice = new Decimal(device.price.toString());
  const value = new Decimal(device.discountValue.toString());
  const off =
    device.discountType === DiscountType.PERCENT
      ? unitPrice
          .times(value)
          .div(100)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : device.discountType === DiscountType.FIXED
        ? value
        : new Decimal(0);
  return { unitPrice, unitDiscount: Decimal.min(off, unitPrice) };
}

/** On an order that is not a sale yet: promised to that customer. */
export const onOpenOrder = (exceptOrderId?: string) =>
  ({
    order: {
      id: { not: exceptOrderId },
      deletedAt: null,
      status: { in: [...OPEN_STATUSES] },
    },
  }) satisfies Prisma.OrderItemWhereInput;

/** Here, not marked sold, and promised to nobody (else). */
export const deviceIsFree = (exceptOrderId?: string) =>
  ({
    soldByHand: false,
    serialUnit: {
      status: SerialStatus.IN_STOCK,
      branch: { isActive: true },
    },
    orderItems: { none: onOpenOrder(exceptOrderId) },
  }) satisfies Prisma.PreOwnedWhereInput;

/** Its product is on the storefront. */
export const DEVICE_SHOWN = {
  isActive: true,
  serialUnit: {
    variant: {
      product: {
        deletedAt: null,
        isOnline: true,
        posOnly: false,
        status: ProductStatus.ACTIVE,
      },
    },
  },
} satisfies Prisma.PreOwnedWhereInput;

/**
 * Used devices among a variant's units in stock. Nobody gets one who
 * ordered a new one. Those set aside for an order are left out: the
 * reservations already count them.
 */
export async function usedUnits(
  db: Prisma.TransactionClient,
  variantIds: readonly string[],
  branch: { id?: string; isActive?: boolean },
): Promise<Map<string, number>> {
  const rows = await db.serialUnit.groupBy({
    by: ['variantId'],
    where: {
      variantId: { in: [...variantIds] },
      status: SerialStatus.IN_STOCK,
      branch,
      preOwned: {
        is: {
          orderItems: {
            none: {
              order: {
                deletedAt: null,
                branchId: { not: null },
                status: { in: [...OPEN_STATUSES] },
              },
            },
          },
        },
      },
    },
    _count: true,
  });
  return new Map(rows.map((row) => [row.variantId, row._count]));
}
