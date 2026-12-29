import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
  ForbiddenException,
} from '@nestjs/common';
import {
  AuditAction,
  type DocPaymentStatus,
  FilePurpose,
  MoneyEntryKind,
  type MoneyEntryPayment,
  PaymentDirection,
  PaymentStatus,
  Prisma,
  SystemAccount,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  branchRefSelect,
  contactRefSelect,
  paymentMethodRefSelect,
  userRefSelect,
} from '../../accounting/dto/common.dto.js';
import type { OpenDocument } from '../../accounting/ledger/allocation.js';
import { directorAccountId } from '../../accounting/ledger/chart.js';
import { JournalSource } from '../../accounting/ledger/journal-sources.js';
import type { AccountRef } from '../../accounting/ledger/posting-rules.js';
import {
  entryDate,
  PostingService,
} from '../../accounting/ledger/posting.service.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import { lockContact } from '../../accounting/services/contact-accounts.js';
import {
  type MoneyCorrection,
  PAYMENT_SERIES,
  PaymentsService,
} from '../../accounting/services/payments.service.js';
import {
  paymentStatusFor,
  SettlementRegistry,
  type SettlementSource,
} from '../../accounting/settlement/settlement.registry.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { BranchScope } from '../../branches/branch-scope.js';
import { DocumentSequenceService } from '../../document-sequences/document-sequence.service.js';
import { fileLinkSelect, FilesService } from '../../files/files.service.js';
import type {
  AttachmentDto,
  CategoryEntryQueryDto,
  ExpenseTransactionDto,
  ExpenseTransactionQueryDto,
  MoneyEntryDetailDto,
  MoneyEntryDto,
  MoneyEntryListDto,
  MoneyEntryPaymentDto,
  PayMoneyEntryDto,
} from '../dto/money-entry.dto.js';
import {
  type CategoryKind,
  expensePaymentLines,
  KIND_RULES,
  moneyEntryLines,
} from '../money-entry-rules.js';
import { FinanceSupport, positive } from './finance-support.js';

type Tx = Prisma.TransactionClient;

const include = {
  branch: { select: branchRefSelect },
  account: { select: { id: true, code: true, name: true } },
  director: { select: userRefSelect },
  contact: { select: contactRefSelect },
  paymentMethod: { select: paymentMethodRefSelect },
  journalEntry: { select: { id: true, number: true } },
  createdBy: { select: userRefSelect },
  _count: { select: { attachments: true } },
} satisfies Prisma.MoneyEntryInclude;

const attachmentInclude = {
  file: { select: { ...fileLinkSelect, size: true } },
} satisfies Prisma.MoneyEntryAttachmentInclude;

export type MoneyEntryRow = Prisma.MoneyEntryGetPayload<{
  include: typeof include;
}>;
type AttachmentRow = Prisma.MoneyEntryAttachmentGetPayload<{
  include: typeof attachmentInclude;
}>;

/** What creating and editing take, whatever the kind. */
export interface MoneyEntryInput {
  /** Edits only: the branch it moves to. */
  branchId?: string;
  title: string;
  amount: string;
  date?: string;
  note?: string | null;
  categoryId?: string;
  directorId?: string;
  contactId?: string | null;
  paymentMethodId?: string | null;
}

/** An entry's money side, checked, before it is posted. */
interface Draft {
  kind: MoneyEntryKind;
  branchId: string;
  title: string;
  note: string | null;
  date: Date;
  amount: Decimal;
  categoryId: string | null;
  directorId: string | null;
  contactId: string | null;
  method: { id: string; directorId: string | null } | null;
}

const decimal = (value: { toString(): string }) =>
  new Decimal(value.toString());

const CATEGORY_GROUP: Record<CategoryKind, SystemAccount> = {
  EXPENSE: SystemAccount.EXPENSES,
  INCOME: SystemAccount.OTHER_INCOME,
};

const isCategoryKind = (kind: MoneyEntryKind): kind is CategoryKind =>
  kind === MoneyEntryKind.EXPENSE || kind === MoneyEntryKind.INCOME;

/**
 * Expenses, other income, director deposits and withdrawals: one document
 * table, posted to the journal.
 *
 * An edit that changes the money reverses the old entry and posts a new
 * one; deleting reverses it. Both reversals carry the entry's own date, so
 * every day's books agree with the documents listed for it. Once a due
 * entry has payments, its money can't change until they are voided.
 *
 * Locks: the contact first (as payments do), then the entry's row.
 */
@Injectable()
export class MoneyEntriesService implements OnModuleInit {
  private readonly logger = new Logger(MoneyEntriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequenceService,
    private readonly posting: PostingService,
    private readonly settlements: SettlementRegistry,
    private readonly payments: PaymentsService,
    private readonly accounting: AccountingSupport,
    private readonly finance: FinanceSupport,
    private readonly files: FilesService,
  ) {}

