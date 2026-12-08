import {
  DocPaymentStatus,
  OrderPaymentState,
  type Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { sum } from '../accounting/ledger/allocation.js';
import {
  branchRefSelect,
  contactRefSelect,
  paymentMethodRefSelect,
  userRefSelect,
} from '../accounting/dto/common.dto.js';
import { stockVariantSelect } from '../inventory/dto/common.dto.js';
import { decimal } from '../purchases/services/purchase-support.js';
import { statusFor } from '../purchases/services/purchases.service.js';

export const orderInclude = {
  customer: { select: contactRefSelect },
  branch: { select: branchRefSelect },
  district: { select: { id: true, name: true } },
  area: { select: { id: true, name: true } },
  createdBy: { select: userRefSelect },
  items: {
    include: {
      variant: { select: stockVariantSelect },
      giftVariant: { select: stockVariantSelect },
      preOwned: {
        select: {
          id: true,
          serialUnitId: true,
          serialUnit: { select: { serial: true } },
        },
      },
    },
    orderBy: { sortOrder: 'asc' },
  },
  payments: {
    include: {
      paymentMethod: { select: paymentMethodRefSelect },
      createdBy: { select: userRefSelect },
    },
    orderBy: { createdAt: 'asc' },
  },
  history: {
    include: { by: { select: userRefSelect } },
    orderBy: { at: 'asc' },
  },
  sales: {
    where: { deletedAt: null },
    include: { branch: { select: branchRefSelect } },
    orderBy: { numberValue: 'asc' },
  },
  confirmation: { select: { id: true, trackUrl: true, deletedAt: true } },
} satisfies Prisma.OrderInclude;

export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

/** Received, and neither refunded nor booked on a sale yet. */
export const unbooked = (row: Pick<OrderRow, 'payments'>) =>
  row.payments.filter(
    (p) => p.status === OrderPaymentState.SUCCESSFUL && !p.bookedAt,
  );

/**
 * What is paid and due. Once the order is a sale, the sales' own payments
 * and returns count, and money that came in since.
 */
export function orderMoney(
  row: Pick<OrderRow, 'payments' | 'sales' | 'grandTotal' | 'paidAmount'>,
): { paid: Decimal; due: Decimal; status: DocPaymentStatus } {
  const live = row.sales.length > 0;
  const total = live
    ? sum(row.sales.map((s) => decimal(s.grandTotal)))
    : decimal(row.grandTotal);
  const paid = live
    ? sum(
        [
          ...row.sales.map((s) => s.paidAmount),
          ...unbooked(row).map((p) => p.amount),
        ].map(decimal),
      )
    : decimal(row.paidAmount);
  return {
    paid,
    due: Decimal.max(total.minus(paid), 0),
    status: statusFor(total, paid),
  };
}
