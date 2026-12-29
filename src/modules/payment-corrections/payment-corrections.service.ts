import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AuditAction,
  PaymentDirection,
  type Prisma,
  ReviewStatus,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { hasPermission } from '../../common/authorization/can-grant.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  branchRefSelect,
  paymentMethodRefSelect,
  userRefSelect,
} from '../accounting/dto/common.dto.js';
import { lockedThrough } from '../accounting/ledger/closed-days.js';
import { AccountingSupport } from '../accounting/services/accounting-support.js';
import {
  type MoneyCorrection,
  PaymentsService,
} from '../accounting/services/payments.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { usableIn } from '../payment-methods/payment-methods.service.js';
import {
  type CorrectionTarget,
  CorrectionTargets,
} from './correction-targets.service.js';
import type {
  CorrectPaymentDto,
  PaymentCorrectionDto,
  PaymentCorrectionQueryDto,
} from './payment-corrections.dto.js';
import {
  PAYMENT_CORRECTION_REQUESTED_EVENT,
  PAYMENT_CORRECTION_REVIEWED_EVENT,
  type PaymentCorrectionRequestedEvent,
  type PaymentCorrectionReviewedEvent,
} from './payment-corrections.events.js';

type Tx = Prisma.TransactionClient;

const include = {
  branch: { select: branchRefSelect },
  oldMethod: { select: paymentMethodRefSelect },
  newMethod: { select: paymentMethodRefSelect },
  requestedBy: { select: userRefSelect },
  reviewedBy: { select: userRefSelect },
} satisfies Prisma.PaymentCorrectionInclude;

type Row = Prisma.PaymentCorrectionGetPayload<{ include: typeof include }>;

const DAY_MS = 86_400_000;

/** Ends a trial run: everything it wrote is rolled back. */
class TrialOver extends Error {}

/**
 * Puts right how, or how much, was paid: the old payment is voided and the
 * right one recorded, both on the same day, so what is due follows.
 *
 * While the day is open they are booked on that day. A locked day never
 * changes: the correction waits until someone else approves it, and is
 * booked on the day of approval.
 */