  /** Contacts' payments settle due expenses and income. */
  onModuleInit(): void {
    this.settlements.register(
      settlementSource(MoneyEntryKind.EXPENSE, 'PAYABLE', 'expense'),
      settlementSource(MoneyEntryKind.INCOME, 'RECEIVABLE', 'income'),
    );
  }

  // ------------------------------------------------------------------ reads

  async list(
    scope: BranchScope,
    kind: CategoryKind,
    query: CategoryEntryQueryDto,
  ): Promise<MoneyEntryListDto> {
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const contains = (value: string) =>
      ({ contains: value, mode: 'insensitive' }) as const;
    const where: Prisma.MoneyEntryWhereInput = {
      ...AccountingSupport.where(
        this.accounting.branches(scope, query.branchId),
      ),
      kind,
      deletedAt: null,
      accountId: query.categoryId,
      paymentMethodId: query.paymentMethodId,
      contactId: query.contactId,
      createdById: query.createdById,
      paymentStatus: query.paymentStatus,
      date: { gte: from ?? undefined, lte: to ?? undefined },
      ...(search && {
        OR: [
          { number: contains(search) },
          { title: contains(search) },
          { note: contains(search) },
          { contact: { name: contains(search) } },
          ...(/^\d{1,11}(\.\d{1,2})?$/.test(search)
            ? [{ amount: search }]
            : []),
        ],
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, totals] = await Promise.all([
      this.prisma.moneyEntry.findMany({
        where,
        include,
        orderBy: [{ date: order }, { numberValue: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.moneyEntry.aggregate({
        where,
        _count: true,
        _sum: { amount: true, paidAmount: true },
      }),
    ]);
    const amount = decimal(totals._sum.amount ?? 0);
    const paid = decimal(totals._sum.paidAmount ?? 0);
    return {
      ...createPaginatedResult(
        rows.map(toDto),
        totals._count,
        query.page,
        query.limit,
      ),
      totals: {
        amount: amount.toFixed(2),
        paid: paid.toFixed(2),
        due: amount.minus(paid).toFixed(2),
      },
    };
  }

  async findById(
    scope: BranchScope,
    kind: MoneyEntryKind,
    id: string,
  ): Promise<MoneyEntryDetailDto> {
    const row = await this.load(scope, kind, id);
    const [own, allocations, attachments] = await Promise.all([
      this.prisma.moneyEntryPayment.findMany({
        where: { moneyEntryId: id },
        include: {
          paymentMethod: { select: paymentMethodRefSelect },
          journalEntry: { select: { number: true } },
          createdBy: { select: userRefSelect },
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.paymentAllocation.findMany({
        where: { documentType: kind, documentId: id },
        include: {
          payment: {
            include: {
              paymentMethod: { select: paymentMethodRefSelect },
              createdBy: { select: userRefSelect },
            },
          },
        },
        orderBy: { payment: { createdAt: 'asc' } },
      }),
      this.prisma.moneyEntryAttachment.findMany({
        where: { moneyEntryId: id },
        include: attachmentInclude,
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const payments: MoneyEntryPaymentDto[] = [
      ...own.map((p) => ({
        id: p.id,
        byContact: false,
        number: p.journalEntry.number,
        date: toCalendarDate(p.date),
        amount: moneyText(p.amount)!,
        paymentMethod: p.paymentMethod,
        note: p.note,
        status: p.status,
        createdBy: p.createdBy,
      })),
      ...allocations.map(({ payment, amount }) => ({
        id: payment.id,
        byContact: true,
        number: payment.number,
        date: toCalendarDate(payment.date),
        amount: moneyText(amount)!,
        paymentMethod: payment.paymentMethod,
        note: payment.note,
        status: payment.status,
        createdBy: payment.createdBy,
      })),
    ];
    return {
      ...toDto(row),
      journalEntry: row.journalEntry,
      payments,
      attachments: await Promise.all(
        attachments.map((a) => this.toAttachment(a)),
      ),
    };
  }

  /** The entry, if it exists and the user works in its branch; else 404. */
  async load(
    scope: BranchScope,
    kind: MoneyEntryKind,
    id: string,
  ): Promise<MoneyEntryRow> {
    const row = await this.row(kind, id);
    if (!row || !scope.canAccess(row.branchId)) throw notFound(kind);
    return row;
  }

  /** Without access checks (document workers check in prepare). */
  row(
    kind: MoneyEntryKind,
    id: string,
    db: Tx = this.prisma,
  ): Promise<MoneyEntryRow | null> {
    return db.moneyEntry.findFirst({
      where: { id, kind, deletedAt: null },
      include,
    });
  }

  /**
   * Every time money went out for an expense (Laravel expense-transactions):
   * paid when recorded, paid later, or by a payment to the supplier.
   */
  async expenseTransactions(
    scope: BranchScope,
    query: ExpenseTransactionQueryDto,
  ): Promise<PaginatedResult<ExpenseTransactionDto>> {
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const like = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
    const branches = this.accounting.branches(scope, query.branchId);
    const order = Prisma.raw(query.sortOrder === 'asc' ? 'ASC' : 'DESC');
    const source = Prisma.sql`
      FROM (
        SELECT m.id AS "expenseId", m.date, m.amount, m."paymentMethodId", m."createdAt"
        FROM money_entries m WHERE m."paymentMethodId" IS NOT NULL
        UNION ALL
        SELECT p."moneyEntryId", p.date, p.amount, p."paymentMethodId", p."createdAt"
        FROM money_entry_payments p WHERE p.status = 'POSTED'
        UNION ALL
        SELECT a."documentId", p.date, a.amount, p."paymentMethodId", p."createdAt"
        FROM payment_allocations a JOIN payments p ON p.id = a."paymentId"
        WHERE a."documentType" = 'EXPENSE' AND p.status = 'POSTED'
      ) t
      JOIN money_entries e ON e.id = t."expenseId"
      LEFT JOIN payment_methods pm ON pm.id = t."paymentMethodId"
      WHERE e.kind = 'EXPENSE' AND e."deletedAt" IS NULL
        AND ${AccountingSupport.sql(branches, 'e')}
        ${from ? Prisma.sql`AND t.date >= ${from}` : Prisma.empty}
        ${to ? Prisma.sql`AND t.date <= ${to}` : Prisma.empty}
        ${query.paymentMethodId ? Prisma.sql`AND t."paymentMethodId" = ${query.paymentMethodId}` : Prisma.empty}
        ${like ? Prisma.sql`AND (e.number ILIKE ${like} OR e.title ILIKE ${like})` : Prisma.empty}`;
    const [rows, [{ count }]] = await Promise.all([
      this.prisma.$queryRaw<
        {
          expenseId: string;
          number: string;
          title: string;
          total: string;
          due: string;
          paymentStatus: DocPaymentStatus;
          date: Date;
          amount: string;
          paymentMethodId: string | null;
          method: string | null;
        }[]
      >`
        SELECT t."expenseId", e.number, e.title, e.amount::text AS total,
               (e.amount - e."paidAmount")::text AS due, e."paymentStatus",
               t.date, t.amount::text AS amount, t."paymentMethodId", pm.name AS method
        ${source}
        ORDER BY t.date ${order}, t."createdAt" ${order}, t."expenseId"
        LIMIT ${query.limit} OFFSET ${query.skip}`,
      this.prisma.$queryRaw<
        { count: number }[]
      >`SELECT COUNT(*)::int AS count ${source}`,
    ]);
    return createPaginatedResult(
      rows.map((r) => ({
        expenseId: r.expenseId,
        expenseNumber: r.number,
        title: r.title,
        total: moneyText(r.total)!,
        dueAmount: moneyText(r.due)!,
        paymentStatus: r.paymentStatus,
        date: toCalendarDate(r.date),
        amount: moneyText(r.amount)!,
        paymentMethodId: r.paymentMethodId,
        paymentMethod: r.method,
      })),
      count,
      query.page,
      query.limit,
    );
  }

  // ----------------------------------------------------------------- writes

  async create(
    user: AuthenticatedUser,
    scope: BranchScope,
    kind: MoneyEntryKind,
    input: MoneyEntryInput,
  ): Promise<MoneyEntryDetailDto> {
    const draft = await this.draft(kind, scope.require(), input);
    const rule = KIND_RULES[kind];
    const id = await this.prisma.$transaction(async (tx) => {
      if (draft.contactId) {
        await lockContact(tx, draft.contactId, draft.branchId);
      }
      const { value, number } = await this.sequences.next(tx, rule.docType);
      const posted = await this.post(tx, user, draft, number, null);
      const saved = await tx.moneyEntry.create({
        data: {
          ...columns(draft, posted),
          number,
          numberValue: value,
          kind,
          branchId: draft.branchId,
          createdById: user.id,
        },
        include,
      });
      await tx.journalEntry.update({
        where: { id: posted.entryId },
        data: { sourceId: saved.id },
      });
      await this.record(tx, AuditAction.CREATED, null, saved);
      return saved.id;
    });
    return this.findById(scope, kind, id);
  }

  async update(
    user: AuthenticatedUser,
    scope: BranchScope,
    kind: MoneyEntryKind,
    id: string,
    input: Partial<MoneyEntryInput>,
  ): Promise<MoneyEntryDetailDto> {
    const current = await this.load(scope, kind, id);
    const branchId = input.branchId ?? current.branchId;
    if (!scope.canAccess(branchId)) {
      throw new ForbiddenException('You do not work in this branch.');
    }
    if (branchId !== current.branchId) await this.checkBranch(branchId);
    const draft = await this.draft(
      kind,
      branchId,
      {
        title: input.title ?? current.title,
        note: input.note === undefined ? current.note : input.note,
        amount: input.amount ?? current.amount.toString(),
        date: input.date ?? toCalendarDate(current.date),
        ...(isCategoryKind(kind)
          ? { categoryId: input.categoryId ?? current.accountId }
          : { directorId: input.directorId ?? current.directorId! }),
        contactId:
          input.contactId === undefined ? current.contactId : input.contactId,
        paymentMethodId:
          input.paymentMethodId === undefined
            ? current.paymentMethodId
            : input.paymentMethodId,
      },
      current,
    );
    const moneyChanged =
      draft.branchId !== current.branchId ||
      !draft.amount.eq(current.amount.toString()) ||
      draft.date.getTime() !== current.date.getTime() ||
      (draft.categoryId ?? current.accountId) !== current.accountId ||
      draft.directorId !== current.directorId ||
      draft.contactId !== current.contactId ||
      (draft.method?.id ?? null) !== current.paymentMethodId;

    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current, draft);
      if (!moneyChanged) {
        const saved = await tx.moneyEntry.update({
          where: { id },
          data: { title: draft.title, note: draft.note },
          include,
        });
        await this.record(tx, AuditAction.UPDATED, locked, saved);
        return;
      }
      assertNoPayments(locked, 'Its money can be changed');
      await this.reverse(tx, user, locked, 'changed');
      const posted = await this.post(tx, user, draft, locked.number, id);
      const saved = await tx.moneyEntry.update({
        where: { id },
        data: { ...columns(draft, posted), branchId: draft.branchId },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, locked, saved);
    });
    return this.findById(scope, kind, id);
  }

  /** Reverses its entry and leaves it out of every list. */
  async remove(
    user: AuthenticatedUser,
    scope: BranchScope,
    kind: MoneyEntryKind,
    id: string,
  ): Promise<void> {
    const current = await this.load(scope, kind, id);
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current);
      assertNoPayments(locked, 'It can be deleted');
      await this.reverse(tx, user, locked, 'deleted');
      await tx.moneyEntry.update({
        where: { id },
        data: { deletedAt: new Date(), deletedById: user.id },
      });
      await this.record(tx, AuditAction.DELETED, locked, null);
    });
  }

  /**
   * Pays a due expense or collects due income, at most what is due. With a
   * contact it is a normal payment of theirs, put towards this entry.
   */
  async pay(
    user: AuthenticatedUser,
    scope: BranchScope,
    kind: CategoryKind,
    id: string,
    dto: PayMoneyEntryDto,
  ): Promise<MoneyEntryDetailDto> {
    const current = await this.load(scope, kind, id);
    const amount = positive(dto.amount);
    const date = await this.accounting.documentDate(dto.date);
    if (date < current.date) {
      throw new BadRequestException(
        `date cannot be before ${current.number} (${toCalendarDate(current.date)}).`,
      );
    }
    assertDue(current, amount);
    if (current.contactId) {
      await this.payments.create(
        user,
        new BranchScope(current.branchId, scope.accessible),
        {
          direction:
            kind === MoneyEntryKind.EXPENSE
              ? PaymentDirection.OUT
              : PaymentDirection.IN,
          contactId: current.contactId,
          paymentMethodId: dto.paymentMethodId,
          amount: dto.amount,
          date: toCalendarDate(date),
          note: dto.note,
          allocations: [
            { documentType: kind, documentId: id, amount: dto.amount },
          ],
        },
      );
      return this.findById(scope, kind, id);
    }

    const method = await this.finance.method(
      dto.paymentMethodId,
      current.branchId,
    );
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current);
      assertDue(locked, amount);
      await this.payIn(tx, user, locked, {
        amount,
        method,
        date,
        note: dto.note ?? null,
      });
    });
    return this.findById(scope, kind, id);
  }

  /** Takes back a payment made with `pay()` on an expense without a supplier. */
  async voidPayment(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    paymentId: string,
  ): Promise<MoneyEntryDetailDto> {
    const current = await this.load(scope, MoneyEntryKind.EXPENSE, id);
    const today = await this.accounting.today();
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current);
      const payment = await tx.moneyEntryPayment.findFirst({
        where: { id: paymentId, moneyEntryId: id },
      });
      if (!payment) {
        throw new NotFoundException(
          'Payment not found on this expense. One made by a supplier payment is voided with POST /payments/:id/void.',
        );
      }
      await this.voidPaymentIn(
        tx,
        user,
        locked,
        payment,
        today < payment.date ? payment.date : today,
      );
    });
    return this.findById(scope, MoneyEntryKind.EXPENSE, id);
  }

  /** Pays an expense without a supplier. */
  private async payIn(
    tx: Tx,
    user: AuthenticatedUser,
    row: MoneyEntryRow,
    payment: {
      amount: Decimal;
      method: { id: string; directorId: string | null };
      date: Date;
      note: string | null;
    },
  ): Promise<void> {
    const { amount, method, date, note } = payment;
    const entry = await this.posting.post(tx, {
      branchId: row.branchId,
      date,
      sourceType: JournalSource.ExpensePayment,
      sourceId: row.id,
      reference: row.number,
      memo: [row.title, note].filter(Boolean).join(': '),
      userId: user.id,
      lines: expensePaymentLines(
        await this.posting.moneyAccount(tx, method),
        method.id,
        amount,
      ),
    });
    await tx.moneyEntryPayment.create({
      data: {
        moneyEntryId: row.id,
        date,
        amount: amount.toFixed(4),
        paymentMethodId: method.id,
        note,
        journalEntryId: entry.id,
        createdById: user.id,
      },
    });
    await this.savePaid(tx, row, decimal(row.paidAmount).plus(amount));
  }

  private async voidPaymentIn(
    tx: Tx,
    user: AuthenticatedUser,
    row: MoneyEntryRow,
    payment: MoneyEntryPayment,
    date: Date,
  ): Promise<void> {
    if (payment.status !== PaymentStatus.POSTED) {
      throw new ConflictException('The payment is already voided.');
    }
    await this.posting.reverse(tx, payment.journalEntryId, {
      date,
      sourceType: JournalSource.ExpensePaymentVoid,
      sourceId: row.id,
      reference: row.number,
      memo: `Void of a payment for ${row.number}`,
      userId: user.id,
    });
    await tx.moneyEntryPayment.update({
      where: { id: payment.id },
      data: { status: PaymentStatus.VOIDED },
    });
    await this.savePaid(
      tx,
      row,
      decimal(row.paidAmount).minus(payment.amount.toString()),
    );
  }

  /**
   * Puts right how an expense was paid: when it was recorded, by a later
   * payment (`paymentId`), or not at all. Everything is booked on the date
   * given; the expense keeps its own. Returns the supplier payment it made,
   * if it made one. (A supplier payment is corrected by PaymentsService.)
   */
  async correctIn(
    tx: Tx,
    user: AuthenticatedUser,
    current: MoneyEntryRow,
    paymentId: string | null,
    to: MoneyCorrection,
  ): Promise<string | null> {
    let row = await this.lock(tx, current);
    const total = decimal(row.amount);
    if (to.amount.gt(total)) {
      throw new BadRequestException(
        `${row.number} is ${total.toFixed(2)}; ${to.amount.toFixed(2)} is more.`,
      );
    }
    await this.sequences.lock(tx, PAYMENT_SERIES.OUT);
    const again = async () => (await this.row(row.kind, row.id, tx))!;
    if (paymentId) {
      const payment = await tx.moneyEntryPayment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      await this.voidPaymentIn(tx, user, row, payment, to.date);
      row = await again();
    } else if (row.paymentMethodId) {
      const inFull = to.amount.eq(total);
      if (!inFull && row.contactId) {
        await this.checkContact(row.kind, row.contactId, true);
      }
      await this.reverse(tx, user, row, 'changed', to.date);
      const { entryId } = await this.post(
        tx,
        user,
        {
          kind: row.kind,
          branchId: row.branchId,
          title: row.title,
          note: row.note,
          date: to.date,
          amount: total,
          categoryId: row.accountId,
          directorId: null,
          contactId: row.contactId,
          method: inFull ? to.method : null,
        },
        row.number,
        row.id,
      );
      const paid = inFull ? total : new Decimal(0);
      const saved = await tx.moneyEntry.update({
        where: { id: row.id },
        data: {
          journalEntryId: entryId,
          paymentMethodId: inFull ? to.method!.id : null,
          paidAmount: paid.toFixed(4),
          paymentStatus: paymentStatusFor(total, paid),
        },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, row, saved);
      if (inFull) return null;
      row = saved;
    }
    if (to.amount.isZero()) return null;
    assertDue(row, to.amount);
    if (row.contact) {
      return this.payments.payDocumentIn(
        tx,
        user,
        {
          type: row.kind,
          id: row.id,
          direction: PaymentDirection.OUT,
          branchId: row.branchId,
          contact: row.contact,
        },
        to,
      );
    }
    await this.payIn(tx, user, row, { ...to, method: to.method! });
    return null;
  }

  // ------------------------------------------------------------ attachments

  async addAttachment(
    user: AuthenticatedUser,
    scope: BranchScope,
    kind: MoneyEntryKind,
    id: string,
    file: FileToUpload,
  ): Promise<AttachmentDto> {
    const current = await this.load(scope, kind, id);
    const stored = await this.files.store({
      buffer: file.buffer,
      originalName: file.originalname,
      latin1Name: true,
      purpose: FilePurpose.MONEY_ATTACHMENT,
      uploadedById: user.id,
    });
    let row: AttachmentRow;
    try {
      row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.moneyEntryAttachment.create({
          data: { moneyEntryId: id, fileId: stored.id },
          include: attachmentInclude,
        });
        await this.recordAttachment(tx, current, null, stored.originalName);
        return created;
      });
    } catch (err) {
      await this.discard(stored.id);
      throw err;
    }
    return this.toAttachment(row);
  }

  async removeAttachment(
    scope: BranchScope,
    kind: MoneyEntryKind,
    id: string,
    attachmentId: string,
  ): Promise<void> {
    const current = await this.load(scope, kind, id);
    const attachment = await this.prisma.moneyEntryAttachment.findFirst({
      where: { id: attachmentId, moneyEntryId: id },
      include: attachmentInclude,
    });
    if (!attachment) throw new NotFoundException('Attachment not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.moneyEntryAttachment.delete({ where: { id: attachmentId } });
      await this.recordAttachment(
        tx,
        current,
        attachment.file.originalName,
        null,
      );
    });
    await this.discard(attachment.fileId);
  }

