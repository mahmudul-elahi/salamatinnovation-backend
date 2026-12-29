import type { ReviewStatus } from '@prisma/client';

/** Emitted after someone decided on a correction request. */
export const CORRECTION_REVIEWED_EVENT = 'attendance.correction.reviewed';

export interface CorrectionReviewedEvent {
  correctionId: string;
  employeeId: string;
  /** "2026-12-07" */
  date: string;
  status: ReviewStatus;
  comment: string | null;
}

/** Emitted after someone decided on a shift swap. */
export const SHIFT_SWAP_REVIEWED_EVENT = 'attendance.shift-swap.reviewed';

export interface ShiftSwapReviewedEvent {
  shiftSwapId: string;
  employeeIds: string[];
  /** "2026-12-07" */
  date: string;
  status: ReviewStatus;
  comment: string | null;
}
