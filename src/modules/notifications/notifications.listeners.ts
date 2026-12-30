import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { LeaveStatus, ReviewStatus } from '@prisma/client';
import {
  CORRECTION_REVIEWED_EVENT,
  type CorrectionReviewedEvent,
  SHIFT_SWAP_REVIEWED_EVENT,
  type ShiftSwapReviewedEvent,
} from '../attendance/attendance.events.js';
import {
  DOCUMENT_FAILED_EVENT,
  DOCUMENT_READY_EVENT,
  type DocumentFinishedEvent,
} from '../documents/documents.constants.js';
import { DocumentKindRegistry } from '../documents/document-kind.js';
import {
  LEAVE_REVIEWED_EVENT,
  type LeaveReviewedEvent,
} from '../leave/leave.events.js';
import {
  BRANCH_CREATED_EVENT,
  type BranchCreatedEvent,
} from '../branches/branches.events.js';
import {
  ORDER_LATE_PAYMENT_EVENT,
  ORDER_PLACED_EVENT,
  type OrderLatePaymentEvent,
  type OrderPlacedEvent,
} from '../orders/orders.events.js';
import {
  PAYMENT_CORRECTION_REQUESTED_EVENT,
  PAYMENT_CORRECTION_REVIEWED_EVENT,
  type PaymentCorrectionRequestedEvent,
  type PaymentCorrectionReviewedEvent,
} from '../payment-corrections/payment-corrections.events.js';
import {
  PAYRUN_APPROVED_EVENT,
  type PayrunApprovedEvent,
} from '../payroll/payroll.constants.js';
import { NOTIFICATION_SETTINGS } from '../settings/definitions/notifications.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { NotificationsService } from './notifications.service.js';

const correctionLink = (id: string): string =>
  `/admin/accounting/daily-closing/payment-corrections?correction=${encodeURIComponent(id)}`;

/** Turns other modules' events into notifications. */
@Injectable()
export class NotificationsListeners {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly kinds: DocumentKindRegistry,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Settings › Notifications › "New branch": tells the people who manage
   * branches (branches:write), except whoever created it.
   */
  @OnEvent(BRANCH_CREATED_EVENT, { async: true, suppressErrors: true })
  async branchCreated(event: BranchCreatedEvent): Promise<void> {
    const { notifyOnBranchCreate } = await this.settings.get(
      NOTIFICATION_SETTINGS,
    );
    if (!notifyOnBranchCreate) return;
    await this.notifications.notifyPermission(
      'branches:write',
      {
        type: 'branches.created',
        title: `New branch: ${event.code} ${event.name}`,
        link: '/admin/general/branches',
        data: { branchId: event.branchId },
      },
      { exceptUserId: event.createdById ?? undefined },
    );
  }

  /** Laravel's AttendanceRequestStatusNotification. */
  @OnEvent(CORRECTION_REVIEWED_EVENT, { async: true, suppressErrors: true })
  async correctionReviewed(event: CorrectionReviewedEvent): Promise<void> {
    const outcome = {
      [ReviewStatus.APPROVED]: 'approved',
      [ReviewStatus.REJECTED]: 'rejected',
      [ReviewStatus.PENDING]: 'put back to pending',
    }[event.status];
    await this.notifications.notify([event.employeeId], {
      type: 'attendance.correction',
      title: `Your attendance request for ${event.date} was ${outcome}`,
      body: event.comment ?? undefined,
      data: { correctionId: event.correctionId, status: event.status },
    });
  }

  @OnEvent(SHIFT_SWAP_REVIEWED_EVENT, { async: true, suppressErrors: true })
  async shiftSwapReviewed(event: ShiftSwapReviewedEvent): Promise<void> {
    const outcome =
      event.status === ReviewStatus.APPROVED ? 'approved' : 'rejected';
    await this.notifications.notify(event.employeeIds, {
      type: 'attendance.shift-swap',
      title: `Your shift swap on ${event.date} was ${outcome}`,
      body: event.comment ?? undefined,
      data: { shiftSwapId: event.shiftSwapId, status: event.status },
    });
  }

