import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  DocumentType,
  PaymentStatus,
  Prisma,
  ReturnCondition,
  SaleItemKind,
  StockReason,
  type SaleReturnSettlement,
  SystemAccount,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { hasPermission } from '../../../common/authorization/can-grant.js';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  branchRefSelect,
  contactRefSelect,
  mainMethod,
  paymentMethodRefSelect,
  userRefSelect,
} from '../../accounting/dto/common.dto.js';
import {
  compareDocuments,
  dueOf,
  type OpenDocument,
  sum,
} from '../../accounting/ledger/allocation.js';
import { JournalSource } from '../../accounting/ledger/journal-sources.js';
import { credit, debit } from '../../accounting/ledger/posting-rules.js';
import { PostingService } from '../../accounting/ledger/posting.service.js';
import type { MoneyCorrection } from '../../accounting/services/payments.service.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { DocumentSequenceService } from '../../document-sequences/document-sequence.service.js';
import { toStockVariant } from '../../inventory/dto/common.dto.js';
import { moveFaultyUnits } from '../../inventory/ledger/faulty.js';
import { InventoryLedger } from '../../inventory/ledger/inventory-ledger.service.js';
import {
  lockStock,
  type PostResult,
  type StockEntry,
} from '../../inventory/ledger/ledger.js';
import {
  type Charges,
  computeTotals,
  diffLines,
  type Totals,
} from '../../purchases/purchase-math.js';
import type { PayPurchaseDto } from '../../purchases/dto/purchase.dto.js';
import {
  amountsOf,
  decimal,
  itemInclude,
  PurchaseSupport,
  TRANSACTION,
} from '../../purchases/services/purchase-support.js';
import { statusFor } from '../../purchases/services/purchases.service.js';
import type {
  SaleTransactionListDto,
  SaleTransactionQueryDto,
} from '../dto/sale.dto.js';
import type {
  CreateSaleReturnDto,
  DeductSaleReturnDto,
  SaleReturnDetailDto,
  SaleReturnDto,
  SaleReturnListDto,
  SaleReturnQueryDto,
  UpdateSaleReturnDto,
} from '../dto/sale-return.dto.js';
import { mostRefundable, shareOf } from '../return-math.js';
import { assertNewestSale, saleSettlement } from './sales.service.js';

import { LoyaltyService } from '../../promotions/services/loyalty.service.js';
type Tx = Prisma.TransactionClient;
type Method = Awaited<ReturnType<PurchaseSupport['method']>>;

/** The source of its stock movements. */
const SALE_RETURN_SOURCE = 'SALE_RETURN';

const headInclude = {
  branch: { select: branchRefSelect },
  customer: { select: contactRefSelect },
  createdBy: { select: userRefSelect },
} as const;

