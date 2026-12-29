import type { ReviewStatus } from '@prisma/client';

/** Emitted when a correction on a locked day waits for approval. */
export const PAYMENT_CORRECTION_REQUESTED_EVENT =
  'payments.correction.requested';

export interface PaymentCorrectionRequestedEvent {
  correctionId: string;
  branchId: string;
  documentNumber: string;
  /** "2026-12-07" */
  date: string;
  requestedById: string;
  requestedBy: string;
  reason: string;
}

/** Emitted after someone decided on it. */
export const PAYMENT_CORRECTION_REVIEWED_EVENT = 'payments.correction.reviewed';

export interface PaymentCorrectionReviewedEvent {
  correctionId: string;
  documentNumber: string;
  /** "2026-12-07" */
  date: string;
  status: ReviewStatus;
  comment: string | null;
  /** Who asked and who decided. */
  userIds: string[];
}