  // ---------------------------------------------------------------- helpers

  /**
   * The input checked against the branch. On an edit, what stays the same
   * is not checked again (a method closed since can stay on the entry).
   */
  private async draft(
    kind: MoneyEntryKind,
    branchId: string,
    input: MoneyEntryInput,
    current?: MoneyEntryRow,
  ): Promise<Draft> {
    const amount = positive(input.amount);
    const date =
      current && input.date === toCalendarDate(current.date)
        ? fromCalendarDate(input.date)
        : await this.accounting.documentDate(input.date);

    let categoryId: string | null = null;
    let directorId: string | null = null;
    if (isCategoryKind(kind)) {
      categoryId = input.categoryId!;
      if (categoryId !== current?.accountId) {
        await this.checkCategory(kind, categoryId);
      }
    } else {
      directorId = input.directorId!;
      if (directorId !== current?.directorId) {
        await this.finance.linkedDirector(directorId, branchId);
      }
    }

    const methodId = input.paymentMethodId ?? null;
    let method: Draft['method'] = null;
    if (methodId) {
      method =
        methodId === current?.paymentMethodId && branchId === current.branchId
          ? await this.prisma.paymentMethod.findUniqueOrThrow({
              where: { id: methodId },
              select: { id: true, directorId: true },
            })
          : await this.finance.method(methodId, branchId);
    } else if (directorId) {
      // A deposit or withdrawal without a method: the branch's cash.
      method = await this.finance.cashMethod(branchId, 'paymentMethodId');
    }
    if (directorId && method?.directorId === directorId) {
      throw new BadRequestException(
        "This payment method is the director's own: money in it already counts as theirs. Choose a method of the business.",
      );
    }

    const contactId = input.contactId ?? null;
    const due = method === null;
    if (contactId) await this.checkContact(kind, contactId, due, current);
    if (due && !contactId && kind === MoneyEntryKind.INCOME) {
      throw new BadRequestException(
        'Income left due needs the customer who owes it (contactId); otherwise send paymentMethodId.',
      );
    }
    return {
      kind,
      branchId,
      title: input.title,
      note: input.note ?? null,
      date,
      amount,
      categoryId,
      directorId,
      contactId,
      method,
    };
  }

