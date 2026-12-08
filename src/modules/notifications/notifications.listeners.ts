import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { LeaveStatus, ReviewStatus } from '@prisma/client';
import {
  CORRECTION_REVIEWED_EVENT,
  type CorrectionReviewedEvent,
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
  PAYRUN_APPROVED_EVENT,
  type PayrunApprovedEvent,
} from '../payroll/payroll.constants.js';
import { NOTIFICATION_SETTINGS } from '../settings/definitions/notifications.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { NotificationsService } from './notifications.service.js';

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
