import type { LeaveStatus } from '@prisma/client';

/** Emitted after a manager decided on a leave request. */
export const LEAVE_REVIEWED_EVENT = 'leave.request.reviewed';

export interface LeaveReviewedEvent {
  leaveRequestId: string;
  employeeId: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  status: LeaveStatus;
  comment: string | null;
}
