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
  DocumentType,
  PaymentDirection,
  PaymentKind,
  PaymentStatus,
  type Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { hasPermission } from '../../../common/authorization/can-grant.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { DocumentSequenceService } from '../../document-sequences/document-sequence.service.js';
import { usableIn } from '../../payment-methods/payment-methods.service.js';
import { AccountingEvent, type PaymentEvent } from '../accounting.events.js';
import {
  branchRefSelect,
  contactRefSelect,
  paymentMethodRefSelect,
  userRefSelect,
} from '../dto/common.dto.js';
import type {
  CreateAdvanceDto,
  CreatePaymentDto,
  PaymentDetailDto,
  PaymentDto,
  PaymentListQueryDto,
  VoidPaymentDto,
} from '../dto/payment.dto.js';
import {
  type AllocationPlan,
  dueOf,
  type OpenDocument,
  planAllocation,
  sum,
} from '../ledger/allocation.js';
import { JournalSource, paymentSource } from '../ledger/journal-sources.js';
import { paymentLines } from '../ledger/posting-rules.js';
import { PostingService } from '../ledger/posting.service.js';
import {
  paymentStatusFor,
  SettlementRegistry,
  sideOf,
} from '../settlement/settlement.registry.js';
import { AccountingSupport } from './accounting-support.js';
import { advanceBalance, lockContact } from './contact-accounts.js';

type Tx = Prisma.TransactionClient;

const listInclude = {
  branch: { select: branchRefSelect },
  contact: { select: contactRefSelect },
  paymentMethod: { select: paymentMethodRefSelect },
  createdBy: { select: userRefSelect },
  voidedBy: { select: userRefSelect },
  allocations: { orderBy: { sortOrder: 'asc' } },
} satisfies Prisma.PaymentInclude;

const detailInclude = {
  ...listInclude,
  journalEntry: { select: { id: true, number: true } },
  voidEntry: { select: { id: true, number: true } },
} satisfies Prisma.PaymentInclude;

type ListRow = Prisma.PaymentGetPayload<{ include: typeof listInclude }>;
export type PaymentRow = Prisma.PaymentGetPayload<{
  include: typeof detailInclude;
}>;

const SERIES: Record<PaymentKind, Record<PaymentDirection, DocumentType>> = {
  PAYMENT: {
    IN: DocumentType.CUSTOMER_PAYMENT,
    OUT: DocumentType.SUPPLIER_PAYMENT,
  },
  ADVANCE: {
    IN: DocumentType.CUSTOMER_ADVANCE,
    OUT: DocumentType.SUPPLIER_ADVANCE,
  },
};

const WORDS: Record<PaymentDirection, { verb: string; role: string }> = {
  IN: { verb: 'received from', role: 'customer' },
  OUT: { verb: 'paid to', role: 'supplier' },
};

export interface MoneyMove {
  direction: PaymentDirection;
  contactId: string;
  paymentMethodId: string | null;
  amount: string;
  date?: string;
  note?: string | null;
}

/** A payment checked and ready to record. */
export interface PreparedMove {
  input: MoneyMove;
  branchId: string;
  amount: Decimal;
  contact: { id: string; name: string };
  method: { id: string; directorId: string | null } | null;
  date: Date;
}

/** What a payment should have been. */
export interface MoneyCorrection {
  /** 0: no money moved after all. */
  amount: Decimal;
  method: { id: string; directorId: string | null } | null;
  /** The day it is booked on. */
  date: Date;
  note: string;
}

const corrected = (
  direction: PaymentDirection,
  branchId: string,
  contact: { id: string; name: string },
  { amount, method, date, note }: MoneyCorrection,
): PreparedMove => ({
  input: {
    direction,
    contactId: contact.id,
    paymentMethodId: method?.id ?? null,
    amount: amount.toFixed(4),
    note,
  },
  branchId,
  amount,
  contact,
  method,
  date,
});

/** The number series a payment in each direction may use. */
export const PAYMENT_SERIES: Record<PaymentDirection, DocumentType[]> = {
  IN: [SERIES.PAYMENT.IN, SERIES.ADVANCE.IN],
  OUT: [SERIES.PAYMENT.OUT, SERIES.ADVANCE.OUT],
};