  private async checkBranch(id: string): Promise<void> {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      select: { isActive: true },
    });
    if (!branch?.isActive) {
      throw new BadRequestException('This branch is not active.');
    }
  }

  private async checkCategory(kind: CategoryKind, id: string): Promise<void> {
    const category = await this.prisma.account.findFirst({
      where: { id, parent: { systemKey: CATEGORY_GROUP[kind] } },
      select: { name: true, isActive: true },
    });
    if (!category) throw new BadRequestException('Category not found.');
    if (!category.isActive) {
      throw new BadRequestException(
        `The category ${category.name} is closed; choose another.`,
      );
    }
  }

  /** Left due, the contact must be one payments can settle with. */
  private async checkContact(
    kind: MoneyEntryKind,
    id: string,
    due: boolean,
    current?: MoneyEntryRow,
  ): Promise<void> {
    if (
      id === current?.contactId &&
      due === (current.paymentMethodId === null)
    ) {
      return;
    }
    const contact = await this.accounting.contact(id);
    if (!due) return;
    const expense = kind === MoneyEntryKind.EXPENSE;
    const fits = expense
      ? contact.isSupplier || contact.isUsedSeller
      : contact.isCustomer;
    if (!fits) {
      throw new BadRequestException(
        `${contact.name} is not a ${expense ? 'supplier' : 'customer'}, so the due amount could not be settled with them.`,
      );
    }
  }

  private async post(
    tx: Tx,
    user: AuthenticatedUser,
    draft: Draft,
    number: string,
    id: string | null,
  ): Promise<{ entryId: string; accountId: string }> {
    const accountId = draft.directorId
      ? await directorAccountId(tx, draft.directorId)
      : draft.categoryId!;
    const money: AccountRef | null = draft.method
      ? await this.posting.moneyAccount(tx, draft.method)
      : null;
    const entry = await this.posting.post(tx, {
      branchId: draft.branchId,
      date: draft.date,
      sourceType: KIND_RULES[draft.kind].source,
      sourceId: id,
      reference: number,
      memo: draft.title,
      userId: user.id,
      lines: moneyEntryLines({
        kind: draft.kind,
        account: { accountId },
        money,
        paymentMethodId: draft.method?.id ?? null,
        contactId: draft.contactId,
        amount: draft.amount,
      }),
    });
    return { entryId: entry.id, accountId };
  }

  private async reverse(
    tx: Tx,
    user: AuthenticatedUser,
    row: MoneyEntryRow,
    why: 'changed' | 'deleted',
    on?: Date,
  ): Promise<void> {
    await this.posting.reverse(tx, row.journalEntryId, {
      // Its own day, which is later than the document's once corrected.
      date: on ?? (await entryDate(tx, row.journalEntryId)),
      sourceType: JournalSource.MoneyEntryReversal,
      sourceId: row.id,
      reference: row.number,
      memo: `${row.number} ${why}: ${row.title}`,
      userId: user.id,
    });
  }

  /** Contacts (in one order), then the row; returns it as it is now. */
  private async lock(
    tx: Tx,
    current: MoneyEntryRow,
    next?: Pick<Draft, 'contactId' | 'branchId'>,
  ): Promise<MoneyEntryRow> {
    const ledgers = new Map(
      [current, ...(next ? [next] : [])].flatMap(({ contactId, branchId }) =>
        contactId
          ? [[`${contactId}:${branchId}`, { contactId, branchId }] as const]
          : [],
      ),
    );
    for (const [, { contactId, branchId }] of [...ledgers].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      await lockContact(tx, contactId, branchId);
    }
    await tx.$queryRaw`SELECT id FROM money_entries WHERE id = ${current.id} FOR UPDATE`;
    const row = await this.row(current.kind, current.id, tx);
    if (!row) throw notFound(current.kind);
    if (row.journalEntryId !== current.journalEntryId) {
      throw new ConflictException(
        `${row.number} was just changed by someone else; load it again.`,
      );
    }
    return row;
  }

  private async savePaid(
    tx: Tx,
    before: MoneyEntryRow,
    paid: Decimal,
  ): Promise<void> {
    const saved = await tx.moneyEntry.update({
      where: { id: before.id },
      data: {
        paidAmount: paid.toFixed(4),
        paymentStatus: paymentStatusFor(decimal(before.amount), paid),
      },
      include,
    });
    await this.record(tx, AuditAction.UPDATED, before, saved);
  }

  private async record(
    tx: Tx,
    action: AuditAction,
    before: MoneyEntryRow | null,
    after: MoneyEntryRow | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.MoneyEntry,
        entityId: row.id,
        entityLabel: row.number,
        action,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }

  private async recordAttachment(
    tx: Tx,
    row: MoneyEntryRow,
    before: string | null,
    after: string | null,
  ): Promise<void> {
    await this.audit.record(
      {
        entityType: AuditEntity.MoneyEntry,
        entityId: row.id,
        entityLabel: row.number,
        action: AuditAction.UPDATED,
        before: { attachment: before },
        after: { attachment: after },
      },
      tx,
    );
  }

  private async toAttachment(row: AttachmentRow): Promise<AttachmentDto> {
    return {
      id: row.id,
      fileName: row.file.originalName,
      mimeType: row.file.mimeType,
      size: row.file.size,
      url: await this.files.url(row.file),
      createdAt: row.createdAt,
    };
  }

  /** Best effort: the nightly cleanup takes what is left. */
  private async discard(fileId: string): Promise<void> {
    try {
      await this.files.remove([fileId]);
    } catch (err) {
      this.logger.warn(
        `[FINANCE] Could not delete file ${fileId}: ${(err as Error).message}`,
      );
    }
  }
}

