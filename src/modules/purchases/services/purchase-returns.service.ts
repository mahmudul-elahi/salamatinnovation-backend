import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  DocumentType,
  PaymentStatus,
  Prisma,
  PurchaseKind,
  StockReason,
  type PurchaseReturnSettlement,
  SystemAccount,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  mainMethod,
  paymentMethodRefSelect,
  userRefSelect,
} from '../../accounting/dto/common.dto.js';
import {
  compareDocuments,
  dueOf,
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
import { InventoryLedger } from '../../inventory/ledger/inventory-ledger.service.js';
import type { StockEntry } from '../../inventory/ledger/ledger.js';
import type {
  CreatePurchaseReturnDto,
  DeductReturnDto,
  PayPurchaseDto,
  PurchaseQueryDto,
  PurchaseReturnDetailDto,
  PurchaseReturnDto,
  PurchaseReturnListDto,
  PurchaseTransactionQueryDto,
  UpdatePurchaseReturnDto,
} from '../dto/purchase.dto.js';
import {
  type Charges,
  computeTotals,
  diffLines,
  purchaseReturnLines,
  type Totals,
} from '../purchase-math.js';
import {
  amountsOf,
  decimal,
  documentInclude,
  itemInclude,
  PurchaseSupport,
  TRANSACTION,
} from './purchase-support.js';
import { settlementSource, statusFor } from './purchases.service.js';

type Tx = Prisma.TransactionClient;

/**
 * Trade-ins don't go back to the customer, and a unit taken back in trade
 * no longer goes back to the supplier it first came from.
 */
export const returnable = {
  OR: [
    { serialUnitId: null },
    {
      serialUnit: {
        purchaseItems: {
          none: {
            purchase: { kind: PurchaseKind.EXCHANGE, deletedAt: null },
          },
        },
      },
    },
  ],
} satisfies Prisma.PurchaseItemWhereInput;

/** The source of its stock movements. */
export const PURCHASE_RETURN_SOURCE = 'PURCHASE_RETURN';

const include = {
  ...documentInclude,
  items: {
    include: {
      ...itemInclude,
      purchaseItem: {
        select: {
          purchase: { select: { id: true, number: true, branchId: true } },
        },
      },
    },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.PurchaseReturnInclude;

export type PurchaseReturnRow = Prisma.PurchaseReturnGetPayload<{
  include: typeof include;
}>;
type ItemRow = PurchaseReturnRow['items'][number];

interface ReturnLine {
  purchaseItemId: string;
  variantId: string;
  serialUnitId: string | null;
  quantity: number;
  unitPrice: Decimal;
  note: string | null;
}

interface Draft {
  supplierId: string;
  /** Branches of the purchases the goods came from. */
  purchaseBranchIds: string[];
  date: Date;
  note: string | null;
  charges: Charges;
  totals: Totals;
  lines: ReturnLine[];
}

/**
 * Goods sent back to a supplier (Laravel PurchaseReturnService). They leave
 * stock and the supplier owes us the total, as a debit on their payable
 * account, until it is refunded or taken off a purchase we still owe.
 *
 * Locks: the supplier in the return's and the purchases' branches, the
 * return, the purchase lines, then stock; the journal comes last.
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
export class PurchaseReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequenceService,
    private readonly posting: PostingService,
    private readonly accounting: AccountingSupport,
    private readonly ledger: InventoryLedger,
    private readonly support: PurchaseSupport,
  ) {}

  // ------------------------------------------------------------------ reads

  async list(
    scope: BranchScope,
    query: PurchaseQueryDto,
  ): Promise<PurchaseReturnListDto> {
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const contains = (value: string) =>
      ({ contains: value, mode: 'insensitive' }) as const;
    const where: Prisma.PurchaseReturnWhereInput = {
      ...AccountingSupport.where(
        this.accounting.branches(scope, query.branchId),
      ),
      deletedAt: null,
      supplierId: query.supplierId,
      paymentStatus: query.paymentStatus,
      date: { gte: from ?? undefined, lte: to ?? undefined },
      ...(query.brandId && {
        items: { some: { variant: { product: { brandId: query.brandId } } } },
      }),
      ...(search && {
        OR: [
          { number: contains(search) },
          { note: contains(search) },
          { supplier: { name: contains(search) } },
          { supplier: { businessName: contains(search) } },
          {
            items: {
              some: {
                serialUnit: { serial: { contains: search.toUpperCase() } },
              },
            },
          },
        ],
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, totals, units] = await Promise.all([
      this.prisma.purchaseReturn.findMany({
        where,
        include: {
          ...documentInclude,
          items: { select: { quantity: true } },
          ...refundsInclude,
        },
        orderBy: [{ date: order }, { numberValue: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.purchaseReturn.aggregate({
        where,
        _count: true,
        _sum: { grandTotal: true, settledAmount: true },
      }),
      this.prisma.purchaseReturnItem.aggregate({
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

  async findById(
    scope: BranchScope,
    id: string,
  ): Promise<PurchaseReturnDetailDto> {
    const row = await this.load(scope, id);
    const settlements = await this.prisma.purchaseReturnSettlement.findMany({
      where: { returnId: id },
      include: {
        paymentMethod: { select: paymentMethodRefSelect },
        journalEntry: { select: { number: true } },
        purchase: { select: { number: true } },
        createdBy: { select: userRefSelect },
      },
      orderBy: { createdAt: 'asc' },
    });
    return {
      ...toDto(row),
      items: row.items.map((item) => ({
        id: item.id,
        purchaseItemId: item.purchaseItemId,
        purchase: item.purchaseItem && {
          id: item.purchaseItem.purchase.id,
          number: item.purchaseItem.purchase.number,
        },
        variant: toStockVariant(item.variant),
        serial: item.serialUnit,
        quantity: item.quantity,
        unitPrice: moneyText(item.unitPrice)!,
        lineTotal: moneyText(item.unitPrice.times(item.quantity))!,
        note: item.note,
      })),
      payments: settlements.map((s) => ({
        id: s.id,
        type: s.purchase ? ('RETURN_DEDUCTION' as const) : ('REFUND' as const),
        number: (s.purchase ?? s.journalEntry)!.number,
        date: toCalendarDate(s.date),
        amount: moneyText(s.amount)!,
        paymentMethod: s.paymentMethod,
        note: s.note,
        status: s.status,
        createdBy: s.createdBy,
      })),
      bill: await this.support.bill(row.bill),
      journalEntry: row.journalEntry,
    };
  }

  async load(scope: BranchScope, id: string): Promise<PurchaseReturnRow> {
    const row = await this.row(id);
    if (!row || !scope.canAccess(row.branchId)) {
      throw new NotFoundException('Purchase return not found.');
    }
    return row;
  }

  /** Without access checks (document workers check in prepare). */
  row(id: string, db: Tx = this.prisma): Promise<PurchaseReturnRow | null> {
    return db.purchaseReturn.findFirst({
      where: { id, deletedAt: null },
      include,
    });
  }

  /** Refunds, and what was taken off purchases. */
  transactions(scope: BranchScope, query: PurchaseTransactionQueryDto) {
    return this.support.transactions(
      scope,
      query,
      Prisma.sql`
        SELECT "returnId" AS "documentId", date, amount, "paymentMethodId", "createdAt"
        FROM purchase_return_settlements WHERE status = 'POSTED'`,
      Prisma.sql`
        SELECT id, number, "branchId", "supplierId", "grandTotal" AS total, "settledAmount" AS paid
        FROM purchase_returns WHERE "deletedAt" IS NULL`,
    );
  }

  // ----------------------------------------------------------------- writes

  async create(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreatePurchaseReturnDto,
  ): Promise<PurchaseReturnDetailDto> {
    const branchId = scope.require();
    const draft = await this.draft(branchId, dto);
    const id = randomUUID();
    const touched = await this.prisma.$transaction(async (tx) => {
      await this.support.lockContacts(
        tx,
        [draft.supplierId],
        [branchId, ...draft.purchaseBranchIds],
      );
      const { value, number } = await this.sequences.next(
        tx,
        DocumentType.PURCHASE_RETURN,
      );
      await tx.purchaseReturn.create({
        data: {
          ...columns(draft),
          id,
          number,
          numberValue: value,
          branchId,
          supplierId: draft.supplierId,
          paymentStatus: statusFor(draft.totals.grandTotal, new Decimal(0)),
          createdById: user.id,
        },
      });
      const { supplierId } = draft;
      const document = { id, number, branchId, supplierId };
      const result = await this.move(tx, user, document, [], draft.lines);
      await tx.purchaseReturn.update({
        where: { id },
        data: { journalEntryId: await this.post(tx, user, draft, document) },
      });
      await this.record(
        tx,
        AuditAction.CREATED,
        null,
        (await this.row(id, tx))!,
      );
      return result;
    }, TRANSACTION);
    this.ledger.announce(touched);
    return this.findById(scope, id);
  }

  async update(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdatePurchaseReturnDto,
  ): Promise<PurchaseReturnDetailDto> {
    const current = await this.load(scope, id);
    const draft = await this.draft(current.branchId, dto, current);
    const { grandTotal } = draft.totals;
    const touched = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current, draft.purchaseBranchIds);
      const settled = decimal(locked.settledAmount);
      if (grandTotal.lt(settled)) {
        throw new ConflictException(
          `${settled.toFixed(2)} of ${locked.number} is already settled; the new total (${grandTotal.toFixed(2)}) is less. Void a refund or deduction first.`,
        );
      }
      const { kept, removed, added } = diffLines(
        locked.items,
        draft.lines,
        (item) => `${item.purchaseItemId}|${item.quantity}`,
        (line) => `${line.purchaseItemId}|${line.quantity}`,
      );
      const order = new Map(draft.lines.map((line, i) => [line, i + 1]));
      const result = await this.move(tx, user, locked, removed, added, (line) =>
        order.get(line)!,
      );
      for (const { existing, wanted } of kept) {
        await tx.purchaseReturnItem.update({
          where: { id: existing.id },
          data: {
            unitPrice: wanted.unitPrice.toFixed(4),
            note: wanted.note,
            sortOrder: order.get(wanted)!,
          },
        });
      }
      let { journalEntryId } = locked;
      if (
        removed.length > 0 ||
        added.length > 0 ||
        !grandTotal.eq(locked.grandTotal.toString()) ||
        draft.date.getTime() !== locked.date.getTime()
      ) {
        await this.reverse(tx, user, locked, 'changed');
        journalEntryId = await this.post(tx, user, draft, locked);
      }
      const saved = await tx.purchaseReturn.update({
        where: { id },
        data: {
          ...columns(draft),
          journalEntryId,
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

  /** Puts the goods back into stock and reverses its entry. */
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
      await tx.purchaseReturn.update({
        where: { id },
        data: { deletedAt: new Date(), deletedById: user.id },
      });
      await this.record(tx, AuditAction.DELETED, locked, null);
      return result;
    }, TRANSACTION);
    this.ledger.announce(touched);
  }

  /** Money the supplier gave back (Laravel purchase-return-payment). */
  async refund(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: PayPurchaseDto,
  ): Promise<PurchaseReturnDetailDto> {
    const current = await this.load(scope, id);
    const amount = new Decimal(dto.amount);
    const date = await this.accounting.documentDate(dto.date);
    if (date < current.date) {
      throw new BadRequestException(
        `date cannot be before ${current.number} (${toCalendarDate(current.date)}).`,
      );
    }
    const method = await this.support.method(
      dto.paymentMethodId,
      current.branchId,
    );
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current, [], false);
      await this.takeRefund(tx, user, locked, {
        amount,
        method,
        date,
        note: dto.note ?? null,
      });
    });
    return this.findById(scope, id);
  }

  /** Dr the money account / Cr Payables. */
  private async takeRefund(
    tx: Tx,
    user: AuthenticatedUser,
    row: PurchaseReturnRow,
    refund: {
      amount: Decimal;
      method: { id: string; directorId: string | null };
      date: Date;
      note: string | null;
    },
  ): Promise<void> {
    const { amount, method, date, note } = refund;
    assertDue(row, amount);
    const entry = await this.posting.post(tx, {
      branchId: row.branchId,
      date,
      sourceType: JournalSource.PurchaseRefund,
      sourceId: row.id,
      reference: row.number,
      memo: note ?? `Refund from ${row.supplier.name}`,
      userId: user.id,
      lines: [
        debit(await this.posting.moneyAccount(tx, method), amount, {
          paymentMethodId: method.id,
        }),
        credit({ system: SystemAccount.PAYABLES }, amount, {
          contactId: row.supplierId,
        }),
      ],
    });
    await tx.purchaseReturnSettlement.create({
      data: {
        returnId: row.id,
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

  /** Takes the return off purchases we still owe this supplier for. */
  async deduct(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: DeductReturnDto,
  ): Promise<PurchaseReturnDetailDto> {
    const current = await this.load(scope, id);
    const today = await this.accounting.today();
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current, [], false);
      const open = (
        await settlementSource.lockOpen(tx, locked.supplierId, locked.branchId)
      )
        .filter((d) => !dto.purchaseId || d.id === dto.purchaseId)
        .sort(compareDocuments);
      const owed = sum(open.map(dueOf));
      const due = decimal(locked.grandTotal).minus(
        locked.settledAmount.toString(),
      );
      const amount = dto.amount
        ? new Decimal(dto.amount)
        : Decimal.min(due, owed);
      if (owed.isZero()) {
        throw new ConflictException(
          dto.purchaseId
            ? 'That is not a due purchase of this supplier in this branch.'
            : `Nothing is owed to ${locked.supplier.name} in this branch; record a refund instead.`,
        );
      }
      assertDue(locked, amount);
      if (amount.gt(owed)) {
        throw new BadRequestException(
          `Only ${owed.toFixed(2)} is owed; ${amount.toFixed(2)} is more.`,
        );
      }
      let left = amount;
      for (const purchase of open) {
        if (left.isZero()) break;
        const take = Decimal.min(left, dueOf(purchase));
        left = left.minus(take);
        await tx.purchaseReturnSettlement.create({
          data: {
            returnId: id,
            date: today < locked.date ? locked.date : today,
            amount: take.toFixed(4),
            purchaseId: purchase.id,
            createdById: user.id,
          },
        });
        const paid = purchase.paid.plus(take);
        await settlementSource.setPaid(
          tx,
          purchase.id,
          paid,
          statusFor(purchase.total, paid),
        );
      }
      await this.saveSettled(tx, locked, amount);
    });
    return this.findById(scope, id);
  }

  /** Takes back a refund or a deduction. */
  async voidSettlement(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    settlementId: string,
  ): Promise<PurchaseReturnDetailDto> {
    const current = await this.load(scope, id);
    const today = await this.accounting.today();
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current, [], false);
      const settlement = await tx.purchaseReturnSettlement.findFirst({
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

  /** Voids a refund (`settlementId`) and records it again as it should be. */
  async correctIn(
    tx: Tx,
    user: AuthenticatedUser,
    current: PurchaseReturnRow,
    settlementId: string | null,
    to: MoneyCorrection,
  ): Promise<void> {
    let row = await this.lock(tx, current, [], false);
    if (settlementId) {
      const settlement = await tx.purchaseReturnSettlement.findUniqueOrThrow({
        where: { id: settlementId },
      });
      await this.voidIn(tx, user, row, settlement, to.date);
      row = (await this.row(row.id, tx))!;
    }
    if (to.amount.isZero()) return;
    await this.takeRefund(tx, user, row, { ...to, method: to.method! });
  }

  private async voidIn(
    tx: Tx,
    user: AuthenticatedUser,
    row: PurchaseReturnRow,
    settlement: PurchaseReturnSettlement,
    date: Date,
  ): Promise<void> {
    if (settlement.status !== PaymentStatus.POSTED) {
      throw new ConflictException('It is already voided.');
    }
    const amount = decimal(settlement.amount);
    if (settlement.journalEntryId) {
      await this.posting.reverse(tx, settlement.journalEntryId, {
        date,
        sourceType: JournalSource.PurchaseRefundVoid,
        sourceId: row.id,
        reference: row.number,
        memo: `Void of a refund for ${row.number}`,
        userId: user.id,
      });
    }
    if (settlement.purchaseId) {
      const [purchase] = await settlementSource.lock(tx, [
        settlement.purchaseId,
      ]);
      const paid = purchase.paid.minus(amount);
      await settlementSource.setPaid(
        tx,
        purchase.id,
        paid,
        statusFor(purchase.total, paid),
      );
    }
    await tx.purchaseReturnSettlement.update({
      where: { id: settlement.id },
      data: { status: PaymentStatus.VOIDED },
    });
    await this.saveSettled(tx, row, amount.neg());
  }

  async setBill(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    file: FileToUpload | null,
  ): Promise<PurchaseReturnDetailDto> {
    const current = await this.load(scope, id);
    const save = (billFileId: string | null, name: string | null) =>
      this.prisma.$transaction(async (tx) => {
        await tx.purchaseReturn.update({ where: { id }, data: { billFileId } });
        await this.audit.record(
          {
            entityType: AuditEntity.PurchaseReturn,
            entityId: id,
            entityLabel: current.number,
            action: AuditAction.UPDATED,
            before: { bill: current.bill?.originalName ?? null },
            after: { bill: name },
          },
          tx,
        );
      });
    if (file) {
      await this.support.replaceBill(user.id, file, current.billFileId, save);
    } else if (current.billFileId) {
      await save(null, null);
      await this.support.discard(current.billFileId);
    }
    return this.findById(scope, id);
  }

  // ---------------------------------------------------------------- helpers

  private async draft(
    branchId: string,
    dto: UpdatePurchaseReturnDto,
    current?: PurchaseReturnRow,
  ): Promise<Draft> {
    const ids = dto.items.map((item) => item.purchaseItemId);
    const rows = await this.prisma.purchaseItem.findMany({
      where: { id: { in: ids }, purchase: { deletedAt: null }, ...returnable },
      include: {
        variant: { select: { sku: true } },
        serialUnit: { select: { branchId: true, serial: true } },
        purchase: {
          select: {
            kind: true,
            number: true,
            branchId: true,
            supplierId: true,
            supplier: { select: { name: true } },
          },
        },
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const seen = new Set<string>();
    const lines = dto.items.map((item, i): ReturnLine => {
      const label = `items[${i}]`;
      const bought = byId.get(item.purchaseItemId);
      // Only goods of this branch: the unit is here, was bought here, or is
      // on this return already.
      const here =
        current?.items.some((i) => i.purchaseItemId === bought?.id) ||
        bought?.purchase.branchId === branchId ||
        bought?.serialUnit?.branchId === branchId;
      if (!bought || !here) {
        throw new BadRequestException(
          `${label}: purchase line not found in this branch.`,
        );
      }
      if (seen.has(bought.id)) {
        throw new BadRequestException(
          `${label}: the purchase line is listed twice.`,
        );
      }
      seen.add(bought.id);
      const quantity = item.quantity ?? 1;
      if (bought.serialUnitId && quantity !== 1) {
        throw new BadRequestException(
          `${label}: serial ${bought.serialUnit!.serial} is one unit.`,
        );
      }
      return {
        purchaseItemId: bought.id,
        variantId: bought.variantId,
        serialUnitId: bought.serialUnitId,
        quantity,
        unitPrice: new Decimal(item.unitPrice ?? bought.unitPrice.toString()),
        note: item.note ?? null,
      };
    });
    if (rows.some((row) => row.purchase.kind === PurchaseKind.EXCHANGE)) {
      throw new BadRequestException('A trade-in cannot be returned.');
    }
    const supplierId =
      current?.supplierId ?? byId.get(ids[0])!.purchase.supplierId;
    if (!supplierId) {
      throw new BadRequestException(
        `${byId.get(ids[0])!.purchase.number} has no supplier to return goods to.`,
      );
    }
    const other = rows.find((row) => row.purchase.supplierId !== supplierId);
    if (other) {
      throw new BadRequestException(
        `${other.serialUnit?.serial ?? other.variant.sku} was bought from ${other.purchase.supplier?.name ?? 'no supplier'}; return goods to one supplier at a time.`,
      );
    }
    const charges = PurchaseSupport.charges(dto);
    const totals = computeTotals(lines, charges);
    const sameDay =
      current &&
      (dto.date === undefined || dto.date === toCalendarDate(current.date));
    return {
      supplierId,
      purchaseBranchIds: rows.map((row) => row.purchase.branchId),
      date: sameDay
        ? current.date
        : await this.accounting.documentDate(dto.date),
      note: dto.note ?? null,
      charges,
      totals,
      lines,
    };
  }

  /**
   * Brings `back` into stock at the cost it left with, sends `out` away,
   * and keeps the purchase lines' returned quantities. `keepRows` leaves
   * the rows of a deleted return in place.
   */
  private async move(
    tx: Tx,
    user: AuthenticatedUser,
    document: {
      id: string;
      number: string;
      branchId: string;
      supplierId: string;
    },
    back: ItemRow[],
    out: ReturnLine[],
    sortOrder: (line: ReturnLine, index: number) => number = (_line, i) =>
      i + 1,
    keepRows = false,
  ) {
    if (back.length === 0 && out.length === 0) return new Map();
    const purchaseItemIds = [...back, ...out].map((l) => l.purchaseItemId!);
    await tx.$queryRaw`
      SELECT id FROM purchase_items WHERE id = ANY(${purchaseItemIds}::text[]) ORDER BY id FOR UPDATE`;
    for (const item of back) {
      await tx.purchaseItem.update({
        where: { id: item.purchaseItemId! },
        data: { returnedQty: { decrement: item.quantity } },
      });
    }
    const bought = new Map(
      (
        await tx.purchaseItem.findMany({
          where: { id: { in: purchaseItemIds }, purchase: { deletedAt: null } },
          include: {
            ...itemInclude,
            purchase: { select: { number: true, supplierId: true } },
          },
        })
      ).map((row) => [row.id, row]),
    );
    for (const line of out) {
      const row = bought.get(line.purchaseItemId);
      if (row?.purchase.supplierId !== document.supplierId) {
        throw new ConflictException(
          'A purchase on this return was just changed; load it again.',
        );
      }
      const left = row.quantity - row.returnedQty;
      if (line.quantity > left) {
        throw new ConflictException(
          row.serialUnit
            ? `Serial ${row.serialUnit.serial} of ${row.purchase.number} is already returned.`
            : `${row.purchase.number} has ${left} of ${row.variant.sku} left to return; ${line.quantity} is more.`,
        );
      }
      await tx.purchaseItem.update({
        where: { id: line.purchaseItemId },
        data: { returnedQty: { increment: line.quantity } },
      });
    }

    const items = out.map((line) => ({ id: randomUUID(), line }));
    const entries: StockEntry[] = [
      ...back.map((item): StockEntry => ({
        kind: 'in',
        branchId: document.branchId,
        variantId: item.variantId,
        reason: StockReason.PURCHASE_RETURN_UNDONE,
        quantity: item.quantity,
        unitCost: decimal(item.cost).div(item.quantity),
        serials: item.serialUnit ? [item.serialUnit.serial] : undefined,
        sourceLineId: item.id,
      })),
      ...items.map(({ id, line }): StockEntry => ({
        kind: 'out',
        branchId: document.branchId,
        variantId: line.variantId,
        reason: StockReason.PURCHASE_RETURN,
        quantity: line.quantity,
        serialUnitIds: line.serialUnitId ? [line.serialUnitId] : undefined,
        sourceLineId: id,
      })),
    ];
    const { touched, costs } = await this.ledger.post(
      tx,
      {
        type: PURCHASE_RETURN_SOURCE,
        id: document.id,
        userId: user.id,
        details: { number: document.number },
      },
      entries,
    );
    if (!keepRows) {
      await tx.purchaseReturnItem.deleteMany({
        where: { id: { in: back.map((item) => item.id) } },
      });
    }
    await tx.purchaseReturnItem.createMany({
      data: items.map(({ id, line }, index) => ({
        id,
        returnId: document.id,
        purchaseItemId: line.purchaseItemId,
        variantId: line.variantId,
        serialUnitId: line.serialUnitId,
        quantity: line.quantity,
        unitPrice: line.unitPrice.toFixed(4),
        cost: costs[back.length + index].toFixed(4),
        note: line.note,
        sortOrder: sortOrder(line, index),
      })),
    });
    return touched;
  }

  /** Posts it from the saved lines' costs. */
  private async post(
    tx: Tx,
    user: AuthenticatedUser,
    draft: Draft,
    document: { id: string; number: string; branchId: string },
  ): Promise<string | null> {
    const { _sum } = await tx.purchaseReturnItem.aggregate({
      where: { returnId: document.id },
      _sum: { cost: true },
    });
    const lines = purchaseReturnLines(
      draft.supplierId,
      draft.totals.grandTotal,
      decimal(_sum.cost ?? 0),
    );
    if (lines.length === 0) return null;
    const entry = await this.posting.post(tx, {
      branchId: document.branchId,
      date: draft.date,
      sourceType: JournalSource.PurchaseReturn,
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
    row: PurchaseReturnRow,
    why: 'changed' | 'deleted',
  ): Promise<void> {
    if (!row.journalEntryId) return;
    await this.posting.reverse(tx, row.journalEntryId, {
      date: row.date,
      sourceType: JournalSource.PurchaseReturnReversal,
      sourceId: row.id,
      reference: row.number,
      memo: `${row.number} ${why}`,
      userId: user.id,
    });
  }

  /**
   * The supplier, then the row; returns it as it is now. Edits refuse a row
   * changed since it was read; settling only looks at what is due now.
   */
  private async lock(
    tx: Tx,
    current: PurchaseReturnRow,
    alsoBranches: string[] = [],
    unchanged = true,
  ): Promise<PurchaseReturnRow> {
    await this.support.lockContacts(
      tx,
      [current.supplierId],
      [
        current.branchId,
        ...alsoBranches,
        ...current.items.flatMap(
          (i) => i.purchaseItem?.purchase.branchId ?? [],
        ),
      ],
    );
    await tx.$queryRaw`SELECT id FROM purchase_returns WHERE id = ${current.id} FOR UPDATE`;
    const row = await this.row(current.id, tx);
    if (!row) throw new NotFoundException('Purchase return not found.');
    if (unchanged && row.updatedAt.getTime() !== current.updatedAt.getTime()) {
      throw new ConflictException(
        `${row.number} was just changed by someone else; load it again.`,
      );
    }
    return row;
  }

  private async saveSettled(
    tx: Tx,
    before: PurchaseReturnRow,
    change: Decimal,
  ): Promise<void> {
    const settled = decimal(before.settledAmount).plus(change);
    const saved = await tx.purchaseReturn.update({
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
    before: PurchaseReturnRow | null,
    after: PurchaseReturnRow | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.PurchaseReturn,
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

function assertDue(row: PurchaseReturnRow, amount: Decimal): void {
  const due = decimal(row.grandTotal).minus(row.settledAmount.toString());
  if (due.lte(0)) {
    throw new ConflictException(`${row.number} is already settled.`);
  }
  if (amount.lte(0)) throw new BadRequestException('amount must be above 0.');
  if (amount.gt(due)) {
    throw new BadRequestException(
      `${row.number} has ${due.toFixed(2)} due; ${amount.toFixed(2)} is more.`,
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
  row: Omit<PurchaseReturnRow, 'items'> & { items: { quantity: number }[] },
): Plain<PurchaseReturnDto> {
  return {
    id: row.id,
    number: row.number,
    branch: row.branch,
    supplier: row.supplier,
    ...amountsOf(row, row.settledAmount),
    paymentStatus: row.paymentStatus,
    note: row.note,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: PurchaseReturnRow): AuditSnapshot {
  return {
    number: row.number,
    branch: row.branch.code,
    supplier: `${row.supplier.name} (${row.supplier.phone})`,
    ...amountsOf(row, row.settledAmount),
    paymentStatus: row.paymentStatus,
    items: row.items.map(
      (i) =>
        `${i.variant.sku} ${i.serialUnit?.serial ?? `x ${i.quantity}`} at ${moneyText(i.unitPrice)}`,
    ),
    note: row.note,
  };
}