  /** Laravel's LeaveStatusNotification. */
  @OnEvent(LEAVE_REVIEWED_EVENT, { async: true, suppressErrors: true })
  async leaveReviewed(event: LeaveReviewedEvent): Promise<void> {
    const outcome = {
      [LeaveStatus.APPROVED]: 'approved',
      [LeaveStatus.REJECTED]: 'rejected',
      [LeaveStatus.CANCELLED]: 'cancelled',
      [LeaveStatus.PENDING]: 'put back to pending',
    }[event.status];
    const days = [...new Set([event.startDate, event.endDate])].join(' to ');
    await this.notifications.notify([event.employeeId], {
      type: 'leave.reviewed',
      title: `Your ${event.leaveType} for ${days} was ${outcome}`,
      body: event.comment ?? undefined,
      data: { leaveRequestId: event.leaveRequestId, status: event.status },
    });
  }

  /** Settings › Notifications › "Payrun". */
  @OnEvent(PAYRUN_APPROVED_EVENT, { async: true, suppressErrors: true })
  async payrunApproved(event: PayrunApprovedEvent): Promise<void> {
    const { notifyOnPayrun } = await this.settings.get(NOTIFICATION_SETTINGS);
    if (!notifyOnPayrun) return;
    await this.notifications.notify(event.employeeIds, {
      type: 'payroll.payslip',
      title: `Your payslip for ${event.period} is ready`,
      data: { payrunId: event.payrunId },
    });
  }

  @OnEvent(PAYMENT_CORRECTION_REQUESTED_EVENT, {
    async: true,
    suppressErrors: true,
  })
  async paymentCorrectionRequested(
    event: PaymentCorrectionRequestedEvent,
  ): Promise<void> {
    await this.notifications.notifyPermission(
      'payments:approve_corrections',
      {
        type: 'payments.correction_requested',
        title: `${event.requestedBy} asks to correct the payment of ${event.documentNumber} on ${event.date}`,
        body: event.reason,
        link: correctionLink(event.correctionId),
        data: { paymentCorrectionId: event.correctionId },
      },
      { branchId: event.branchId, exceptUserId: event.requestedById },
    );
  }

  /** Tells who asked and who decided. */
  @OnEvent(PAYMENT_CORRECTION_REVIEWED_EVENT, {
    async: true,
    suppressErrors: true,
  })
  async paymentCorrectionReviewed(
    event: PaymentCorrectionReviewedEvent,
  ): Promise<void> {
    const outcome =
      event.status === ReviewStatus.APPROVED ? 'approved' : 'rejected';
    await this.notifications.notify(event.userIds, {
      type: 'payments.correction_reviewed',
      title: `The payment correction of ${event.documentNumber} on ${event.date} was ${outcome}`,
      body: event.comment ?? undefined,
      link: correctionLink(event.correctionId),
      data: { paymentCorrectionId: event.correctionId, status: event.status },
    });
  }

  @OnEvent(ORDER_PLACED_EVENT, { async: true, suppressErrors: true })
  async orderPlaced(event: OrderPlacedEvent): Promise<void> {
    await this.notifications.notifyPermission('orders:status', {
      type: 'orders.placed',
      title: `New order ${event.number}: BDT ${event.total}`,
      data: { orderId: event.orderId },
    });
  }

  @OnEvent(ORDER_LATE_PAYMENT_EVENT, { async: true, suppressErrors: true })
  async orderPaidLate(event: OrderLatePaymentEvent): Promise<void> {
    await this.notifications.notifyPermission('orders:receive', {
      type: 'orders.late_payment',
      title: `BDT ${event.amount} came in late for ${event.number}`,
      body: 'The order is cancelled or already a sale: book the payment on the sale, or refund it.',
      data: { orderId: event.orderId },
    });
  }

  @OnEvent(DOCUMENT_READY_EVENT, { async: true, suppressErrors: true })
  async documentReady(event: DocumentFinishedEvent): Promise<void> {
    await this.notifications.notify([event.requestedById], {
      type: 'documents.ready',
      title: 'Your document is ready',
      body: `${this.describe(event.kind)} is ready to download for the next 24 hours.`,
      data: { documentJobId: event.documentJobId, kind: event.kind },
    });
  }

  @OnEvent(DOCUMENT_FAILED_EVENT, { async: true, suppressErrors: true })
  async documentFailed(event: DocumentFinishedEvent): Promise<void> {
    await this.notifications.notify([event.requestedById], {
      type: 'documents.failed',
      title: 'Your document could not be made',
      body: `${this.describe(event.kind)}: ${event.error ?? 'it failed.'}`,
      data: { documentJobId: event.documentJobId, kind: event.kind },
    });
  }

  private describe(kind: string): string {
    return this.kinds.get(kind)?.description ?? kind;
  }
}