/**
 * Money from customers and to suppliers (Laravel customers-payment,
 * supplier-payment-send, advance-credit/store, payment-history).
 *
 * A payment uses the contact's advance in the branch first, then the new
 * money, to pay due documents oldest first (or the ones chosen); what is
 * left becomes an advance. Voiding posts the reversing entry and makes what
 * it paid due again; nothing is deleted.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequenceService,
    private readonly posting: PostingService,
    private readonly settlements: SettlementRegistry,
    private readonly support: AccountingSupport,
    private readonly events: EventEmitter2,
  ) {}

  async list(
    scope: BranchScope,
    query: PaymentListQueryDto,
  ): Promise<PaginatedResult<PaymentDto>> {
    const branches = this.support.branches(scope, query.branchId);
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const contains = (value: string) =>
      ({ contains: value, mode: 'insensitive' }) as const;
    const where: Prisma.PaymentWhereInput = {
      ...AccountingSupport.where(branches),
      direction: query.direction,
      kind: query.kind,
      status: query.status,
      contactId: query.contactId,
      paymentMethodId: query.paymentMethodId,
      date: { gte: from ?? undefined, lte: to ?? undefined },
      ...((query.documentId || query.documentType) && {
        allocations: {
          some: {
            documentId: query.documentId,
            documentType: query.documentType,
          },
        },
      }),
      ...(search && {
        OR: [
          { number: contains(search) },
          { note: contains(search) },
          { contact: { name: contains(search) } },
          { contact: { businessName: contains(search) } },
          { contact: { phone: { contains: search } } },
          { allocations: { some: { documentNumber: contains(search) } } },
        ],
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: listInclude,
        orderBy: [{ date: order }, { createdAt: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.payment.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(scope: BranchScope, id: string): Promise<PaymentDetailDto> {
    return toDetail(await this.load(scope, id));
  }

  /** The payment with everything its voucher shows, if the user may see it. */
  async load(scope: BranchScope, id: string): Promise<PaymentRow> {
    const row = await this.row(id);
    if (!row || !scope.canAccess(row.branchId)) {
      throw new NotFoundException('Payment not found.');
    }
    return row;
  }

  /** The payment without access checks (document workers check in prepare). */
  row(id: string): Promise<PaymentRow | null> {
    return this.prisma.payment.findUnique({
      where: { id },
      include: detailInclude,
    });
  }

  /** Collect from a customer (IN) or pay a supplier (OUT). */
  async create(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreatePaymentDto,
  ): Promise<PaymentDetailDto> {
    return this.move(user, scope, dto, (tx, branchId, advance) =>
      this.plan(tx, dto, branchId, advance),
    );
  }

  /**
   * An advance recorded directly (Laravel advance-credit/store): kept as
   * the contact's advance, nothing is paid with it now.
   */
  async createAdvance(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateAdvanceDto,
  ): Promise<PaymentDetailDto> {
    const move: MoneyMove = {
      contactId: dto.contactId,
      amount: dto.amount,
      date: dto.date,
      note: dto.note,
      direction:
        dto.type === 'RECEIVABLE' ? PaymentDirection.IN : PaymentDirection.OUT,
      paymentMethodId: dto.paymentMethodId ?? null,
    };
    return this.move(user, scope, move, () => {
      const amount = new Decimal(dto.amount);
      return Promise.resolve({
        allocations: [],
        settled: new Decimal(0),
        advanceUsed: new Decimal(0),
        advanceCreated: amount,
      });
    });
  }

  async void(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: VoidPaymentDto,
  ): Promise<PaymentDetailDto> {
    const current = await this.load(scope, id);
    const today = await this.support.today();
    const date = today < current.date ? current.date : today;

    await this.prisma.$transaction(async (tx) => {
      await lockContact(tx, current.contactId, current.branchId);
      await this.voidIn(tx, user.id, current, date, dto.reason ?? null);
    });
    this.announce(AccountingEvent.PaymentVoided, current);
    return this.findById(scope, id);
  }

  /** The caller holds the contact's lock. */
  private async voidIn(
    tx: Tx,
    userId: string,
    current: PaymentRow,
    date: Date,
    reason: string | null,
  ): Promise<void> {
    const [locked] = await tx.$queryRaw<{ status: PaymentStatus }[]>`
      SELECT status FROM payments WHERE id = ${current.id} FOR UPDATE`;
    if (!locked) throw new NotFoundException('Payment not found.');
    if (locked.status !== PaymentStatus.POSTED) {
      throw new ConflictException(`${current.number} is already voided.`);
    }
    const created = new Decimal(current.advanceCreated.toString());
    if (created.gt(0)) {
      const left = await advanceBalance(
        tx,
        current.contactId,
        current.branchId,
        current.direction,
      );
      if (left.lt(created)) {
        throw new ConflictException(
          `${current.number} left an advance of ${created.toFixed(2)}, and only ${left.toFixed(2)} of the contact's advance is unused now: later payments used it. Void those first.`,
        );
      }
    }
    const reversal = await this.posting.reverse(tx, current.journalEntryId, {
      date,
      sourceType: JournalSource.PaymentVoid,
      sourceId: current.id,
      reference: current.number,
      memo: reason
        ? `Void of ${current.number}: ${reason}`
        : `Void of ${current.number}`,
      userId,
    });
    await this.unsettle(tx, current);
    const saved = await tx.payment.update({
      where: { id: current.id },
      data: {
        status: PaymentStatus.VOIDED,
        voidEntryId: reversal.id,
        voidedById: userId,
        voidedAt: new Date(),
        voidReason: reason,
      },
      include: detailInclude,
    });
    await this.audit.record(
      {
        entityType: AuditEntity.Payment,
        entityId: current.id,
        entityLabel: current.number,
        action: AuditAction.UPDATED,
        before: snapshot(current),
        after: snapshot(saved),
      },
      tx,
    );
  }

  /**
   * Voids a payment and records it again with another method or amount, both
   * on `date`. It keeps paying the same documents; null when nothing is left
   * to pay. The caller checked the user's rights, and announces it.
   */
  async correctIn(
    tx: Tx,
    user: AuthenticatedUser,
    current: PaymentRow,
    to: MoneyCorrection,
  ): Promise<string | null> {
    await lockContact(tx, current.contactId, current.branchId);
    await this.sequences.lock(tx, PAYMENT_SERIES[current.direction]);
    await this.voidIn(tx, user.id, current, to.date, to.note);
    if (to.amount.isZero()) return null;
    return this.record(
      tx,
      user,
      corrected(current.direction, current.branchId, current.contact, to),
      () => this.planAgain(tx, current, to.amount),
    );
  }

  /** Records a payment of one document that had none; as `correctIn()`. */
  async payDocumentIn(
    tx: Tx,
    user: AuthenticatedUser,
    document: {
      type: string;
      id: string;
      direction: PaymentDirection;
      branchId: string;
      contact: { id: string; name: string };
    },
    to: MoneyCorrection,
  ): Promise<string> {
    const { direction, branchId, contact } = document;
    await lockContact(tx, contact.id, branchId);
    await this.sequences.lock(tx, PAYMENT_SERIES[direction]);
    return this.record(
      tx,
      user,
      corrected(direction, branchId, contact, to),
      async () => {
        const [open] = await this.settlements
          .get(document.type)!
          .lock(tx, [document.id]);
        if (!open) throw new NotFoundException('Document not found.');
        const due = dueOf(open);
        if (to.amount.gt(due)) {
          throw new BadRequestException(
            `${open.number} has ${due.toFixed(2)} due; ${to.amount.toFixed(2)} is more.`,
          );
        }
        return {
          allocations: [{ document: open, amount: to.amount }],
          settled: to.amount,
          advanceUsed: new Decimal(0),
          advanceCreated: new Decimal(0),
        };
      },
    );
  }

  /**
   * How a corrected amount spreads, once the old payment is voided: what each
   * document had, then the advance it left, then what the documents still
   * owe. More than that is refused, unless the payment left an advance.
   */
  private async planAgain(
    tx: Tx,
    old: PaymentRow,
    amount: Decimal,
  ): Promise<AllocationPlan> {
    const used = new Decimal(old.advanceUsed.toString());
    const kept = new Decimal(old.advanceCreated.toString());
    const documents = new Map<string, OpenDocument>();
    const types = [...new Set(old.allocations.map((a) => a.documentType))];
    for (const type of types.sort((a, b) => a.localeCompare(b))) {
      const ids = old.allocations
        .filter((a) => a.documentType === type)
        .map((a) => a.documentId);
      for (const document of await this.settlements.get(type)!.lock(tx, ids)) {
        documents.set(document.id, document);
      }
    }
    let left = amount.plus(used);
    const allocations = old.allocations.map((a) => {
      const document = documents.get(a.documentId)!;
      const take = Decimal.min(left, a.amount.toString(), dueOf(document));
      left = left.minus(take);
      return { document, amount: take };
    });
    left = left.minus(Decimal.min(left, kept));
    for (const allocation of allocations) {
      const due = dueOf(allocation.document).minus(allocation.amount);
      const more = Decimal.min(left, due);
      allocation.amount = allocation.amount.plus(more);
      left = left.minus(more);
    }
    if (left.gt(0) && kept.isZero() && allocations.length > 0) {
      throw new BadRequestException(
        `${amount.toFixed(2)} is ${left.toFixed(2)} more than what ${allocations.map((a) => a.document.number).join(', ')} can still take.`,
      );
    }
    const settled = sum(allocations.map((a) => a.amount));
    const advanceUsed = Decimal.min(used, settled);
    return {
      allocations: allocations.filter((a) => a.amount.gt(0)),
      settled,
      advanceUsed,
      advanceCreated: amount.plus(advanceUsed).minus(settled),
    };
  }

  /**
   * Checks a payment a document makes as it is saved (a purchase paid at
   * once), before its transaction starts; the document has checked the
   * contact's role. Then call `createIn()`, and
   * `announceCreated()` after the commit.
   */
  prepare(
    user: AuthenticatedUser,
    branchId: string,
    input: MoneyMove,
  ): Promise<PreparedMove> {
    return this.check(user, branchId, input, false);
  }

  /**
   * Records a prepared payment, all of it towards one document. The caller
   * holds the contact's lock, and locked the payment number series first
   * (`PAYMENT_SERIES`).
   */
  createIn(
    tx: Tx,
    user: AuthenticatedUser,
    prepared: PreparedMove,
    document: { documentType: string; documentId: string },
  ): Promise<string> {
    const { direction, contactId, paymentMethodId, amount } = prepared.input;
    return this.record(tx, user, prepared, (advance) =>
      this.plan(
        tx,
        {
          direction,
          contactId,
          paymentMethodId: paymentMethodId!,
          amount,
          allocations: [{ ...document, amount }],
        },
        prepared.branchId,
        advance,
      ),
    );
  }

  announceVoided(payment: PaymentRow): void {
    this.announce(AccountingEvent.PaymentVoided, payment);
  }

  async announceCreated(id: string): Promise<void> {
    const row = await this.row(id);
    if (row) this.announce(AccountingEvent.PaymentPosted, row);
  }

  /** What every payment and advance goes through. */
  private async move(
    user: AuthenticatedUser,
    scope: BranchScope,
    input: MoneyMove,
    plan: (
      tx: Tx,
      branchId: string,
      advance: Decimal,
    ) => Promise<AllocationPlan>,
  ): Promise<PaymentDetailDto> {
    const branchId = scope.require();
    const prepared = await this.check(user, branchId, input);
    const id = await this.prisma.$transaction(async (tx) => {
      await lockContact(tx, input.contactId, branchId);
      return this.record(tx, user, prepared, (advance) =>
        plan(tx, branchId, advance),
      );
    });
    const created = await this.load(scope, id);
    this.announce(AccountingEvent.PaymentPosted, created);
    return toDetail(created);
  }

  private async check(
    user: AuthenticatedUser,
    branchId: string,
    input: MoneyMove,
    checkRole = true,
  ): Promise<PreparedMove> {
    this.checkRight(user, input.direction);
    const amount = new Decimal(input.amount);
    if (amount.lte(0)) {
      throw new BadRequestException('amount must be above 0.');
    }
    const contact = await this.support.contact(input.contactId);
    const { role } = WORDS[input.direction];
    const fits =
      input.direction === PaymentDirection.IN
        ? contact.isCustomer
        : contact.isSupplier || contact.isUsedSeller;
    if (checkRole && !fits) {
      throw new BadRequestException(`${contact.name} is not a ${role}.`);
    }
    const method = input.paymentMethodId
      ? await this.method(input.paymentMethodId, branchId)
      : null;
    const date = await this.support.documentDate(input.date);
    return { input, branchId, amount, contact, method, date };
  }

  private async record(
    tx: Tx,
    user: AuthenticatedUser,
    { input, branchId, amount, contact, method, date }: PreparedMove,
    plan: (advance: Decimal) => Promise<AllocationPlan>,
  ): Promise<string> {
    const advance = await advanceBalance(
      tx,
      contact.id,
      branchId,
      input.direction,
    );
    const planned = await plan(advance);
    // Laravel: an advance when none of the new money paid a document.
    const kind = planned.settled.minus(planned.advanceUsed).gt(0)
      ? PaymentKind.PAYMENT
      : PaymentKind.ADVANCE;
    const { value, number } = await this.sequences.next(
      tx,
      SERIES[kind][input.direction],
    );
    const entry = await this.posting.post(tx, {
      branchId,
      date,
      sourceType: paymentSource(kind, input.direction),
      reference: number,
      memo: [
        `${kind === PaymentKind.ADVANCE ? 'Advance' : 'Payment'} ${WORDS[input.direction].verb} ${contact.name}`,
        input.note,
      ]
        .filter(Boolean)
        .join(': '),
      userId: user.id,
      lines: paymentLines({
        direction: input.direction,
        contactId: contact.id,
        money: method ? await this.posting.moneyAccount(tx, method) : null,
        paymentMethodId: method?.id ?? null,
        amount,
        settled: planned.settled,
        advanceUsed: planned.advanceUsed,
        advanceCreated: planned.advanceCreated,
      }),
    });
    const saved = await tx.payment.create({
      data: {
        number,
        numberValue: value,
        kind,
        direction: input.direction,
        branchId,
        contactId: contact.id,
        paymentMethodId: method?.id ?? null,
        date,
        amount: amount.toFixed(4),
        advanceUsed: planned.advanceUsed.toFixed(4),
        advanceCreated: planned.advanceCreated.toFixed(4),
        note: input.note ?? null,
        journalEntryId: entry.id,
        createdById: user.id,
        allocations: {
          create: planned.allocations.map((a, index) => ({
            documentType: a.document.type,
            documentId: a.document.id,
            documentNumber: a.document.number,
            amount: a.amount.toFixed(4),
            sortOrder: index + 1,
          })),
        },
      },
      include: detailInclude,
    });
    await tx.journalEntry.update({
      where: { id: entry.id },
      data: { sourceId: saved.id },
    });
    for (const { document, amount: paid } of planned.allocations) {
      const total = document.paid.plus(paid);
      await this.settlements
        .get(document.type)!
        .setPaid(
          tx,
          document.id,
          total,
          paymentStatusFor(document.total, total),
        );
    }
    await this.audit.record(
      {
        entityType: AuditEntity.Payment,
        entityId: saved.id,
        entityLabel: saved.number,
        action: AuditAction.CREATED,
        after: snapshot(saved),
      },
      tx,
    );
    return saved.id;
  }

  /** The contact's open documents (locked) and how the money spreads over them. */
  private async plan(
    tx: Tx,
    dto: CreatePaymentDto,
    branchId: string,
    advance: Decimal,
  ): Promise<AllocationPlan> {
    const documents: OpenDocument[] = [];
    for (const source of this.settlements.forSide(sideOf(dto.direction))) {
      documents.push(...(await source.lockOpen(tx, dto.contactId, branchId)));
    }
    return planAllocation({
      amount: new Decimal(dto.amount),
      advance,
      documents,
      requested: dto.allocations?.map((a) => ({
        documentType: a.documentType,
        documentId: a.documentId,
        amount: new Decimal(a.amount),
      })),
    });
  }

  /** Takes a voided payment's allocations back off its documents. */
  private async unsettle(tx: Tx, payment: PaymentRow): Promise<void> {
    const byType = new Map<string, PaymentRow['allocations']>();
    for (const allocation of payment.allocations) {
      byType.set(allocation.documentType, [
        ...(byType.get(allocation.documentType) ?? []),
        allocation,
      ]);
    }
    for (const type of [...byType.keys()].sort((a, b) => a.localeCompare(b))) {
      const allocations = byType.get(type)!;
      const source = this.settlements.get(type);
      if (!source) {
        throw new ConflictException(
          `${payment.number} paid ${type} documents, which cannot be updated now.`,
        );
      }
      const locked = await source.lock(
        tx,
        allocations.map((a) => a.documentId),
      );
      const byId = new Map(locked.map((d) => [d.id, d]));
      for (const allocation of allocations) {
        const document = byId.get(allocation.documentId);
        if (!document) {
          throw new ConflictException(
            `${allocation.documentNumber}, paid by ${payment.number}, no longer exists.`,
          );
        }
        const paid = Decimal.max(
          0,
          document.paid.minus(allocation.amount.toString()),
        );
        await source.setPaid(
          tx,
          document.id,
          paid,
          paymentStatusFor(document.total, paid),
        );
      }
    }
  }

  private checkRight(user: AuthenticatedUser, direction: PaymentDirection) {
    const permission =
      direction === PaymentDirection.IN ? 'payments:receive' : 'payments:send';
    const action =
      direction === PaymentDirection.IN
        ? 'collect money from customers'
        : 'pay suppliers';
    if (!hasPermission(user, permission)) {
      throw new ForbiddenException(
        `You may not ${action} (needs ${permission}).`,
      );
    }
  }

  private async method(id: string, branchId: string) {
    const method = await this.prisma.paymentMethod.findFirst({
      where: { id, isActive: true, ...usableIn(branchId) },
      select: { id: true, name: true, directorId: true },
    });
    if (!method) {
      throw new BadRequestException(
        'The payment method is not active or not used in this branch.',
      );
    }
    return method;
  }

  private announce(event: string, payment: PaymentRow): void {
    this.events.emit(event, {
      paymentId: payment.id,
      branchId: payment.branchId,
      contactId: payment.contactId,
      direction: payment.direction,
      paymentMethodId: payment.paymentMethodId,
    } satisfies PaymentEvent);
  }
}