const include = {
  ...headInclude,
  journalEntry: { select: { id: true, number: true } },
  items: {
    include: {
      ...itemInclude,
      saleItem: {
        select: { sale: { select: { id: true, number: true } } },
      },
    },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.SaleReturnInclude;

export type SaleReturnRow = Prisma.SaleReturnGetPayload<{
  include: typeof include;
}>;
type ItemRow = SaleReturnRow['items'][number];

interface ReturnLine {
  saleItemId: string;
  saleNumber: string;
  variantId: string;
  serialUnitId: string | null;
  serial: string | null;
  quantity: number;
  condition: ReturnCondition;
  lineTotal: Decimal;
  note: string | null;
}

interface Draft {
  customerId: string;
  date: Date;
  note: string | null;
  charges: Charges;
  totals: Totals;
  lines: ReturnLine[];
  saleIds: string[];
}

const ZERO = new Decimal(0);
const isFaulty = (line: { condition: ReturnCondition }) =>
  line.condition === ReturnCondition.FAULTY;

/**
 * Goods customers bring back (Laravel SaleReturnService), to the branch
 * that sold them. The customer is credited the total until it is refunded
 * or taken off sales they still owe for. Good units go back into stock at
 * the cost they left with; faulty ones don't, so their cost stays a cost.
 *
 * Locks: the customer, the return, number series, due sales, then stock;
 * the journal comes last.
 */
const refundsInclude = {
  settlements: {
    where: { status: PaymentStatus.POSTED, paymentMethodId: { not: null } },
    select: {
      amount: true,
      paymentMethod: { select: paymentMethodRefSelect },
    },
  },
} as const;

@Injectable()
export class SaleReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequenceService,
    private readonly posting: PostingService,
    private readonly accounting: AccountingSupport,
    private readonly ledger: InventoryLedger,
    private readonly support: PurchaseSupport,
    private readonly loyalty: LoyaltyService,
  ) {}

  // ------------------------------------------------------------------ reads

  async list(
    scope: BranchScope,
    query: SaleReturnQueryDto,
  ): Promise<SaleReturnListDto> {
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const contains = (value: string) =>
      ({ contains: value, mode: 'insensitive' }) as const;
    const where: Prisma.SaleReturnWhereInput = {
      ...AccountingSupport.where(
        this.accounting.branches(scope, query.branchId),
      ),
      deletedAt: null,
      customerId: query.customerId,
      paymentStatus: query.paymentStatus,
      date: { gte: from ?? undefined, lte: to ?? undefined },
      ...(query.brandId && {
        items: { some: { variant: { product: { brandId: query.brandId } } } },
      }),
      ...(search && {
        OR: [
          { number: contains(search) },
          { note: contains(search) },
          { customer: { name: contains(search) } },
          { customer: { phone: { contains: search } } },
          {
            items: {
              some: {
                OR: [
                  {
                    serialUnit: { serial: { contains: search.toUpperCase() } },
                  },
                  { saleItem: { sale: { number: contains(search) } } },
                ],
              },
            },
          },
        ],
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, totals, units] = await Promise.all([
      this.prisma.saleReturn.findMany({
        where,
        include: {
          ...headInclude,
          items: { select: { quantity: true } },
          ...refundsInclude,
        },
        orderBy: [{ date: order }, { numberValue: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.saleReturn.aggregate({
        where,
        _count: true,
        _sum: { grandTotal: true, settledAmount: true },
      }),
      this.prisma.saleReturnItem.aggregate({
        where: { return: where },
        _sum: { quantity: true },
      }),
    ]);
    const total = decimal(totals._sum.grandTotal ?? 0);
    const settled = decimal(totals._sum.settledAmount ?? 0);
    return {
      ...createPaginatedResult(
        rows.map((row) => ({
          ...toDto(row),
          paymentMethod: mainMethod(row.settlements),
        })),
        totals._count,
        query.page,
        query.limit,
      ),
      totals: {
        quantity: units._sum.quantity ?? 0,
        grandTotal: total.toFixed(2),
        paid: settled.toFixed(2),
        due: total.minus(settled).toFixed(2),
      },
    };
  }

  async findById(scope: BranchScope, id: string): Promise<SaleReturnDetailDto> {
    const row = await this.load(scope, id);
    const settlements = await this.prisma.saleReturnSettlement.findMany({
      where: { returnId: id },
      include: {
        paymentMethod: { select: paymentMethodRefSelect },
        sale: { select: { number: true } },
        createdBy: { select: userRefSelect },
      },
      orderBy: { createdAt: 'asc' },
    });
    return {
      ...toDto(row),
      items: row.items.map((item) => ({
        id: item.id,
        saleItemId: item.saleItemId,
        sale: item.saleItem?.sale ?? null,
        variant: toStockVariant(item.variant),
        serial: item.serialUnit,
        quantity: item.quantity,
        condition: item.condition,
        unitPrice: moneyText(item.lineTotal.div(item.quantity))!,
        lineTotal: moneyText(item.lineTotal)!,
        note: item.note,
      })),
      payments: settlements.map((s) => ({
        id: s.id,
        type: s.sale ? ('DEDUCTION' as const) : ('REFUND' as const),
        number: (s.number ?? s.sale?.number)!,
        date: toCalendarDate(s.date),
        amount: moneyText(s.amount)!,
        paymentMethod: s.paymentMethod,
        note: s.note,
        status: s.status,
        createdBy: s.createdBy,
      })),
      journalEntry: row.journalEntry,
    };
  }

  async load(scope: BranchScope, id: string): Promise<SaleReturnRow> {
    const row = await this.row(id);
    if (!row || !scope.canAccess(row.branchId)) {
      throw new NotFoundException('Sale return not found.');
    }
    return row;
  }

  /** Without access checks (document workers check in prepare). */
  row(id: string, db: Tx = this.prisma): Promise<SaleReturnRow | null> {
    return db.saleReturn.findFirst({ where: { id, deletedAt: null }, include });
  }

  /** Refunds, and what was taken off sales. */
  async transactions(
    scope: BranchScope,
    { customerId, ...query }: SaleTransactionQueryDto,
  ): Promise<SaleTransactionListDto> {
    const { items, meta } = await this.support.transactions(
      scope,
      {
        ...query,
        supplierId: customerId,
        skip: (query.page - 1) * query.limit,
      },
      Prisma.sql`
        SELECT "returnId" AS "documentId", date, amount, "paymentMethodId", "createdAt"
        FROM sale_return_settlements WHERE status = 'POSTED'`,
      Prisma.sql`
        SELECT id, number, "branchId", "customerId" AS "supplierId", "grandTotal" AS total, "settledAmount" AS paid
        FROM sale_returns WHERE "deletedAt" IS NULL`,
    );
    return {
      items: items.map(({ supplier, ...row }) => ({
        ...row,
        customer: supplier!,
      })),
      meta,
    };
  }

  // ----------------------------------------------------------------- writes

  async create(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateSaleReturnDto,
  ): Promise<SaleReturnDetailDto> {
    const branchId = scope.require();
    const draft = await this.draft(branchId, dto);
    const { customerId, totals } = draft;
    const refund = dto.refund && {
      amount: new Decimal(dto.refund.amount),
      note: dto.refund.note ?? null,
      method: await this.refundMethod(
        user,
        dto.refund.paymentMethodId,
        branchId,
      ),
    };
    if (refund) assertDue('The return', totals.grandTotal, refund.amount);
    const id = randomUUID();
    const touched = await this.prisma.$transaction(async (tx) => {
      await this.support.lockContacts(tx, [customerId], [branchId]);
      if (refund) {
        await this.sequences.lock(tx, [
          DocumentType.SALE_RETURN,
          DocumentType.SALE_RETURN_REFUND,
        ]);
      }
      const { value, number } = await this.sequences.next(
        tx,
        DocumentType.SALE_RETURN,
      );
      // Purchases lock sales before stock too.
      const open = dto.deduct
        ? await saleSettlement.lockOpen(tx, customerId, branchId)
        : [];
      await tx.saleReturn.create({
        data: {
          ...columns(draft),
          id,
          number,
          numberValue: value,
          branchId,
          customerId,
          paymentStatus: statusFor(totals.grandTotal, ZERO),
          createdById: user.id,
        },
      });
      const document = { id, number, branchId, customerId };
      const result = await this.move(tx, user, document, [], draft.lines);
      await tx.saleReturn.update({
        where: { id },
        data: { journalEntryId: await this.post(tx, user, draft, document) },
      });
      await this.record(
        tx,
        AuditAction.CREATED,
        null,
        (await this.row(id, tx))!,
      );
      if (refund) {
        await this.payBack(tx, user, (await this.row(id, tx))!, {
          ...refund,
          date: draft.date,
        });
      }
      const left = totals.grandTotal.minus(refund?.amount ?? 0);
      const amount = Decimal.min(left, sum(open.map(dueOf)));
      if (amount.gt(0)) {
        await this.takeOff(
          tx,
          user,
          (await this.row(id, tx))!,
          inOrder(open, draft.saleIds),
          amount,
          draft.date,
        );
      }
      return result;
    }, TRANSACTION);
    this.ledger.announce(touched);
    return this.findById(scope, id);
  }

  async update(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateSaleReturnDto,
  ): Promise<SaleReturnDetailDto> {
    const current = await this.load(scope, id);
    const draft = await this.draft(current.branchId, dto, current);
    const { grandTotal } = draft.totals;
    const touched = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current);
      const settled = decimal(locked.settledAmount);
      if (grandTotal.lt(settled)) {
        throw new ConflictException(
          `${settled.toFixed(2)} of ${locked.number} is already settled; the new total (${grandTotal.toFixed(2)}) is less. Void a refund or deduction first.`,
        );
      }
      const key = (line: {
        saleItemId: string | null;
        quantity: number;
        condition: ReturnCondition;
      }) => `${line.saleItemId}|${line.quantity}|${line.condition}`;
      const { kept, removed, added } = diffLines(
        locked.items,
        draft.lines,
        key,
        key,
      );
      const order = new Map(draft.lines.map((line, i) => [line, i + 1]));
      const result = await this.move(tx, user, locked, removed, added, (line) =>
        order.get(line)!,
      );
      for (const { existing, wanted } of kept) {
        await tx.saleReturnItem.update({
          where: { id: existing.id },
          data: {
            lineTotal: wanted.lineTotal.toFixed(4),
            note: wanted.note,
            sortOrder: order.get(wanted)!,
          },
        });
      }
      await this.reverse(tx, user, locked, 'changed');
      const saved = await tx.saleReturn.update({
        where: { id },
        data: {
          ...columns(draft),
          journalEntryId: await this.post(tx, user, draft, locked),
          paymentStatus: statusFor(grandTotal, settled),
        },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, locked, saved);
      return result;
    }, TRANSACTION);
    this.ledger.announce(touched);
    return this.findById(scope, id);
  }

  /** The goods are the customer's again; its entry is reversed. */
  async remove(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    const current = await this.load(scope, id);
    const touched = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current);
      if (locked.settledAmount.gt(0)) {
        throw new ConflictException(
          `${moneyText(locked.settledAmount)} of ${locked.number} is settled; void its refunds and deductions before deleting it.`,
        );
      }
      const result = await this.move(
        tx,
        user,
        locked,
        locked.items,
        [],
        undefined,
        true,
      );
      await this.reverse(tx, user, locked, 'deleted');
      await tx.saleReturn.update({
        where: { id },
        data: { deletedAt: new Date(), deletedById: user.id },
      });
      await this.record(tx, AuditAction.DELETED, locked, null);
      return result;
    }, TRANSACTION);
    this.ledger.announce(touched);
  }

  /** Gives money back (Laravel sale-return-payment). */
  async refund(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: PayPurchaseDto,
  ): Promise<SaleReturnDetailDto> {
    const current = await this.load(scope, id);
    const date = await this.accounting.documentDate(dto.date);
    if (date < current.date) {
      throw new BadRequestException(
        `date cannot be before ${current.number} (${toCalendarDate(current.date)}).`,
      );
    }
    const method = await this.refundMethod(
      user,
      dto.paymentMethodId,
      current.branchId,
    );
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current, false);
      await this.payBack(tx, user, locked, {
        amount: new Decimal(dto.amount),
        note: dto.note ?? null,
        method,
        date,
      });
    });
    return this.findById(scope, id);
  }

  /** Takes the return off sales the customer still owes for. */
  async deduct(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: DeductSaleReturnDto,
  ): Promise<SaleReturnDetailDto> {
    const current = await this.load(scope, id);
    const today = await this.accounting.today();
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current, false);
      const open = (
        await saleSettlement.lockOpen(tx, locked.customerId, locked.branchId)
      ).filter((d) => !dto.saleId || d.id === dto.saleId);
      const owed = sum(open.map(dueOf));
      if (owed.isZero()) {
        throw new ConflictException(
          dto.saleId
            ? 'That is not a due sale of this customer in this branch.'
            : `${locked.customer.name} owes nothing in this branch; refund it instead.`,
        );
      }
      const amount = dto.amount
        ? new Decimal(dto.amount)
        : Decimal.min(dueOfReturn(locked), owed);
      if (amount.gt(owed)) {
        throw new BadRequestException(
          `Only ${owed.toFixed(2)} is owed; ${amount.toFixed(2)} is more.`,
        );
      }
      await this.takeOff(
        tx,
        user,
        locked,
        inOrder(
          open,
          locked.items.flatMap((i) => i.saleItem?.sale.id ?? []),
        ),
        amount,
        today < locked.date ? locked.date : today,
      );
    });
    return this.findById(scope, id);
  }

  /** Takes back a refund or a deduction. */
  async voidSettlement(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    settlementId: string,
  ): Promise<SaleReturnDetailDto> {
    const current = await this.load(scope, id);
    const today = await this.accounting.today();
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current, false);
      const settlement = await tx.saleReturnSettlement.findFirst({
        where: { id: settlementId, returnId: id },
      });
      if (!settlement) {
        throw new NotFoundException('Refund or deduction not found.');
      }
      await this.voidIn(
        tx,
        user,
        locked,
        settlement,
        today < settlement.date ? settlement.date : today,
      );
    });
    return this.findById(scope, id);
  }

  /** Voids a refund (`settlementId`) and gives it again as it should be. */
  async correctIn(
    tx: Tx,
    user: AuthenticatedUser,
    current: SaleReturnRow,
    settlementId: string | null,
    to: MoneyCorrection,
  ): Promise<void> {
    let row = await this.lock(tx, current, false);
    await this.sequences.lock(tx, [DocumentType.SALE_RETURN_REFUND]);
    if (settlementId) {
      const settlement = await tx.saleReturnSettlement.findUniqueOrThrow({
        where: { id: settlementId },
      });
      await this.voidIn(tx, user, row, settlement, to.date);
      row = (await this.row(row.id, tx))!;
    }
    if (to.amount.isZero()) return;
    await this.payBack(tx, user, row, { ...to, method: to.method! });
  }

  private async voidIn(
    tx: Tx,
    user: AuthenticatedUser,
    row: SaleReturnRow,
    settlement: SaleReturnSettlement,
    date: Date,
  ): Promise<void> {
    if (settlement.status !== PaymentStatus.POSTED) {
      throw new ConflictException('It is already voided.');
    }
    const amount = decimal(settlement.amount);
    if (settlement.saleId) {
      const [sale] = await saleSettlement.lock(tx, [settlement.saleId]);
      const paid = sale.paid.minus(amount);
      await saleSettlement.setPaid(
        tx,
        sale.id,
        paid,
        statusFor(sale.total, paid),
      );
    }
    if (settlement.journalEntryId) {
      await this.posting.reverse(tx, settlement.journalEntryId, {
        date,
        sourceType: JournalSource.SaleRefundVoid,
        sourceId: row.id,
        reference: settlement.number,
        memo: `Void of a refund for ${row.number}`,
        userId: user.id,
      });
    }
    await tx.saleReturnSettlement.update({
      where: { id: settlement.id },
      data: { status: PaymentStatus.VOIDED },
    });
    await this.saveSettled(tx, row, amount.neg());
  }

  // ---------------------------------------------------------------- helpers

  private async draft(
    branchId: string,
    dto: UpdateSaleReturnDto,
    current?: SaleReturnRow,
  ): Promise<Draft> {
    const rows = await this.prisma.saleItem.findMany({
      where: {
        id: { in: dto.items.map((item) => item.saleItemId) },
        sale: { deletedAt: null, branchId },
      },
      include: {
        sale: {
          select: {
            id: true,
            number: true,
            date: true,
            customerId: true,
            customer: { select: { name: true } },
          },
        },
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const seen = new Set<string>();
    const lines = dto.items.map((item, i): ReturnLine => {
      const label = `items[${i}]`;
      const sold = byId.get(item.saleItemId);
      if (!sold) {
        throw new BadRequestException(
          `${label}: sale line not found in this branch.`,
        );
      }
      const name = sold.serial ? `Serial ${sold.serial}` : label;
      if (seen.has(sold.id)) {
        throw new BadRequestException(`${name} is listed twice.`);
      }
      seen.add(sold.id);
      if (sold.kind === SaleItemKind.TRADE_IN) {
        throw new BadRequestException(
          `${name} was bought from the customer in ${sold.sale.number}, not sold.`,
        );
      }
      if (sold.pendingSerial) {
        throw new BadRequestException(
          `${name} of ${sold.sale.number} is not bought yet; remove it from the sale instead.`,
        );
      }
      const quantity = item.quantity ?? 1;
      const here =
        current?.items.find((r) => r.saleItemId === sold.id)?.quantity ?? 0;
      const line = {
        quantity: sold.quantity,
        returned: sold.returnedQty - here,
      };
      const left = line.quantity - line.returned;
      if (quantity > left) {
        throw new ConflictException(
          sold.serial
            ? `Serial ${sold.serial} of ${sold.sale.number} is already returned.`
            : `${label}: ${sold.sale.number} has ${left} left to return; ${quantity} is more.`,
        );
      }
      const paid = decimal(sold.lineTotal);
      const lineTotal = item.unitPrice
        ? new Decimal(item.unitPrice).times(quantity)
        : shareOf(paid, line, quantity);
      const most = mostRefundable(
        paid.plus(sold.careCharge.toString()),
        line,
        quantity,
      );
      if (lineTotal.gt(most)) {
        throw new BadRequestException(
          `${name}: ${lineTotal.toFixed(2)} is more than was paid for it (${most.toFixed(2)}).`,
        );
      }
      return {
        saleItemId: sold.id,
        saleNumber: sold.sale.number,
        variantId: sold.variantId,
        serialUnitId: sold.serialUnitId,
        serial: sold.serial,
        quantity,
        condition: item.condition ?? ReturnCondition.RESELLABLE,
        lineTotal,
        note: item.note ?? null,
      };
    });
    const customerId = current?.customerId ?? rows[0].sale.customerId;
    const other = rows.find((row) => row.sale.customerId !== customerId);
    if (other) {
      throw new BadRequestException(
        `${other.sale.number} was sold to ${other.sale.customer.name}; take back goods of one customer at a time.`,
      );
    }
    const date =
      current &&
      (dto.date === undefined || dto.date === toCalendarDate(current.date))
        ? current.date
        : await this.accounting.documentDate(dto.date);
    const later = rows.find((row) => row.sale.date > date);
    if (later) {
      throw new BadRequestException(
        `date cannot be before ${later.sale.number} (${toCalendarDate(later.sale.date)}).`,
      );
    }
    const charges = PurchaseSupport.charges(dto);
    return {
      customerId,
      date,
      note: dto.note ?? null,
      charges,
      totals: computeTotals(
        lines.map((line) => ({ unitPrice: line.lineTotal, quantity: 1 })),
        charges,
      ),
      lines,
      saleIds: rows.map((row) => row.sale.id),
    };
  }

  /**
   * Gives `undone` back to the customer, takes `lines` in, and keeps the
   * sale lines' returned quantities. `keepRows` leaves the rows of a
   * deleted return in place.
   */
  private async move(
    tx: Tx,
    user: AuthenticatedUser,
    document: {
      id: string;
      number: string;
      branchId: string;
      customerId: string;
    },
    undone: ItemRow[],
    lines: ReturnLine[],
    sortOrder: (line: ReturnLine, index: number) => number = (_line, i) =>
      i + 1,
    keepRows = false,
  ): Promise<PostResult['touched']> {
    if (undone.length === 0 && lines.length === 0) return new Map();
    const { branchId } = document;
    const source = {
      type: SALE_RETURN_SOURCE,
      id: document.id,
      userId: user.id,
      details: { number: document.number },
    };
    await lockStock(tx, branchId, [
      ...lines,
      ...undone.map((item) => ({
        variantId: item.variantId,
        serial: item.serialUnit?.serial ?? null,
      })),
    ]);
    for (const item of undone) {
      if (item.serialUnitId) {
        await assertNewestSale(
          tx,
          item.saleItem?.sale.number ?? document.number,
          [{ id: item.saleItemId!, serialUnitId: item.serialUnitId }],
          true,
        );
      }
      await tx.saleItem.update({
        where: { id: item.saleItemId! },
        data: { returnedQty: { decrement: item.quantity } },
      });
    }
    const back = undone.filter((item) => !isFaulty(item));
    const given = await this.ledger.post(
      tx,
      source,
      back.map((item): StockEntry => ({
        kind: 'out',
        branchId,
        variantId: item.variantId,
        reason: StockReason.SALE_RETURN_UNDONE,
        quantity: item.quantity,
        totalCost: decimal(item.cost),
        serialUnitIds: item.serialUnitId ? [item.serialUnitId] : undefined,
        sourceLineId: item.id,
      })),
    );
    const faultyUnits = (rows: (ItemRow | ReturnLine)[]) =>
      rows.filter(isFaulty).flatMap((row) => row.serialUnitId ?? []);
    await moveFaultyUnits(tx, source, branchId, faultyUnits(undone), true);

    const sold = new Map(
      (
        await tx.saleItem.findMany({
          where: {
            id: { in: lines.map((line) => line.saleItemId) },
            sale: { deletedAt: null, customerId: document.customerId },
          },
        })
      ).map((row) => [row.id, row]),
    );
    const items = lines.map((line) => {
      const row = sold.get(line.saleItemId);
      if (!row || row.serialUnitId !== line.serialUnitId) {
        throw new ConflictException(
          `${line.saleNumber} was just changed; load it again.`,
        );
      }
      const left = row.quantity - row.returnedQty;
      if (line.quantity > left) {
        throw new ConflictException(
          line.serial
            ? `Serial ${line.serial} of ${line.saleNumber} is already returned.`
            : `${line.saleNumber} has ${left} left to return; ${line.quantity} is more.`,
        );
      }
      const cost = shareOf(
        decimal(row.cost ?? 0),
        { quantity: row.quantity, returned: row.returnedQty },
        line.quantity,
        4,
      );
      return { id: randomUUID(), line, cost };
    });
    for (const { line } of items) {
      if (line.serialUnitId) {
        await assertNewestSale(tx, line.saleNumber, [
          { id: line.saleItemId, serialUnitId: line.serialUnitId },
        ]);
      }
      await tx.saleItem.update({
        where: { id: line.saleItemId },
        data: { returnedQty: { increment: line.quantity } },
      });
    }
    const good = items.filter(({ line }) => !isFaulty(line));
    const taken = await this.ledger.post(
      tx,
      source,
      good.map(({ id, line, cost }): StockEntry => ({
        kind: 'in',
        branchId,
        variantId: line.variantId,
        reason: StockReason.SALE_RETURN,
        quantity: line.quantity,
        unitCost: cost.div(line.quantity),
        serials: line.serial ? [line.serial] : undefined,
        sourceLineId: id,
      })),
    );
    await moveFaultyUnits(tx, source, branchId, faultyUnits(lines));
    const costs = new Map(good.map(({ id }, i) => [id, taken.costs[i]]));

    if (!keepRows) {
      await tx.saleReturnItem.deleteMany({
        where: { id: { in: undone.map((item) => item.id) } },
      });
    }
    await tx.saleReturnItem.createMany({
      data: items.map(({ id, line }, index) => ({
        id,
        returnId: document.id,
        saleItemId: line.saleItemId,
        variantId: line.variantId,
        serialUnitId: line.serialUnitId,
        quantity: line.quantity,
        condition: line.condition,
        lineTotal: line.lineTotal.toFixed(4),
        cost: (costs.get(id) ?? ZERO).toFixed(4),
        note: line.note,
        sortOrder: sortOrder(line, index),
      })),
    });
    // Online orders: points for what came back go, and the other way round.
    const orders = await tx.sale.findMany({
      where: {
        orderId: { not: null },
        items: {
          some: {
            id: {
              in: [
                ...lines.map((line) => line.saleItemId),
                ...undone.flatMap((item) => item.saleItemId ?? []),
              ],
            },
          },
        },
      },
      select: { orderId: true },
      distinct: ['orderId'],
    });
    for (const { orderId } of orders) await this.loyalty.sync(tx, orderId);
    return new Map(
      [branchId].map((branch) => [
        branch,
        new Set([
          ...(given.touched.get(branch) ?? []),
          ...(taken.touched.get(branch) ?? []),
        ]),
      ]),
    );
  }

  /**
   * Dr Sales returns / Cr Receivables, and Dr Inventory / Cr Cost of goods
   * sold for what went back into stock.
   */
  private async post(
    tx: Tx,
    user: AuthenticatedUser,
    draft: Draft,
    document: { id: string; number: string; branchId: string },
  ): Promise<string | null> {
    const { _sum } = await tx.saleReturnItem.aggregate({
      where: { returnId: document.id },
      _sum: { cost: true },
    });
    const cost = decimal(_sum.cost ?? 0);
    const { grandTotal } = draft.totals;
    const lines = [
      debit({ system: SystemAccount.SALES_RETURNS }, grandTotal),
      credit({ system: SystemAccount.RECEIVABLES }, grandTotal, {
        contactId: draft.customerId,
      }),
      debit({ system: SystemAccount.INVENTORY }, cost),
      credit({ system: SystemAccount.COST_OF_GOODS_SOLD }, cost),
    ].filter((line) => line.debit.gt(0) || line.credit.gt(0));
    if (lines.length === 0) return null;
    const entry = await this.posting.post(tx, {
      branchId: document.branchId,
      date: draft.date,
      sourceType: JournalSource.SaleReturn,
      sourceId: document.id,
      reference: document.number,
      memo: draft.note,
      userId: user.id,
      lines,
    });
    return entry.id;
  }

  private async reverse(
    tx: Tx,
    user: AuthenticatedUser,
    row: SaleReturnRow,
    why: 'changed' | 'deleted',
  ): Promise<void> {
    if (!row.journalEntryId) return;
    await this.posting.reverse(tx, row.journalEntryId, {
      date: row.date,
      sourceType: JournalSource.SaleReturnReversal,
      sourceId: row.id,
      reference: row.number,
      memo: `${row.number} ${why}`,
      userId: user.id,
    });
  }

  private refundMethod(
    user: AuthenticatedUser,
    paymentMethodId: string,
    branchId: string,
  ): Promise<Method> {
    if (!hasPermission(user, 'payments:send')) {
      throw new ForbiddenException(
        'You may not refund customers (needs payments:send).',
      );
    }
    return this.support.method(paymentMethodId, branchId);
  }

  /** Dr Receivables / Cr the money account. */
  private async payBack(
    tx: Tx,
    user: AuthenticatedUser,
    row: SaleReturnRow,
    refund: {
      amount: Decimal;
      date: Date;
      note: string | null;
      method: Pick<Method, 'id' | 'directorId'>;
    },
  ): Promise<void> {
    const { amount, date, note, method } = refund;
    assertDue(row.number, dueOfReturn(row), amount);
    const { number } = await this.sequences.next(
      tx,
      DocumentType.SALE_RETURN_REFUND,
    );
    const entry = await this.posting.post(tx, {
      branchId: row.branchId,
      date,
      sourceType: JournalSource.SaleRefund,
      sourceId: row.id,
      reference: number,
      memo: note ?? `Refund for ${row.number}`,
      userId: user.id,
      lines: [
        debit({ system: SystemAccount.RECEIVABLES }, amount, {
          contactId: row.customerId,
        }),
        credit(await this.posting.moneyAccount(tx, method), amount, {
          paymentMethodId: method.id,
        }),
      ],
    });
    await tx.saleReturnSettlement.create({
      data: {
        returnId: row.id,
        number,
        date,
        amount: amount.toFixed(4),
        paymentMethodId: method.id,
        journalEntryId: entry.id,
        note,
        createdById: user.id,
      },
    });
    await this.saveSettled(tx, row, amount);
  }

  /** Both sides are the customer's receivable, so nothing is posted. */
  private async takeOff(
    tx: Tx,
    user: AuthenticatedUser,
    row: SaleReturnRow,
    sales: OpenDocument[],
    amount: Decimal,
    date: Date,
  ): Promise<void> {
    assertDue(row.number, dueOfReturn(row), amount);
    let left = amount;
    for (const sale of sales) {
      if (left.isZero()) break;
      const take = Decimal.min(left, dueOf(sale));
      left = left.minus(take);
      await tx.saleReturnSettlement.create({
        data: {
          returnId: row.id,
          date,
          amount: take.toFixed(4),
          saleId: sale.id,
          createdById: user.id,
        },
      });
      const paid = sale.paid.plus(take);
      await saleSettlement.setPaid(
        tx,
        sale.id,
        paid,
        statusFor(sale.total, paid),
      );
    }
    await this.saveSettled(tx, row, amount);
  }

  /**
   * The customer, then the row; returns it as it is now. Edits refuse a row
   * changed since it was read; settling only looks at what is due now.
   */
  private async lock(
    tx: Tx,
    current: SaleReturnRow,
    unchanged = true,
  ): Promise<SaleReturnRow> {
    await this.support.lockContacts(
      tx,
      [current.customerId],
      [current.branchId],
    );
    await tx.$queryRaw`SELECT id FROM sale_returns WHERE id = ${current.id} FOR UPDATE`;
    const row = await this.row(current.id, tx);
    if (!row) throw new NotFoundException('Sale return not found.');
    if (unchanged && row.updatedAt.getTime() !== current.updatedAt.getTime()) {
      throw new ConflictException(
        `${row.number} was just changed by someone else; load it again.`,
      );
    }
    return row;
  }

  private async saveSettled(
    tx: Tx,
    before: SaleReturnRow,
    change: Decimal,
  ): Promise<void> {
    const settled = decimal(before.settledAmount).plus(change);
    const saved = await tx.saleReturn.update({
      where: { id: before.id },
      data: {
        settledAmount: settled.toFixed(4),
        paymentStatus: statusFor(decimal(before.grandTotal), settled),
      },
      include,
    });
    await this.record(tx, AuditAction.UPDATED, before, saved);
  }

  private async record(
    tx: Tx,
    action: AuditAction,
    before: SaleReturnRow | null,
    after: SaleReturnRow | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.SaleReturn,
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

const dueOfReturn = (row: SaleReturnRow) =>
  decimal(row.grandTotal).minus(row.settledAmount.toString());

/** The sales the goods came from first, then the oldest. */
const inOrder = (open: OpenDocument[], returnedIds: string[]) =>
  open.toSorted(
    (a, b) =>
      Number(returnedIds.includes(b.id)) - Number(returnedIds.includes(a.id)) ||
      compareDocuments(a, b),
  );

function assertDue(name: string, due: Decimal, amount: Decimal): void {
  if (due.lte(0)) throw new ConflictException(`${name} is already settled.`);
  if (amount.lte(0)) throw new BadRequestException('amount must be above 0.');
  if (amount.gt(due)) {
    throw new BadRequestException(
      `${name} has ${due.toFixed(2)} due; ${amount.toFixed(2)} is more.`,
    );
  }
}

function columns(draft: Draft) {
  return {
    date: draft.date,
    note: draft.note,
    subTotal: draft.totals.subTotal.toFixed(4),
    discountType: draft.charges.discountType,
    discountValue: draft.charges.discountValue.toFixed(4),
    discountAmount: draft.totals.discountAmount.toFixed(4),
    taxAmount: draft.charges.taxAmount.toFixed(4),
    shippingCost: draft.charges.shippingCost.toFixed(4),
    grandTotal: draft.totals.grandTotal.toFixed(4),
  };
}

function toDto(
  row: Omit<SaleReturnRow, 'items' | 'journalEntry'> & {
    items: { quantity: number }[];
  },
): Plain<SaleReturnDto> {
  return {
    id: row.id,
    number: row.number,
    branch: row.branch,
    customer: row.customer,
    ...amountsOf(row, row.settledAmount),
    paymentStatus: row.paymentStatus,
    note: row.note,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: SaleReturnRow): AuditSnapshot {
  return {
    number: row.number,
    branch: row.branch.code,
    customer: `${row.customer.name} (${row.customer.phone})`,
    ...amountsOf(row, row.settledAmount),
    paymentStatus: row.paymentStatus,
    items: row.items.map(
      (i) =>
        `${i.variant.sku} ${i.serialUnit?.serial ?? `x ${i.quantity}`} ${i.condition} for ${moneyText(i.lineTotal)}`,
    ),
    note: row.note,
  };
}
