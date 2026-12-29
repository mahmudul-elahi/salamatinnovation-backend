import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditAction,
  BankRecordType,
  PaymentMethodType,
  type Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ExcelImportService } from '../../infrastructure/documents/excel-import.service.js';
import {
  branchRefSelect,
  paymentMethodRefSelect,
  userRefSelect,
} from '../accounting/dto/common.dto.js';
import {
  JournalSource,
  type JournalSourceType,
} from '../accounting/ledger/journal-sources.js';
import { credit, debit } from '../accounting/ledger/posting-rules.js';
import {
  type PostedEntry,
  PostingService,
} from '../accounting/ledger/posting.service.js';
import { AccountingSupport } from '../accounting/services/accounting-support.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import {
  FinanceSupport,
  type MethodInfo,
  positive,
} from '../finance/services/finance-support.js';
import {
  csvDelimiter,
  matchStatement,
  NEAR_DAYS,
  readStatement,
  type StatementStatus,
} from './bank-statement.js';
import {
  type BankRecordDto,
  type BankRecordQueryDto,
  type BankStatementDto,
  BankRecordStatus,
  type CreateBankRecordDto,
  type ReconcileDto,
  type ReconciledDto,
  type UpdateBankRecordDto,
} from './dto/bank-record.dto.js';

type Tx = Prisma.TransactionClient;

const MAX_STATEMENT_LINES = 5_000;

const include = {
  branch: { select: branchRefSelect },
  bankMethod: { select: paymentMethodRefSelect },
  otherMethod: { select: paymentMethodRefSelect },
  journalEntry: { select: { id: true, number: true } },
  reconciledBy: { select: userRefSelect },
  createdBy: { select: userRefSelect },
} satisfies Prisma.BankRecordInclude;

type Row = Prisma.BankRecordGetPayload<{ include: typeof include }>;

const SOURCE: Record<BankRecordType, JournalSourceType> = {
  DEPOSIT: JournalSource.BankDeposit,
  WITHDRAWAL: JournalSource.BankWithdrawal,
  TRANSFER: JournalSource.BankTransfer,
};

interface Draft {
  type: BankRecordType;
  date: Date;
  amount: Decimal;
  reference: string | null;
  note: string | null;
  bank: MethodInfo;
  other: MethodInfo;
}

