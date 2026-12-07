import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalStatus,
  AuditAction,
  DocumentType,
  type Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  branchRefSelect,
  paymentMethodRefSelect,
  userRefSelect,
} from '../../accounting/dto/common.dto.js';
import { JournalSource } from '../../accounting/ledger/journal-sources.js';
import { PostingService } from '../../accounting/ledger/posting.service.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { DocumentSequenceService } from '../../document-sequences/document-sequence.service.js';
import type {
  CashTransferDto,
  CashTransferQueryDto,
  CreateCashTransferDto,
} from '../dto/cash-transfer.dto.js';
import { cashTransferLines } from '../money-entry-rules.js';
import { FinanceSupport, positive } from './finance-support.js';

type Tx = Prisma.TransactionClient;

const method = {
  select: { ...paymentMethodRefSelect, directorId: true },
} as const;

const include = {
  fromBranch: { select: branchRefSelect },
  toBranch: { select: branchRefSelect },
  fromPaymentMethod: method,
  toPaymentMethod: method,
  fromEntry: { select: { id: true, number: true } },
  toEntry: { select: { id: true, number: true } },
  createdBy: { select: userRefSelect },
  approvedBy: { select: userRefSelect },
  cancelledBy: { select: userRefSelect },
} satisfies Prisma.CashTransferInclude;

type Row = Prisma.CashTransferGetPayload<{ include: typeof include }>;

const STATUS_TEXT: Record<ApprovalStatus, string> = {
  DRAFT: 'a draft',
  APPROVED: 'already approved',
  CANCELLED: 'cancelled',
};

/**
 * Money sent between branches (Laravel cash_transfers): a draft moves
 * nothing; approval posts it out of one branch and into the other.
 */