const notFound = (kind: MoneyEntryKind) =>
  new NotFoundException(`${KIND_RULES[kind].label} not found.`);

function columns(draft: Draft, posted: { entryId: string; accountId: string }) {
  const paid = draft.method ? draft.amount : new Decimal(0);
  return {
    accountId: posted.accountId,
    directorId: draft.directorId,
    contactId: draft.contactId,
    title: draft.title,
    date: draft.date,
    amount: draft.amount.toFixed(4),
    paidAmount: paid.toFixed(4),
    paymentStatus: paymentStatusFor(draft.amount, paid),
    paymentMethodId: draft.method?.id ?? null,
    note: draft.note,
    journalEntryId: posted.entryId,
  };
}

/** A due entry that payments have settled, wholly or in part. */
function assertNoPayments(row: MoneyEntryRow, what: string): void {
  if (row.paymentMethodId === null && decimal(row.paidAmount).gt(0)) {
    throw new ConflictException(
      `${row.number} has payments of ${moneyText(row.paidAmount)}. ${what} once they are voided.`,
    );
  }
}

function assertDue(row: MoneyEntryRow, amount: Decimal): void {
  const due = decimal(row.amount).minus(row.paidAmount.toString());
  if (due.lte(0)) throw new ConflictException(`${row.number} is already paid.`);
  if (amount.gt(due)) {
    throw new BadRequestException(
      `${row.number} has ${due.toFixed(2)} due; ${amount.toFixed(2)} is more.`,
    );
  }
}

