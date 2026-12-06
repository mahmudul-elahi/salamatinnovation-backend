import { PaymentDirection, PaymentKind } from '@prisma/client';

/**
 * What caused a journal entry (JournalEntry.sourceType). Ledgers show the
 * label; the Laravel ledger type is given for each. Later steps add theirs
 * (SALE, PURCHASE, EXPENSE…) here.
 */
export const JournalSource = {
  /** Laravel payment_received. */
  PaymentReceived: 'PAYMENT_RECEIVED',
  /** Laravel payment_sent. */
  PaymentSent: 'PAYMENT_SENT',
  /** Laravel advance_received. */
  AdvanceReceived: 'ADVANCE_RECEIVED',
  /** Laravel advance_sent. */
  AdvanceSent: 'ADVANCE_SENT',
  /** A voided payment taken back out. */
  PaymentVoid: 'PAYMENT_VOID',
  Manual: 'MANUAL',
  ManualReversal: 'MANUAL_REVERSAL',
} as const;

export type JournalSourceType =
  (typeof JournalSource)[keyof typeof JournalSource];

export const SOURCE_LABELS: Record<string, string> = {
  PAYMENT_RECEIVED: 'Payment received',
  PAYMENT_SENT: 'Payment sent',
  ADVANCE_RECEIVED: 'Advance received',
  ADVANCE_SENT: 'Advance sent',
  PAYMENT_VOID: 'Payment voided',
  MANUAL: 'Journal entry',
  MANUAL_REVERSAL: 'Journal entry reversed',
};

export const sourceLabel = (type: string): string =>
  SOURCE_LABELS[type] ?? type;

/** The entry type of a payment. */
export function paymentSource(
  kind: PaymentKind,
  direction: PaymentDirection,
): JournalSourceType {
  if (kind === PaymentKind.ADVANCE) {
    return direction === PaymentDirection.IN
      ? JournalSource.AdvanceReceived
      : JournalSource.AdvanceSent;
  }
  return direction === PaymentDirection.IN
    ? JournalSource.PaymentReceived
    : JournalSource.PaymentSent;
}