@Injectable()
export class CashTransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequenceService,
    private readonly posting: PostingService,
    private readonly accounting: AccountingSupport,
    private readonly finance: FinanceSupport,
  ) {}

  async list(
    scope: BranchScope,
    query: CashTransferQueryDto,
  ): Promise<PaginatedResult<CashTransferDto>> {
    const reach = this.accounting.branches(scope, query.branchId);
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const where: Prisma.CashTransferWhereInput = {
      AND: [
        reach.all
          ? {}
          : {
              OR: [
                { fromBranchId: { in: reach.ids } },
                { toBranchId: { in: reach.ids } },
              ],
            },
        search
          ? {
              OR: [
                { number: { contains: search, mode: 'insensitive' } },
                { note: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {},
      ],
      fromBranchId: query.fromBranchId,
      toBranchId: query.toBranchId,
      status: query.status,
      date: { gte: from ?? undefined, lte: to ?? undefined },
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.cashTransfer.findMany({
        where,
        include,
        orderBy: [{ date: order }, { numberValue: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.cashTransfer.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(scope: BranchScope, id: string): Promise<CashTransferDto> {
    return toDto(await this.load(scope, id));
  }

  async create(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateCashTransferDto,
  ): Promise<CashTransferDto> {
    const fromBranchId = dto.fromBranchId ?? scope.require();
    if (!scope.canAccess(fromBranchId)) {
      throw new ForbiddenException('You do not work in the sending branch.');
    }
    if (fromBranchId === dto.toBranchId) {
      throw new BadRequestException('A transfer goes to another branch.');
    }
    const active = await this.prisma.branch.count({
      where: { id: { in: [fromBranchId, dto.toBranchId] }, isActive: true },
    });
    if (active !== 2) {
      throw new BadRequestException('Both branches must exist and be active.');
    }
    const amount = positive(dto.amount);
    const date = await this.accounting.documentDate(dto.date);
    const pick = (
      id: string | undefined,
      branchId: string,
      field: 'fromPaymentMethodId' | 'toPaymentMethodId',
    ) =>
      id
        ? this.finance.method(id, branchId, field)
        : this.finance.cashMethod(branchId, field);
    const from = await pick(
      dto.fromPaymentMethodId,
      fromBranchId,
      'fromPaymentMethodId',
    );
    const to = await pick(
      dto.toPaymentMethodId,
      dto.toBranchId,
      'toPaymentMethodId',
    );

    return this.prisma.$transaction(async (tx) => {
      const { value, number } = await this.sequences.next(
        tx,
        DocumentType.CASH_TRANSFER,
      );
      const created = await tx.cashTransfer.create({
        data: {
          number,
          numberValue: value,
          fromBranchId,
          toBranchId: dto.toBranchId,
          fromPaymentMethodId: from.id,
          toPaymentMethodId: to.id,
          amount: amount.toFixed(4),
          date,
          note: dto.note ?? null,
          createdById: user.id,
        },
        include,
      });
      await this.record(tx, AuditAction.CREATED, null, created);
      return toDto(created);
    });
  }

  /** Posts the money out of one branch and into the other, on the transfer's date. */
  async approve(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<CashTransferDto> {
    const current = await this.load(scope, id);
    return this.prisma.$transaction(async (tx) => {
      await this.assertDraft(tx, current);
      const lines = cashTransferLines(
        new Decimal(current.amount.toString()),
        {
          money: await this.posting.moneyAccount(tx, current.fromPaymentMethod),
          paymentMethodId: current.fromPaymentMethodId,
        },
        {
          money: await this.posting.moneyAccount(tx, current.toPaymentMethod),
          paymentMethodId: current.toPaymentMethodId,
        },
      );
      const entry = {
        date: current.date,
        sourceId: id,
        reference: current.number,
        userId: user.id,
      };
      const note = current.note ? `: ${current.note}` : '';
      const sent = await this.posting.post(tx, {
        ...entry,
        branchId: current.fromBranchId,
        sourceType: JournalSource.CashTransferOut,
        memo: `Cash sent to ${current.toBranch.name}${note}`.slice(0, 1000),
        lines: lines.sent,
      });
      const received = await this.posting.post(tx, {
        ...entry,
        branchId: current.toBranchId,
        sourceType: JournalSource.CashTransferIn,
        memo: `Cash received from ${current.fromBranch.name}${note}`.slice(
          0,
          1000,
        ),
        lines: lines.received,
      });
      const saved = await tx.cashTransfer.update({
        where: { id },
        data: {
          status: ApprovalStatus.APPROVED,
          approvedById: user.id,
          approvedAt: new Date(),
          fromEntryId: sent.id,
          toEntryId: received.id,
        },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, current, saved);
      return toDto(saved);
    });
  }

  async cancel(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<CashTransferDto> {
    const current = await this.load(scope, id);
    return this.prisma.$transaction(async (tx) => {
      await this.assertDraft(tx, current);
      const saved = await tx.cashTransfer.update({
        where: { id },
        data: {
          status: ApprovalStatus.CANCELLED,
          cancelledById: user.id,
          cancelledAt: new Date(),
        },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, current, saved);
      return toDto(saved);
    });
  }

  /** Drafts only (Laravel destroy). */
  async remove(scope: BranchScope, id: string): Promise<void> {
    const current = await this.load(scope, id);
    await this.prisma.$transaction(async (tx) => {
      await this.assertDraft(tx, current);
      await tx.cashTransfer.delete({ where: { id } });
      await this.record(tx, AuditAction.DELETED, current, null);
    });
  }

  private async assertDraft(tx: Tx, current: Row): Promise<void> {
    const [locked] = await tx.$queryRaw<{ status: ApprovalStatus }[]>`
      SELECT status FROM cash_transfers WHERE id = ${current.id} FOR UPDATE`;
    if (!locked) throw new NotFoundException('Cash transfer not found.');
    if (locked.status !== ApprovalStatus.DRAFT) {
      throw new BadRequestException(
        `Transfer ${current.number} is ${STATUS_TEXT[locked.status]}; only a draft can be changed.`,
      );
    }
  }

  /** The transfer, if the user works in either branch; else 404. */
  private async load(scope: BranchScope, id: string): Promise<Row> {
    const row = await this.prisma.cashTransfer.findUnique({
      where: { id },
      include,
    });
    if (
      !row ||
      !(scope.canAccess(row.fromBranchId) || scope.canAccess(row.toBranchId))
    ) {
      throw new NotFoundException('Cash transfer not found.');
    }
    return row;
  }

  private async record(
    tx: Tx,
    action: AuditAction,
    before: Row | null,
    after: Row | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.CashTransfer,
        entityId: row.id,
        entityLabel: row.number,
        action,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }
}

const methodRef = ({ id, name, type }: Row['fromPaymentMethod']) => ({
  id,
  name,
  type,
});

function toDto(row: Row): CashTransferDto {
  return {
    id: row.id,
    number: row.number,
    date: toCalendarDate(row.date),
    status: row.status,
    fromBranch: row.fromBranch,
    toBranch: row.toBranch,
    fromPaymentMethod: methodRef(row.fromPaymentMethod),
    toPaymentMethod: methodRef(row.toPaymentMethod),
    amount: moneyText(row.amount)!,
    note: row.note,
    fromEntry: row.fromEntry,
    toEntry: row.toEntry,
    createdBy: row.createdBy,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    cancelledBy: row.cancelledBy,
    cancelledAt: row.cancelledAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: Row): AuditSnapshot {
  return {
    number: row.number,
    date: toCalendarDate(row.date),
    status: row.status,
    from: `${row.fromBranch.code} (${row.fromPaymentMethod.name})`,
    to: `${row.toBranch.code} (${row.toPaymentMethod.name})`,
    amount: moneyText(row.amount),
    note: row.note,
  };
}