/** Lets a contact's payments find, lock and settle their due entries. */
function settlementSource(
  kind: CategoryKind,
  side: SettlementSource['side'],
  label: string,
): SettlementSource {
  const read = async (tx: Tx, where: Prisma.Sql): Promise<OpenDocument[]> => {
    const rows = await tx.$queryRaw<
      {
        id: string;
        number: string;
        numberValue: number;
        date: Date;
        amount: string;
        paid: string;
      }[]
    >`
      SELECT id, number, "numberValue", date, amount::text AS amount, "paidAmount"::text AS paid
      FROM money_entries
      WHERE kind = ${kind}::"MoneyEntryKind" AND "deletedAt" IS NULL AND ${where}
      ORDER BY id
      FOR UPDATE`;
    return rows.map((r) => ({
      type: kind,
      id: r.id,
      number: r.number,
      date: r.date,
      sequence: r.numberValue,
      total: new Decimal(r.amount),
      paid: new Decimal(r.paid),
    }));
  };
  return {
    type: kind,
    side,
    label,
    lockOpen: (tx, contactId, branchId) =>
      read(
        tx,
        Prisma.sql`"contactId" = ${contactId} AND "branchId" = ${branchId} AND "paidAmount" < amount`,
      ),
    lock: (tx, ids) =>
      ids.length === 0
        ? Promise.resolve([])
        : read(tx, Prisma.sql`id IN (${Prisma.join(ids)})`),
    setPaid: async (tx, id, paid, paymentStatus) => {
      await tx.moneyEntry.update({
        where: { id },
        data: { paidAmount: paid.toFixed(4), paymentStatus },
      });
    },
  };
}