/** Cash taken to the bank, out of it, and between accounts of a branch. */
@Injectable()
export class BankRecordsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly posting: PostingService,
    private readonly support: AccountingSupport,
    private readonly finance: FinanceSupport,
    private readonly sheets: ExcelImportService,
  ) {}

  async list(
    scope: BranchScope,
    query: BankRecordQueryDto,
  ): Promise<PaginatedResult<BankRecordDto>> {
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const text = { contains: search, mode: 'insensitive' } as const;
    const where: Prisma.BankRecordWhereInput = {
      ...AccountingSupport.where(this.support.branches(scope, query.branchId)),
      type: query.type,
      date: { gte: from ?? undefined, lte: to ?? undefined },
      reconciledAt:
        query.status === BankRecordStatus.Pending
          ? null
          : query.status && { not: null },
      AND: [
        search ? { OR: [{ reference: text }, { note: text }] } : {},
        query.paymentMethodId
          ? {
              OR: [
                { bankMethodId: query.paymentMethodId },
                { otherMethodId: query.paymentMethodId },
              ],
            }
          : {},
      ],
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.bankRecord.findMany({
        where,
        include,
        orderBy: [{ date: order }, { createdAt: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.bankRecord.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(scope: BranchScope, id: string): Promise<BankRecordDto> {
    return toDto(await this.load(scope, id));
  }

  async create(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateBankRecordDto,
  ): Promise<BankRecordDto> {
    const branchId = scope.require();
    const date = await this.support.documentDate(dto.date);
    const draft = await this.draft(branchId, dto, date);
    return this.prisma.$transaction(async (tx) => {
      const entry = await this.post(tx, branchId, draft, user.id);
      const saved = await tx.bankRecord.create({
        data: {
          ...columns(draft),
          branchId,
          journalEntryId: entry.id,
          createdById: user.id,
        },
        include,
      });
      await this.linkEntry(tx, saved);
      await this.record(tx, AuditAction.CREATED, null, saved);
      return toDto(saved);
    });
  }

  /** Reverses the old entry on its own date and posts the new one. */
  async update(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateBankRecordDto,
  ): Promise<BankRecordDto> {
    const current = await this.load(scope, id);
    const date = dto.date
      ? await this.support.documentDate(dto.date)
      : current.date;
    const draft = await this.draft(
      current.branchId,
      {
        type: dto.type ?? current.type,
        bankMethodId: dto.bankMethodId ?? current.bankMethodId,
        otherMethodId: dto.otherMethodId ?? current.otherMethodId,
        amount: dto.amount ?? current.amount.toString(),
        reference:
          dto.reference === undefined ? current.reference : dto.reference,
        note: dto.note === undefined ? current.note : dto.note,
      },
      date,
    );
    return this.prisma.$transaction(async (tx) => {
      const before = await this.lockPending(tx, id);
      await this.reverse(tx, before, user.id);
      const entry = await this.post(tx, before.branchId, draft, user.id);
      const saved = await tx.bankRecord.update({
        where: { id },
        data: { ...columns(draft), journalEntryId: entry.id },
        include,
      });
      await this.linkEntry(tx, saved);
      await this.record(tx, AuditAction.UPDATED, before, saved);
      return toDto(saved);
    });
  }

  async remove(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    await this.load(scope, id);
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockPending(tx, id);
      await this.reverse(tx, before, user.id);
      await tx.bankRecord.delete({ where: { id } });
      await this.record(tx, AuditAction.DELETED, before, null);
    });
  }

  /** Marks them found on the bank statement, or undoes it; all or none. */
  async reconcile(
    user: AuthenticatedUser,
    scope: BranchScope,
    { ids, reconciled }: ReconcileDto,
  ): Promise<ReconciledDto> {
    const unique = [...new Set(ids)].sort();
    return this.prisma.$transaction(async (tx) => {
      let changed = 0;
      for (const id of unique) {
        const before = await this.lock(tx, id);
        if (!before || !scope.canAccess(before.branchId)) {
          throw new NotFoundException('Bank record not found.');
        }
        if ((before.reconciledAt !== null) === reconciled) continue;
        const saved = await tx.bankRecord.update({
          where: { id },
          data: {
            reconciledAt: reconciled ? new Date() : null,
            reconciledById: reconciled ? user.id : null,
          },
          include,
        });
        await this.record(tx, AuditAction.UPDATED, before, saved);
        changed++;
      }
      return { changed };
    });
  }

  /** Compares a bank's statement file with the books; changes nothing. */
  async statement(
    scope: BranchScope,
    bankMethodId: string,
    file: Buffer,
  ): Promise<BankStatementDto> {
    const branches = this.support.branches(scope);
    const method = await this.prisma.paymentMethod.findFirst({
      where: {
        id: bankMethodId,
        ...(!branches.all && {
          OR: [
            { branches: { none: {} } },
            { branches: { some: { branchId: { in: branches.ids } } } },
          ],
        }),
      },
      select: { name: true, type: true },
    });
    if (!method) throw new NotFoundException('Bank account not found.');
    if (method.type !== PaymentMethodType.BANK) {
      throw new BadRequestException(
        `bankMethodId: ${method.name} is not a bank account.`,
      );
    }
    const lines = readStatement(await this.sheets.cells(file, csvDelimiter));
    if (!lines) {
      throw new UnprocessableEntityException({
        message:
          'No heading row with a date and an amount (or debit and credit) column.',
        code: 'MISSING_COLUMNS',
        missing: ['Date', 'Amount'],
      });
    }
    if (lines.length === 0) {
      throw new UnprocessableEntityException({
        message: 'The file has no line with a date and an amount.',
        code: 'NO_LINES',
      });
    }
    if (lines.length > MAX_STATEMENT_LINES) {
      throw new BadRequestException(
        `The file has ${lines.length} lines; at most ${MAX_STATEMENT_LINES} at once.`,
      );
    }
    const days = lines.map((l) => l.date).sort();
    const period = { from: days[0]!, to: days.at(-1)! };
    const around = (day: string, by: number) =>
      new Date(fromCalendarDate(day).getTime() + by * 86_400_000);
    // Entries undone since, and what undid them, never reached the bank.
    const entries = await this.prisma.journalEntry.findMany({
      where: {
        ...AccountingSupport.where(branches),
        date: {
          gte: around(period.from, -NEAR_DAYS),
          lte: around(period.to, NEAR_DAYS),
        },
        reversalOfId: null,
        reversedBy: null,
        lines: { some: { paymentMethodId: bankMethodId } },
      },
      select: {
        id: true,
        number: true,
        reference: true,
        date: true,
        bankRecord: { select: { id: true, reconciledAt: true } },
        lines: {
          where: { paymentMethodId: bankMethodId },
          select: { debit: true, credit: true },
        },
      },
      orderBy: { seq: 'asc' },
    });
    const byId = new Map(entries.map((e) => [e.id, e]));
    const matches = matchStatement(
      lines,
      entries.map((entry) => ({
        entryId: entry.id,
        date: toCalendarDate(entry.date),
        codes: [entry.number, ...(entry.reference ? [entry.reference] : [])],
        amount: entry.lines.reduce(
          (sum, l) => sum.plus(l.debit.toString()).minus(l.credit.toString()),
          new Decimal(0),
        ),
      })),
    );
    const count = (status: StatementStatus) =>
      matches.filter((m) => m.status === status).length;
    return {
      period,
      matched: count('MATCHED'),
      mismatched: count('MISMATCH'),
      missing: count('MISSING'),
      lines: matches.map(({ move, ...line }) => {
        const entry = move && byId.get(move.entryId);
        return {
          date: line.date,
          description: line.description,
          bankAmount: moneyText(line.amount)!,
          systemAmount: moneyText(move?.amount),
          status: line.status,
          journalEntry: entry ? { id: entry.id, number: entry.number } : null,
          bankRecordId: entry?.bankRecord?.id ?? null,
          isReconciled: Boolean(entry?.bankRecord?.reconciledAt),
        };
      }),
    };
  }

  private async draft(
    branchId: string,
    input: Omit<CreateBankRecordDto, 'date'>,
    date: Date,
  ): Promise<Draft> {
    const { type, otherMethodId } = input;
    const bank = await this.finance.method(
      input.bankMethodId,
      branchId,
      'bankMethodId',
    );
    const { type: kind } = await this.prisma.paymentMethod.findUniqueOrThrow({
      where: { id: bank.id },
      select: { type: true },
    });
    if (kind !== PaymentMethodType.BANK) {
      throw new BadRequestException(
        `bankMethodId: ${bank.name} is not a bank account.`,
      );
    }
    const other = otherMethodId
      ? await this.finance.method(otherMethodId, branchId, 'otherMethodId')
      : await this.finance.cashMethod(branchId, 'otherMethodId');
    if (other.id === bank.id) {
      throw new BadRequestException(
        'otherMethodId must be another payment method.',
      );
    }
    return {
      type,
      date,
      amount: positive(input.amount),
      reference: input.reference ?? null,
      note: input.note ?? null,
      bank,
      other,
    };
  }

  private async post(
    tx: Tx,
    branchId: string,
    draft: Draft,
    userId: string,
  ): Promise<PostedEntry> {
    const [from, to] =
      draft.type === BankRecordType.DEPOSIT
        ? [draft.other, draft.bank]
        : [draft.bank, draft.other];
    const note = draft.note ? `: ${draft.note}` : '';
    return this.posting.post(tx, {
      branchId,
      date: draft.date,
      sourceType: SOURCE[draft.type],
      reference: draft.reference,
      memo: `${from.name} to ${to.name}${note}`.slice(0, 1000),
      userId,
      lines: [
        debit(await this.posting.moneyAccount(tx, to), draft.amount, {
          paymentMethodId: to.id,
        }),
        credit(await this.posting.moneyAccount(tx, from), draft.amount, {
          paymentMethodId: from.id,
        }),
      ],
    });
  }

  private async reverse(tx: Tx, row: Row, userId: string): Promise<void> {
    await this.posting.reverse(tx, row.journalEntryId, {
      date: row.date,
      sourceType: JournalSource.BankRecordReversal,
      sourceId: row.id,
      reference: row.reference,
      memo: `Changed or deleted: ${row.journalEntry.number}`,
      userId,
    });
  }

  private async linkEntry(tx: Tx, row: Row): Promise<void> {
    await tx.journalEntry.update({
      where: { id: row.journalEntryId },
      data: { sourceId: row.id },
    });
  }

  /** The record, if the user works in its branch; else 404. */
  private async load(scope: BranchScope, id: string): Promise<Row> {
    const row = await this.prisma.bankRecord.findUnique({
      where: { id },
      include,
    });
    if (!row || !scope.canAccess(row.branchId)) {
      throw new NotFoundException('Bank record not found.');
    }
    return row;
  }

  private async lock(tx: Tx, id: string): Promise<Row | null> {
    await tx.$queryRaw`SELECT id FROM bank_records WHERE id = ${id} FOR UPDATE`;
    return tx.bankRecord.findUnique({ where: { id }, include });
  }

  private async lockPending(tx: Tx, id: string): Promise<Row> {
    const row = await this.lock(tx, id);
    if (!row) throw new NotFoundException('Bank record not found.');
    if (row.reconciledAt) {
      throw new ConflictException(
        'The record is reconciled; undo that before changing it.',
      );
    }
    return row;
  }

  private record(
    tx: Tx,
    action: AuditAction,
    before: Row | null,
    after: Row | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        entityType: AuditEntity.BankRecord,
        entityId: row.id,
        entityLabel: row.reference ?? row.journalEntry.number,
        action,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }
}

const columns = (draft: Draft) => ({
  type: draft.type,
  date: draft.date,
  amount: draft.amount.toFixed(4),
  reference: draft.reference,
  note: draft.note,
  bankMethodId: draft.bank.id,
  otherMethodId: draft.other.id,
});

const statusOf = (row: Row) =>
  row.reconciledAt ? BankRecordStatus.Reconciled : BankRecordStatus.Pending;

const toDto = (row: Row): BankRecordDto => ({
  id: row.id,
  branch: row.branch,
  date: toCalendarDate(row.date),
  type: row.type,
  bankMethod: row.bankMethod,
  otherMethod: row.otherMethod,
  amount: moneyText(row.amount)!,
  reference: row.reference,
  note: row.note,
  status: statusOf(row),
  reconciledAt: row.reconciledAt,
  reconciledBy: row.reconciledBy,
  journalEntry: row.journalEntry,
  createdBy: row.createdBy,
  createdAt: row.createdAt,
});

const snapshot = (row: Row): AuditSnapshot => ({
  date: toCalendarDate(row.date),
  type: row.type,
  bank: row.bankMethod.name,
  other: row.otherMethod.name,
  amount: moneyText(row.amount),
  reference: row.reference,
  note: row.note,
  status: statusOf(row),
});