const settledOf = (row: {
  amount: Prisma.Decimal;
  advanceUsed: Prisma.Decimal;
  advanceCreated: Prisma.Decimal;
}) =>
  new Decimal(row.amount.toString())
    .plus(row.advanceUsed.toString())
    .minus(row.advanceCreated.toString());

function toDto(row: ListRow | PaymentRow): Plain<PaymentDto> {
  return {
    id: row.id,
    number: row.number,
    kind: row.kind,
    direction: row.direction,
    status: row.status,
    date: toCalendarDate(row.date),
    branch: row.branch,
    contact: row.contact,
    paymentMethod: row.paymentMethod,
    amount: moneyText(row.amount)!,
    advanceUsed: moneyText(row.advanceUsed)!,
    settled: moneyText(settledOf(row))!,
    advanceCreated: moneyText(row.advanceCreated)!,
    allocations: row.allocations.map((a) => ({
      documentType: a.documentType,
      documentId: a.documentId,
      documentNumber: a.documentNumber,
      amount: moneyText(a.amount)!,
    })),
    note: row.note,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    voidedBy: row.voidedBy,
    voidedAt: row.voidedAt,
    voidReason: row.voidReason,
  };
}

function toDetail(row: PaymentRow): PaymentDetailDto {
  return {
    ...toDto(row),
    journalEntry: row.journalEntry,
    voidEntry: row.voidEntry,
  };
}

function snapshot(row: PaymentRow): AuditSnapshot {
  return {
    number: row.number,
    kind: row.kind,
    direction: row.direction,
    status: row.status,
    date: toCalendarDate(row.date),
    branch: row.branch.code,
    contact: `${row.contact.name} (${row.contact.phone})`,
    paymentMethod: row.paymentMethod?.name ?? null,
    amount: moneyText(row.amount),
    advanceUsed: moneyText(row.advanceUsed),
    advanceCreated: moneyText(row.advanceCreated),
    allocations: row.allocations.map(
      (a) => `${a.documentNumber}: ${moneyText(a.amount)}`,
    ),
    note: row.note,
    voidReason: row.voidReason,
  };
}
