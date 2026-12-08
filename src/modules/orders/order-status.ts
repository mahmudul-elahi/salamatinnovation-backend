import { ConflictException } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';

const S = OrderStatus;

/** Not a sale yet: lines, address and payments can change. */
export const OPEN_STATUSES: readonly OrderStatus[] = [
  S.PENDING,
  S.CONFIRMED,
  S.HOLD,
];
/** It became sales. */
export const FULFILLED_STATUSES: readonly OrderStatus[] = [
  S.APPROVED,
  S.PROCESSING,
  S.ON_THE_WAY,
  S.COMPLETE,
];

/** Laravel's actions; approving has its own route (it needs the serials). */
export const ORDER_ACTIONS = [
  'confirm',
  'hold',
  'resume',
  'cancel',
  'processing',
  'on_the_way',
  'complete',
  'return',
] as const;
export type OrderAction = (typeof ORDER_ACTIONS)[number];

const RULES: Record<OrderAction, { to: OrderStatus; from: OrderStatus[] }> = {
  confirm: { to: S.CONFIRMED, from: [S.PENDING, S.HOLD] },
  hold: { to: S.HOLD, from: [S.PENDING, S.CONFIRMED] },
  resume: { to: S.PENDING, from: [S.HOLD, S.CANCELLED] },
  cancel: { to: S.CANCELLED, from: [S.PENDING, S.CONFIRMED, S.HOLD] },
  processing: { to: S.PROCESSING, from: [S.APPROVED, S.ON_THE_WAY] },
  on_the_way: { to: S.ON_THE_WAY, from: [S.APPROVED, S.PROCESSING] },
  complete: { to: S.COMPLETE, from: [S.APPROVED, S.PROCESSING, S.ON_THE_WAY] },
  return: { to: S.RETURNED, from: [] },
};

export const STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: 'Order placed',
  CONFIRMED: 'Confirmed',
  HOLD: 'On hold',
  APPROVED: 'Approved',
  PROCESSING: 'Processing',
  ON_THE_WAY: 'On the way',
  COMPLETE: 'Delivered',
  CANCELLED: 'Cancelled',
  RETURNED: 'Returned',
};

/** What is left of the sales an order became. */
export interface SalesLeft {
  /** Sales that are not deleted. */
  standing: boolean;
  /** Goods on them the customer has not brought back. */
  goodsOut: boolean;
}

/**
 * The status an action leads to, or a 409. An order that became sales can't
 * be cancelled or returned by a click (Laravel's rule): its sales are
 * deleted, or its goods taken back, first.
 */
export function nextStatus(
  from: OrderStatus,
  action: OrderAction,
  sales: SalesLeft,
): OrderStatus {
  const { to, from: allowed } = RULES[action];
  if (allowed.includes(from)) return to;
  if (FULFILLED_STATUSES.includes(from)) {
    if (action === 'return') {
      if (sales.standing && !sales.goodsOut) return to;
      throw new ConflictException(
        'Take the goods back with a sale return first; then mark the order returned.',
      );
    }
    if (action === 'cancel' || action === 'resume') {
      if (!sales.standing) return to;
      throw new ConflictException(
        'This order is already a sale. Delete its sales first, or take the goods back with a sale return.',
      );
    }
  }
  throw new ConflictException(
    `An order that is ${STATUS_LABELS[from].toLowerCase()} cannot change with "${action}".`,
  );
}