function toDto(row: MoneyEntryRow): Plain<MoneyEntryDto> {
  return {
    id: row.id,
    number: row.number,
    kind: row.kind,
    date: toCalendarDate(row.date),
    title: row.title,
    branch: row.branch,
    category: isCategoryKind(row.kind) ? row.account : null,
    director: row.director,
    contact: row.contact,
    amount: moneyText(row.amount)!,
    paidAmount: moneyText(row.paidAmount)!,
    dueAmount: moneyText(decimal(row.amount).minus(row.paidAmount.toString()))!,
    paymentStatus: row.paymentStatus,
    paymentMethod: row.paymentMethod,
    note: row.note,
    attachmentCount: row._count.attachments,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: MoneyEntryRow): AuditSnapshot {
  return {
    number: row.number,
    kind: row.kind,
    date: toCalendarDate(row.date),
    title: row.title,
    branch: row.branch.code,
    category: isCategoryKind(row.kind) ? row.account.name : null,
    director: row.director?.name ?? null,
    contact: row.contact ? `${row.contact.name} (${row.contact.phone})` : null,
    amount: moneyText(row.amount),
    paidAmount: moneyText(row.paidAmount),
    paymentStatus: row.paymentStatus,
    paymentMethod: row.paymentMethod?.name ?? null,
    note: row.note,
  };
}
