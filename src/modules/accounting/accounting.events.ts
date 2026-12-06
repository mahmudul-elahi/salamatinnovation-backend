import type { PaymentDirection } from '@prisma/client';

/**
 * Emitted after a money change is saved, for dashboards, daily closing and
 * notices (steps 16 and 21). IDs only.
 */
export const AccountingEvent = {
  /** A payment or advance was recorded: `PaymentEvent`. */
  PaymentPosted: 'accounting.payment.posted',
  /** A payment was voided: `PaymentEvent`. */
  PaymentVoided: 'accounting.payment.voided',
} as const;

export interface PaymentEvent {
  paymentId: string;
  branchId: string;
  contactId: string;
  direction: PaymentDirection;
  paymentMethodId: string | null;
}