@Injectable()
export class PaymentCorrectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly targets: CorrectionTargets,
    private readonly payments: PaymentsService,
    private readonly accounting: AccountingSupport,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  async list(
    scope: BranchScope,
    query: PaymentCorrectionQueryDto,
  ): Promise<PaginatedResult<PaymentCorrectionDto>> {
    const search = query.search?.trim();
    const contains = { contains: search, mode: 'insensitive' } as const;
    const where: Prisma.PaymentCorrectionWhereInput = {
      ...AccountingSupport.where(
        this.accounting.branches(scope, query.branchId),
      ),
      status: query.status,
      documentId: query.documentId,
      needsApproval: query.includeDirect ? undefined : true,
      ...(search && {
        OR: [
          { documentNumber: contains },
          { reason: contains },
          { requestedBy: { name: contains } },
        ],
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.paymentCorrection.findMany({
        where,
        include,
        orderBy: [{ createdAt: order }, { id: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.paymentCorrection.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(
    scope: BranchScope,
    id: string,
  ): Promise<PaymentCorrectionDto> {
    return toDto(await this.load(scope, id));
  }

  /** Books it when the day is open, else asks for approval. */
  async correct(
    user: AuthenticatedUser,
    scope: BranchScope,
    targetId: string,
    dto: CorrectPaymentDto,
  ): Promise<PaymentCorrectionDto> {
    const target = await this.targets.find(scope, targetId);
    checkRight(user, target.direction);
    const reason = dto.reason ?? null;
    const paid = new Decimal(dto.paidAmount);
    const methodId = dto.paymentMethodId ?? target.paymentMethodId;
    if (paid.eq(target.paid) && methodId === target.paymentMethodId) {
      throw new BadRequestException(
        'It already has this payment method and amount.',
      );
    }
    const locked = await lockedThrough(this.prisma, target.branchId);
    const needsApproval = locked !== null && target.date <= locked;
    const data = {
      branchId: target.branchId,
      targetId,
      documentType: target.document.type,
      documentId: target.document.id,
      documentNumber: target.document.number,
      date: target.date,
      oldPaymentId: target.paymentId,
      oldMethodId: target.paymentMethodId,
      oldPaidAmount: target.paid.toFixed(4),
      newMethodId: moneyOf(target, paid).isZero() ? null : methodId,
      newPaidAmount: paid.toFixed(4),
      reason,
      needsApproval,
      requestedById: user.id,
    };

    if (!needsApproval) {
      if (!hasPermission(user, 'payments:void')) {
        throw new ForbiddenException(
          'You may not correct payments (needs payments:void).',
        );
      }
      const to = await this.money(target, paid, methodId, reason, target.date);
      const { saved, paymentId } = await this.prisma.$transaction(
        async (tx) => {
          const recorded = await target.correct(tx, user, to);
          const row = await tx.paymentCorrection.create({
            data: {
              ...data,
              status: ReviewStatus.APPROVED,
              bookedOn: target.date,
            },
            include,
          });
          await this.record(tx, AuditAction.CREATED, null, row);
          return { saved: row, paymentId: recorded };
        },
      );
      await this.announce(target, paymentId);
      return toDto(saved);
    }

    if (!reason) {
      throw new BadRequestException(
        `The books are closed up to ${toCalendarDate(locked)}: give the reason, and someone will approve it.`,
      );
    }
    const today = await this.accounting.today();
    // Tried out on the first open day, so nobody approves what cannot be.
    const openDay = new Date(Math.max(+today, +locked + DAY_MS));
    await this.tryOut(
      user,
      target,
      await this.money(target, paid, methodId, reason, openDay),
    );
    const saved = await this.prisma.$transaction(async (tx) => {
      const key = `payment-correction:${target.paymentId ?? target.document.id}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
      const waiting = await tx.paymentCorrection.findFirst({
        where: {
          status: ReviewStatus.PENDING,
          oldPaymentId: target.paymentId,
          documentId: target.document.id,
        },
      });
      if (waiting) {
        throw new ConflictException(
          `A correction of ${target.document.number} is already waiting for approval.`,
        );
      }
      const row = await tx.paymentCorrection.create({ data, include });
      await this.record(tx, AuditAction.CREATED, null, row);
      return row;
    });
    this.events.emit(PAYMENT_CORRECTION_REQUESTED_EVENT, {
      correctionId: saved.id,
      branchId: saved.branchId,
      documentNumber: saved.documentNumber,
      date: toCalendarDate(saved.date),
      requestedById: user.id,
      requestedBy: saved.requestedBy!.name,
      reason,
    } satisfies PaymentCorrectionRequestedEvent);
    return toDto(saved);
  }

  /** Books it today. */
  async approve(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    comment: string | null,
  ): Promise<PaymentCorrectionDto> {
    const current = await this.load(scope, id);
    this.assertDecidable(user, current);
    const changed = new ConflictException(
      `The payment of ${current.documentNumber} has changed since this was asked for. Reject it and ask again.`,
    );
    const target = await this.targets
      .find(scope, current.targetId)
      .catch((err: unknown) => {
        // Voided, deleted, or paid a second time meanwhile.
        if (
          err instanceof NotFoundException ||
          err instanceof ConflictException
        ) {
          throw changed;
        }
        throw err;
      });
    if (
      target.paymentId !== current.oldPaymentId ||
      target.paymentMethodId !== current.oldMethodId ||
      !target.paid.eq(current.oldPaidAmount.toString())
    ) {
      throw changed;
    }
    const today = await this.accounting.today();
    const to = await this.money(
      target,
      new Decimal(current.newPaidAmount.toString()),
      current.newMethodId,
      current.reason,
      today,
    );
    const { saved, paymentId } = await this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, id);
      this.assertDecidable(user, before);
      const recorded = await target.correct(tx, user, to);
      const row = await this.decide(tx, user, before, {
        status: ReviewStatus.APPROVED,
        comment,
        bookedOn: today,
      });
      return { saved: row, paymentId: recorded };
    });
    await this.announce(target, paymentId);
    this.reviewed(user, saved);
    return toDto(saved);
  }

  async reject(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    comment: string | null,
  ): Promise<PaymentCorrectionDto> {
    this.assertDecidable(user, await this.load(scope, id));
    const saved = await this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, id);
      this.assertDecidable(user, before);
      return this.decide(tx, user, before, {
        status: ReviewStatus.REJECTED,
        comment,
      });
    });
    this.reviewed(user, saved);
    return toDto(saved);
  }

  // --------------------------------------------------------------- helpers

  /** The money as it should be, its method checked. */
  private async money(
    target: CorrectionTarget,
    paid: Decimal,
    methodId: string | null,
    reason: string | null,
    date: Date,
  ): Promise<MoneyCorrection> {
    const amount = moneyOf(target, paid);
    if (amount.isNegative()) {
      throw new BadRequestException(
        `${moneyText(target.other)} of ${target.document.number} was settled with returned goods or an advance, so paidAmount cannot be less.`,
      );
    }
    if (
      target.paymentId === null &&
      !target.paymentMethodId &&
      amount.isZero()
    ) {
      throw new BadRequestException('Nothing was paid, so nothing changes.');
    }
    const note = `Correction of ${target.voids?.number ?? target.document.number}${reason ? `: ${reason}` : ''}`;
    if (amount.isZero()) return { amount, method: null, date, note };
    if (!methodId) {
      throw new BadRequestException('Send paymentMethodId: how was it paid?');
    }
    // The one it has may be closed by now; money can still stay in it.
    const method = await this.prisma.paymentMethod.findFirst({
      where: {
        id: methodId,
        ...(methodId !== target.paymentMethodId && {
          isActive: true,
          ...usableIn(target.branchId),
        }),
      },
      select: { id: true, directorId: true },
    });
    if (!method) {
      throw new BadRequestException(
        'The payment method is not active or not used in this branch.',
      );
    }
    return { amount, method, date, note };
  }

  private async tryOut(
    user: AuthenticatedUser,
    target: CorrectionTarget,
    to: MoneyCorrection,
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await target.correct(tx, user, to);
        throw new TrialOver();
      });
    } catch (err) {
      if (!(err instanceof TrialOver)) throw err;
    }
  }

  private assertDecidable(user: AuthenticatedUser, row: Row): void {
    if (row.status !== ReviewStatus.PENDING) {
      throw new ConflictException('This correction has been decided already.');
    }
    if (row.requestedById === user.id) {
      throw new ForbiddenException(
        'You asked for this correction, so someone else has to decide.',
      );
    }
  }

  private async decide(
    tx: Tx,
    user: AuthenticatedUser,
    before: Row,
    data: Prisma.PaymentCorrectionUncheckedUpdateInput,
  ): Promise<Row> {
    const saved = await tx.paymentCorrection.update({
      where: { id: before.id },
      data: { ...data, reviewedById: user.id, reviewedAt: new Date() },
      include,
    });
    await this.record(tx, AuditAction.UPDATED, before, saved);
    return saved;
  }

  private async lock(tx: Tx, id: string): Promise<Row> {
    await tx.$queryRaw`SELECT id FROM payment_corrections WHERE id = ${id} FOR UPDATE`;
    return tx.paymentCorrection.findUniqueOrThrow({ where: { id }, include });
  }

  private async load(scope: BranchScope, id: string): Promise<Row> {
    const row = await this.prisma.paymentCorrection.findUnique({
      where: { id },
      include,
    });
    if (!row || !scope.canAccess(row.branchId)) {
      throw new NotFoundException('Payment correction not found.');
    }
    return row;
  }

  private async announce(
    target: CorrectionTarget,
    paymentId: string | null,
  ): Promise<void> {
    if (target.voids) this.payments.announceVoided(target.voids);
    if (paymentId) await this.payments.announceCreated(paymentId);
  }

  private reviewed(user: AuthenticatedUser, row: Row): void {
    this.events.emit(PAYMENT_CORRECTION_REVIEWED_EVENT, {
      correctionId: row.id,
      documentNumber: row.documentNumber,
      date: toCalendarDate(row.date),
      status: row.status,
      comment: row.comment,
      userIds: [row.requestedById, user.id].filter((id) => id !== null),
    } satisfies PaymentCorrectionReviewedEvent);
  }

  private record(
    tx: Tx,
    action: AuditAction,
    before: Row | null,
    after: Row,
  ): Promise<void> {
    return this.audit.record(
      {
        entityType: AuditEntity.PaymentCorrection,
        entityId: after.id,
        entityLabel: `${after.documentNumber} ${toCalendarDate(after.date)}`,
        action,
        ...(before && { before: snapshot(before) }),
        after: snapshot(after),
      },
      tx,
    );
  }
}

/** What moves as money for the document to be paid this much. */
const moneyOf = (target: CorrectionTarget, paid: Decimal) =>
  paid.minus(target.other);

function checkRight(
  user: AuthenticatedUser,
  direction: PaymentDirection,
): void {
  const permission =
    direction === PaymentDirection.IN ? 'payments:receive' : 'payments:send';
  if (!hasPermission(user, permission)) {
    throw new ForbiddenException(
      `You may not correct this payment (needs ${permission}).`,
    );
  }
}

const toDto = (row: Row): PaymentCorrectionDto => ({
  id: row.id,
  status: row.status,
  needsApproval: row.needsApproval,
  branch: row.branch,
  document: {
    type: row.documentType,
    id: row.documentId,
    number: row.documentNumber,
  },
  date: toCalendarDate(row.date),
  old: {
    paymentMethod: row.oldMethod,
    paidAmount: moneyText(row.oldPaidAmount)!,
  },
  new: {
    paymentMethod: row.newMethod,
    paidAmount: moneyText(row.newPaidAmount)!,
  },
  reason: row.reason,
  requestedBy: row.requestedBy,
  createdAt: row.createdAt,
  reviewedBy: row.reviewedBy,
  reviewedAt: row.reviewedAt,
  comment: row.comment,
  bookedOn: row.bookedOn && toCalendarDate(row.bookedOn),
});

const snapshot = (row: Row): AuditSnapshot => ({
  status: row.status,
  document: row.documentNumber,
  date: toCalendarDate(row.date),
  oldPaymentMethod: row.oldMethod?.name ?? null,
  oldPaidAmount: moneyText(row.oldPaidAmount),
  newPaymentMethod: row.newMethod?.name ?? null,
  newPaidAmount: moneyText(row.newPaidAmount),
  reason: row.reason,
  comment: row.comment,
  bookedOn: row.bookedOn && toCalendarDate(row.bookedOn),
});
