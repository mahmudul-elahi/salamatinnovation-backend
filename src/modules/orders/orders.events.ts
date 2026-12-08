import type { OrderStatus } from '@prisma/client';

// Emitted once committed.

/** A new order. */
export const ORDER_PLACED_EVENT = 'order.placed';
export interface OrderPlacedEvent {
  orderId: string;
  number: string;
  total: string;
}

/** Loyalty points follow completed orders (step 26). */
export const ORDER_STATUS_EVENT = 'order.status';
export interface OrderStatusEvent {
  orderId: string;
  from: OrderStatus;
  to: OrderStatus;
}

/** An online payment succeeded. */
export const ORDER_PAID_EVENT = 'order.paid';
export interface OrderPaidEvent {
  orderId: string;
}

/** Money came in for an order that is cancelled or already a sale. */
export const ORDER_LATE_PAYMENT_EVENT = 'order.late_payment';
export interface OrderLatePaymentEvent {
  orderId: string;
  number: string;
  amount: string;
}

export const WEBHOOK_QUEUE = 'order-webhooks';
export interface WebhookJob {
  eventId: string;
}
