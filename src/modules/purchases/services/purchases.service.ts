import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import {
  AuditAction,
  DocPaymentStatus,
  DocumentType,
  PaymentDirection,
  Prisma,
  PurchaseKind,
  StockReason,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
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
  paymentMethodRefSelect,
  userRefSelect,
} from '../../accounting/dto/common.dto.js';
import { type OpenDocument, sum } from '../../accounting/ledger/allocation.js';
import { JournalSource } from '../../accounting/ledger/journal-sources.js';
import {
  entryDate,
  PostingService,
} from '../../accounting/ledger/posting.service.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import {
  type MoneyCorrection,
  PAYMENT_SERIES,
  PaymentsService,
  type PreparedMove,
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
import { toStockVariant } from '../../inventory/dto/common.dto.js';
import { BackordersService } from '../../sales/backorders.service.js';
import { InventoryLedger } from '../../inventory/ledger/inventory-ledger.service.js';
import {
  type LedgerSource,
  lockStock,
  type PostResult,
  type StockEntry,
} from '../../inventory/ledger/ledger.js';
import type {
  CreatePurchaseDto,
  CreateUnrecordedPurchaseDto,
  PayPurchaseDto,
  PurchaseDetailDto,
  PurchaseDto,
  PurchaseListDto,
  PurchasePaymentDto,
  PurchaseQueryDto,
  PurchaseTransactionQueryDto,
  UpdatePurchaseDto,
  UpdateUnrecordedPurchaseDto,
} from '../dto/purchase.dto.js';
import {
  type Charges,
  computeTotals,
  diffLines,
  landedCosts,
  purchaseLines,
  type Totals,
} from '../purchase-math.js';
import {
  amountsOf,
  decimal,
  documentInclude,
  itemInclude,
  PurchaseSupport,
  TRANSACTION,
  type WantedLine,
} from './purchase-support.js';

type Tx = Prisma.TransactionClient;

/** Settlement type, and the source of its stock movements. */
export const PURCHASE_SOURCE = 'PURCHASE';

const include = {
  ...documentInclude,
  paymentMethod: { select: { ...paymentMethodRefSelect, directorId: true } },
  items: { include: itemInclude, orderBy: { sortOrder: 'asc' } },
} satisfies Prisma.PurchaseInclude;

export type PurchaseRow = Prisma.PurchaseGetPayload<{
  include: typeof include;
}>;
type ItemRow = PurchaseRow['items'][number];

interface CostedLine extends WantedLine {
  landedCost: Decimal;
}

/** A purchase checked and worked out, before it is saved. */
interface Draft {
  kind: PurchaseKind;
  branchId: string;
  supplierId: string | null;
  supplierRef: string | null;
  boughtFrom: string | null;
  method: { id: string; directorId: string | null } | null;
  date: Date;
  note: string | null;
  charges: Charges;
  totals: Totals;
  lines: CostedLine[];
}

/**
 * Stock bought (Laravel PurchaseService): the goods go into stock at their
 * landed cost, the supplier is owed the total, and payments settle it.
 *
 * An edit takes out of stock only the lines that changed and puts the new
 * ones in; one whose goods were sold, moved or returned since can't change
 * (409). Journal reversals carry the purchase's own date, as in finance.
 *
 * Locks: the supplier (as payments do), the purchase row, number series,
 * then stock; the journal comes last.
 */
@Injectable()
export class PurchasesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequenceService,
    private readonly posting: PostingService,
    private readonly settlements: SettlementRegistry,
    private readonly payments: PaymentsService,
    private readonly accounting: AccountingSupport,
    private readonly ledger: InventoryLedger,
    private readonly support: PurchaseSupport,
    private readonly backorders: BackordersService,
  ) {}

  /** Supplier payments pay due purchases, oldest first. */
  onModuleInit(): void {
    this.settlements.register(settlementSource);
  }

  // ------------------------------------------------------------------ reads

  async list(
    scope: BranchScope,
    kinds: PurchaseKind[],
    query: PurchaseQueryDto,
  ): Promise<PurchaseListDto> {
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const contains = (value: string) =>
      ({ contains: value, mode: 'insensitive' }) as const;
    const where: Prisma.PurchaseWhereInput = {
      ...AccountingSupport.where(
        this.accounting.branches(scope, query.branchId),
      ),
      kind: { in: kinds },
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
          { supplierRef: contains(search) },
          { boughtFrom: contains(search) },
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
      this.prisma.purchase.findMany({
        where,
        include: {
          ...include,
          items: { select: { quantity: true } },
        },
        orderBy: [{ date: order }, { numberValue: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.purchase.aggregate({
        where,
        _count: true,
        _sum: { grandTotal: true, paidAmount: true },
      }),
      this.prisma.purchaseItem.aggregate({
        where: { purchase: where },
        _sum: { quantity: true },
      }),
    ]);
    const total = decimal(totals._sum.grandTotal ?? 0);
    const paid = decimal(totals._sum.paidAmount ?? 0);
    return {
      ...createPaginatedResult(
        rows.map(toDto),
        totals._count,
        query.page,
        query.limit,
      ),
      totals: {
        quantity: units._sum.quantity ?? 0,
        grandTotal: total.toFixed(2),
        paid: paid.toFixed(2),
        due: total.minus(paid).toFixed(2),
      },
    };
  }

  async findById(
    scope: BranchScope,
    kinds: PurchaseKind | PurchaseKind[],
    id: string,
  ): Promise<PurchaseDetailDto> {
    const row = await this.load(scope, id, kinds);
    const [allocations, deductions] = await Promise.all([
      this.prisma.paymentAllocation.findMany({
        where: { documentType: PURCHASE_SOURCE, documentId: id },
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
      this.prisma.purchaseReturnSettlement.findMany({
        where: { purchaseId: id },
        include: {
          return: { select: { number: true } },
          createdBy: { select: userRefSelect },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const payments: PurchasePaymentDto[] = [
      ...allocations.map(({ payment, amount }) => ({
        id: payment.id,
        type: 'PAYMENT' as const,
        number: payment.number,
        date: toCalendarDate(payment.date),
        amount: moneyText(amount)!,
        paymentMethod: payment.paymentMethod,
        note: payment.note,
        status: payment.status,
        createdBy: payment.createdBy,
      })),
      ...deductions.map((d) => ({
        id: d.id,
        type: 'RETURN_DEDUCTION' as const,
        number: d.return.number,
        date: toCalendarDate(d.date),
        amount: moneyText(d.amount)!,
        paymentMethod: null,
        note: d.note,
        status: d.status,
        createdBy: d.createdBy,
      })),
    ];
    return {
      ...toDto(row),
      items: row.items.map((item) => ({
        id: item.id,
        variant: toStockVariant(item.variant),
        serial: item.serialUnit,
        quantity: item.quantity,
        unitPrice: moneyText(item.unitPrice)!,
        lineTotal: moneyText(item.unitPrice.times(item.quantity))!,
        landedUnitCost: item.landedCost.div(item.quantity).toFixed(4),
        returnedQuantity: item.returnedQty,
        note: item.note,
      })),
      payments,
      bill: await this.support.bill(row.bill),
      journalEntry: row.journalEntry,
    };
  }

  /** The purchase, if the user works in its branch; else 404. */
  async load(
    scope: BranchScope,
    id: string,
    kinds?: PurchaseKind | PurchaseKind[],
  ): Promise<PurchaseRow> {
    const row = await this.row(id);
    if (
      !row ||
      !scope.canAccess(row.branchId) ||
      (kinds && ![kinds].flat().includes(row.kind))
    ) {
      throw new NotFoundException('Purchase not found.');
    }
    return row;
  }

  /** Without access checks (document workers check in prepare). */
  row(id: string, db: Tx = this.prisma): Promise<PurchaseRow | null> {
    return db.purchase.findFirst({ where: { id, deletedAt: null }, include });
  }

  /** Money paid for purchases, and returned goods taken off them. */
  transactions(scope: BranchScope, query: PurchaseTransactionQueryDto) {
    return this.support.transactions(
      scope,
      query,
      Prisma.sql`
        SELECT p.id AS "documentId", p.date, p."grandTotal" AS amount, p."paymentMethodId", p."createdAt"
        FROM purchases p WHERE p."paymentMethodId" IS NOT NULL AND p."grandTotal" > 0
        UNION ALL
        SELECT a."documentId", p.date, a.amount, p."paymentMethodId", p."createdAt"
        FROM payment_allocations a JOIN payments p ON p.id = a."paymentId"
        WHERE a."documentType" = ${PURCHASE_SOURCE} AND p.status = 'POSTED'
        UNION ALL
        SELECT s."purchaseId", s.date, s.amount, NULL, s."createdAt"
        FROM purchase_return_settlements s
        WHERE s."purchaseId" IS NOT NULL AND s.status = 'POSTED'`,
      Prisma.sql`
        SELECT id, number, "branchId", "supplierId", "grandTotal" AS total, "paidAmount" AS paid
        FROM purchases WHERE "deletedAt" IS NULL`,
    );
  }

  // ----------------------------------------------------------------- writes

  async create(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreatePurchaseDto,
  ): Promise<PurchaseDetailDto> {
    const branchId = scope.require();
    const draft = await this.draft(branchId, dto);
    const payments = dto.payments ?? [];
    const paying = sum(payments.map((p) => new Decimal(p.amount)));
    if (paying.gt(draft.totals.grandTotal)) {
      throw new BadRequestException(
        `The payments add up to ${paying.toFixed(2)}, more than the total of ${draft.totals.grandTotal.toFixed(2)}.`,
      );
    }
    const prepared: PreparedMove[] = [];
    for (const payment of payments) {
      prepared.push(
        await this.payments.prepare(user, branchId, {
          paymentMethodId: payment.paymentMethodId,
          amount: payment.amount,
          note: payment.note,
          direction: PaymentDirection.OUT,
          contactId: dto.supplierId,
          date: toCalendarDate(draft.date),
        }),
      );
    }
    const paymentIds: string[] = [];
    const recordPayments = async (tx: Tx, purchaseId: string) => {
      for (const payment of prepared) {
        paymentIds.push(
          await this.payments.createIn(tx, user, payment, {
            documentType: PURCHASE_SOURCE,
            documentId: purchaseId,
          }),
        );
      }
    };
    const id = await this.save(
      user,
      draft,
      prepared.length > 0 ? recordPayments : undefined,
    );
    for (const paymentId of paymentIds) {
      await this.payments.announceCreated(paymentId);
    }
    return this.findById(scope, draft.kind, id);
  }

  /** Bought without an invoice: paid on the spot, no supplier account. */
  async createUnrecorded(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateUnrecordedPurchaseDto,
  ): Promise<PurchaseDetailDto> {
    const branchId = scope.require();
    const draft = this.cost({
      kind: PurchaseKind.UNRECORDED,
      branchId,
      supplierId: null,
      supplierRef: null,
      boughtFrom: dto.boughtFrom ?? null,
      method: await this.support.method(dto.paymentMethodId, branchId),
      date: await this.accounting.documentDate(dto.date),
      note: dto.note,
      charges: PurchaseSupport.charges({}),
      lines: await this.support.lines(dto.items),
    });
    const id = await this.save(user, draft);
    return this.findById(scope, draft.kind, id);
  }

  async update(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdatePurchaseDto,
  ): Promise<PurchaseDetailDto> {
    const current = await this.load(scope, id, PurchaseKind.NORMAL);
    const draft = await this.draft(current.branchId, dto, current);
    const { grandTotal } = draft.totals;

    const touched = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current, [draft.supplierId]);
      const paid = decimal(locked.paidAmount);
      if (paid.gt(0) && draft.supplierId !== locked.supplierId) {
        throw new ConflictException(
          `${locked.number} has payments of ${paid.toFixed(2)}; void them before changing the supplier.`,
        );
      }
      if (grandTotal.lt(paid)) {
        throw new ConflictException(
          `${locked.number} has payments of ${paid.toFixed(2)}; the new total (${grandTotal.toFixed(2)}) is less. Void a payment first.`,
        );
      }
      if (
        draft.supplierId !== locked.supplierId &&
        locked.items.some((item) => item.returnedQty > 0)
      ) {
        throw new ConflictException(
          `Goods of ${locked.number} were returned; its supplier can't change.`,
        );
      }

      const changes = diffLines(
        locked.items,
        draft.lines,
        (item) => lineKey({ ...unitOf(item), ...costOf(item) }),
        lineKey,
      );
      const order = new Map(draft.lines.map((line, i) => [line, i + 1]));
      const source = stockSource(locked, user.id);
      await this.backorders.lock(tx, locked.branchId, changes.added);
      await lockStock(tx, locked.branchId, [
        ...changes.added,
        ...changes.removed.map(unitOf),
      ]);
      const out = await this.takeOut(tx, source, locked, changes.removed);
      await tx.purchaseItem.deleteMany({
        where: { id: { in: changes.removed.map((item) => item.id) } },
      });
      for (const { existing, wanted } of changes.kept) {
        await tx.purchaseItem.update({
          where: { id: existing.id },
          data: {
            unitPrice: wanted.unitPrice.toFixed(4),
            note: wanted.note,
            sortOrder: order.get(wanted)!,
          },
        });
      }
      const into = await this.receive(
        tx,
        source,
        { ...locked, date: draft.date },
        changes.added,
        (line) => order.get(line)!,
      );

      let { journalEntryId } = locked;
      if (
        !grandTotal.eq(locked.grandTotal.toString()) ||
        draft.date.getTime() !== locked.date.getTime() ||
        draft.supplierId !== locked.supplierId
      ) {
        await this.reverse(tx, user, locked, 'changed');
        journalEntryId = await this.post(tx, user, draft, locked);
      }
      const saved = await tx.purchase.update({
        where: { id },
        data: {
          ...columns(draft),
          journalEntryId,
          paymentStatus: statusFor(grandTotal, paid),
        },
        include,
      });
      await this.serve(tx, draft);
      await this.record(tx, AuditAction.UPDATED, locked, saved);
      return [out, into];
    }, TRANSACTION);
    for (const change of touched) this.ledger.announce(change);
    return this.findById(scope, PurchaseKind.NORMAL, id);
  }

  /** Texts only: what was bought and paid stays as recorded. */
  async updateUnrecorded(
    scope: BranchScope,
    id: string,
    dto: UpdateUnrecordedPurchaseDto,
  ): Promise<PurchaseDetailDto> {
    const current = await this.load(scope, id, PurchaseKind.UNRECORDED);
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current);
      const saved = await tx.purchase.update({
        where: { id },
        data: { note: dto.note, boughtFrom: dto.boughtFrom },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, locked, saved);
    });
    return this.findById(scope, PurchaseKind.UNRECORDED, id);
  }

  /**
   * Another method for a purchase without a supplier. It is always paid in
   * full: nobody could be owed the rest.
   */
  async correctIn(
    tx: Tx,
    user: AuthenticatedUser,
    current: PurchaseRow,
    to: MoneyCorrection,
  ): Promise<void> {
    const locked = await this.lock(tx, current);
    const grandTotal = decimal(locked.grandTotal);
    if (!to.amount.eq(grandTotal)) {
      throw new BadRequestException(
        `${locked.number} has no supplier to owe, so it is always paid in full (${grandTotal.toFixed(2)}); only its payment method can change.`,
      );
    }
    await this.reverse(tx, user, locked, 'changed', to.date);
    const journalEntryId = await this.post(
      tx,
      user,
      {
        branchId: locked.branchId,
        supplierId: null,
        supplierRef: locked.supplierRef,
        boughtFrom: locked.boughtFrom,
        method: to.method,
        date: to.date,
        note: locked.note,
        totals: { grandTotal },
      },
      locked,
    );
    const saved = await tx.purchase.update({
      where: { id: locked.id },
      data: { journalEntryId, paymentMethodId: to.method!.id },
      include,
    });
    await this.record(tx, AuditAction.UPDATED, locked, saved);
  }

  /** Takes the goods out of stock and reverses its entry. */
  async remove(
    user: AuthenticatedUser,
    scope: BranchScope,
    kind: PurchaseKind,
    id: string,
  ): Promise<void> {
    const current = await this.load(scope, id, kind);
    const touched = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, current);
      if (kind === PurchaseKind.NORMAL && locked.paidAmount.gt(0)) {
        throw new ConflictException(
          `${locked.number} has payments of ${moneyText(locked.paidAmount)}; void them before deleting it.`,
        );
      }
      const out = await this.takeOut(
        tx,
        stockSource(locked, user.id),
        locked,
        locked.items,
      );
      await this.reverse(tx, user, locked, 'deleted');
      await tx.purchase.update({
        where: { id },
        data: { deletedAt: new Date(), deletedById: user.id },
      });
      await this.record(tx, AuditAction.DELETED, locked, null);
      return out;
    }, TRANSACTION);
    this.ledger.announce(touched);
  }

  /** Pays a due purchase, at most what is due (Laravel purchase-payment). */
  async pay(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: PayPurchaseDto,
  ): Promise<PurchaseDetailDto> {
    const current = await this.load(scope, id, PurchaseKind.NORMAL);
    const date = await this.accounting.documentDate(dto.date);
    if (date < current.date) {
      throw new BadRequestException(
        `date cannot be before ${current.number} (${toCalendarDate(current.date)}).`,
      );
    }
    if (current.paymentStatus === DocPaymentStatus.PAID) {
      throw new ConflictException(`${current.number} is already paid.`);
    }
    await this.payments.create(
      user,
      new BranchScope(current.branchId, scope.accessible),
      {
        direction: PaymentDirection.OUT,
        contactId: current.supplierId!,
        paymentMethodId: dto.paymentMethodId,
        amount: dto.amount,
        date: toCalendarDate(date),
        note: dto.note,
        allocations: [
          { documentType: PURCHASE_SOURCE, documentId: id, amount: dto.amount },
        ],
      },
    );
    return this.findById(scope, PurchaseKind.NORMAL, id);
  }

  /**
   * Saves a sale's trade-ins as a purchase from the customer, inside the
   * sale's transaction. `covered` is what the goods sold paid for; the rest
   * is due to the customer. The sale posts the money. No lines deletes it.
   */
  async saveTradeIns(
    tx: Tx,
    user: AuthenticatedUser,
    sale: {
      id: string;
      number: string;
      branchId: string;
      customerId: string;
      date: Date;
    },
    wanted: WantedLine[],
    covered: Decimal,
    paidOut: Decimal,
  ): Promise<{ id: string | null; touched: PostResult['touched'][] }> {
    const current = await tx.purchase.findFirst({
      where: { saleId: sale.id, deletedAt: null },
      include,
    });
    const lines: CostedLine[] = wanted.map((line) => ({
      ...line,
      landedCost: line.unitPrice.times(line.quantity),
    }));
    const changes = diffLines(
      current?.items ?? [],
      lines,
      (item) => lineKey({ ...unitOf(item), ...costOf(item) }),
      lineKey,
    );
    const touched: PostResult['touched'][] = [];
    if (current) {
      touched.push(
        await this.takeOut(
          tx,
          stockSource(current, user.id),
          current,
          changes.removed,
          StockReason.TRADE_IN_UNDONE,
        ),
      );
    }
    if (lines.length === 0) {
      if (current) {
        await tx.purchase.update({
          where: { id: current.id },
          data: { deletedAt: new Date(), deletedById: user.id },
        });
        await this.record(tx, AuditAction.DELETED, current, null);
      }
      return { id: null, touched };
    }
    const total = sum(lines.map((l) => l.landedCost));
    const paid = covered.plus(paidOut);
    const data = {
      supplierId: sale.customerId,
      date: sale.date,
      note: `Trade-in on ${sale.number}`,
      subTotal: total.toFixed(4),
      grandTotal: total.toFixed(4),
      paidAmount: paid.toFixed(4),
      paymentStatus: statusFor(total, paid),
    };
    let saved: { id: string; number: string };
    if (current) {
      await tx.purchaseItem.deleteMany({
        where: { id: { in: changes.removed.map((item) => item.id) } },
      });
      saved = await tx.purchase.update({ where: { id: current.id }, data });
    } else {
      const { value, number } = await this.sequences.next(
        tx,
        DocumentType.PURCHASE,
      );
      saved = await tx.purchase.create({
        data: {
          ...data,
          number,
          numberValue: value,
          kind: PurchaseKind.EXCHANGE,
          saleId: sale.id,
          branchId: sale.branchId,
          createdById: user.id,
        },
      });
    }
    touched.push(
      await this.receive(
        tx,
        stockSource(saved, user.id),
        { id: saved.id, branchId: sale.branchId, date: sale.date },
        changes.added,
        (line) => lines.indexOf(line) + 1,
        StockReason.TRADE_IN,
      ),
    );
    await this.record(
      tx,
      current ? AuditAction.UPDATED : AuditAction.CREATED,
      current,
      (await this.row(saved.id, tx))!,
    );
    return { id: saved.id, touched };
  }

  async setBill(
    user: AuthenticatedUser,
    scope: BranchScope,
    kind: PurchaseKind,
    id: string,
    file: FileToUpload | null,
  ): Promise<PurchaseDetailDto> {
    const current = await this.load(scope, id, kind);
    const save = (billFileId: string | null, name: string | null) =>
      this.prisma.$transaction(async (tx) => {
        await tx.purchase.update({ where: { id }, data: { billFileId } });
        await this.audit.record(
          {
            entityType: AuditEntity.Purchase,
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
    return this.findById(scope, kind, id);
  }

  // ---------------------------------------------------------------- helpers

  /** A supplier purchase's input, checked. What an edit keeps is not checked again. */
  private async draft(
    branchId: string,
    dto: UpdatePurchaseDto,
    current?: PurchaseRow,
  ): Promise<Draft> {
    if (dto.supplierId !== current?.supplierId) {
      const supplier = await this.accounting.contact(dto.supplierId);
      if (!supplier.isSupplier && !supplier.isUsedSeller) {
        throw new BadRequestException(`${supplier.name} is not a supplier.`);
      }
    }
    const sameDay =
      current &&
      (dto.date === undefined || dto.date === toCalendarDate(current.date));
    return this.cost({
      kind: PurchaseKind.NORMAL,
      branchId,
      supplierId: dto.supplierId,
      supplierRef: dto.supplierRef ?? null,
      boughtFrom: null,
      method: null,
      date: sameDay
        ? fromCalendarDate(toCalendarDate(current.date))
        : await this.accounting.documentDate(dto.date),
      note: dto.note ?? null,
      charges: PurchaseSupport.charges(dto),
      lines: await this.support.lines(dto.items),
    });
  }

  private cost(
    draft: Omit<Draft, 'totals' | 'lines'> & { lines: WantedLine[] },
  ): Draft {
    const totals = computeTotals(draft.lines, draft.charges);
    const costs = landedCosts(draft.lines, totals.grandTotal);
    return {
      ...draft,
      totals,
      lines: draft.lines.map((line, i) => ({ ...line, landedCost: costs[i] })),
    };
  }

  /** Saves a new purchase: number, stock, journal, then `afterPosting`. */
  private async save(
    user: AuthenticatedUser,
    draft: Draft,
    afterPosting?: (tx: Tx, id: string) => Promise<void>,
  ): Promise<string> {
    const id = randomUUID();
    const { grandTotal } = draft.totals;
    const touched = await this.prisma.$transaction(async (tx) => {
      await this.support.lockContacts(tx, [draft.supplierId], [draft.branchId]);
      await this.backorders.lock(tx, draft.branchId, draft.lines);
      // Before the journal's number, the order payments take them in.
      if (afterPosting) await this.sequences.lock(tx, PAYMENT_SERIES.OUT);
      const { value, number } = await this.sequences.next(
        tx,
        draft.kind === PurchaseKind.NORMAL
          ? DocumentType.PURCHASE
          : DocumentType.UNRECORDED_PURCHASE,
      );
      const document = {
        id,
        number,
        branchId: draft.branchId,
        date: draft.date,
      };
      const paid = draft.method ? grandTotal : new Decimal(0);
      await tx.purchase.create({
        data: {
          ...columns(draft),
          id,
          number,
          numberValue: value,
          kind: draft.kind,
          branchId: draft.branchId,
          boughtFrom: draft.boughtFrom,
          paymentMethodId: draft.method?.id ?? null,
          paidAmount: paid.toFixed(4),
          paymentStatus: statusFor(grandTotal, paid),
          createdById: user.id,
        },
      });
      const result = await this.receive(
        tx,
        stockSource(document, user.id),
        document,
        draft.lines,
        (_line, index) => index + 1,
      );
      await tx.purchase.update({
        where: { id },
        data: { journalEntryId: await this.post(tx, user, draft, document) },
      });
      await this.serve(tx, draft);
      await afterPosting?.(tx, id);
      await this.record(
        tx,
        AuditAction.CREATED,
        null,
        (await this.row(id, tx))!,
      );
      return result;
    }, TRANSACTION);
    this.ledger.announce(touched);
    return id;
  }

  /** The supplier now serves the branch (Laravel assignSupplerToTenant). */
  private async serve(tx: Tx, draft: Draft): Promise<void> {
    if (!draft.supplierId) return;
    await tx.contactBranch.createMany({
      data: [{ contactId: draft.supplierId, branchId: draft.branchId }],
      skipDuplicates: true,
    });
  }

  /** Puts lines into stock at their landed cost and saves them. */
  private async receive(
    tx: Tx,
    source: LedgerSource,
    purchase: { id: string; branchId: string; date: Date },
    lines: CostedLine[],
    sortOrder: (line: CostedLine, index: number) => number,
    reason: StockReason = StockReason.PURCHASE,
  ): Promise<PostResult['touched']> {
    if (lines.length === 0) return new Map();
    const items = lines.map((line) => ({ id: randomUUID(), line }));
    const { touched } = await this.ledger.post(
      tx,
      source,
      items.map(({ id, line }) => ({
        kind: 'in',
        branchId: purchase.branchId,
        variantId: line.variantId,
        reason,
        quantity: line.quantity,
        unitCost: line.landedCost.div(line.quantity),
        serials: line.serial ? [line.serial] : undefined,
        sourceLineId: id,
      })),
    );
    const units = await tx.serialUnit.findMany({
      where: {
        serial: { in: lines.flatMap((l) => (l.serial ? [l.serial] : [])) },
      },
      select: { id: true, serial: true },
    });
    const unitIds = new Map(units.map((u) => [u.serial, u.id]));
    await tx.purchaseItem.createMany({
      data: items.map(({ id, line }, index) => ({
        id,
        purchaseId: purchase.id,
        variantId: line.variantId,
        serialUnitId: line.serial ? unitIds.get(line.serial)! : null,
        quantity: line.quantity,
        unitPrice: line.unitPrice.toFixed(4),
        landedCost: line.landedCost.toFixed(4),
        note: line.note,
        sortOrder: sortOrder(line, index),
      })),
    });
    await this.backorders.complete(
      tx,
      source.userId,
      purchase,
      lines.flatMap((l) => l.serial ?? []),
    );
    return touched;
  }

  /** Takes lines out of stock again, at the cost they came in with. */
  private async takeOut(
    tx: Tx,
    source: LedgerSource,
    purchase: PurchaseRow,
    items: ItemRow[],
    reason: StockReason = StockReason.PURCHASE_UNDONE,
  ): Promise<PostResult['touched']> {
    if (items.length === 0) return new Map();
    await this.assertNewest(tx, purchase, items);
    const returned = items.find((item) => item.returnedQty > 0);
    if (returned) {
      throw new ConflictException(
        `${returned.serialUnit ? `Serial ${returned.serialUnit.serial}` : returned.variant.sku} of ${purchase.number} was returned to the supplier; its line can't change while that return stands.`,
      );
    }
    const { touched } = await this.ledger.post(
      tx,
      source,
      items.map((item): StockEntry => ({
        kind: 'out',
        branchId: purchase.branchId,
        variantId: item.variantId,
        reason,
        quantity: item.quantity,
        serialUnitIds: item.serialUnitId ? [item.serialUnitId] : undefined,
        totalCost: decimal(item.landedCost),
        sourceLineId: item.id,
      })),
    );
    return touched;
  }

  /**
   * A unit sold and taken back in trade is on two purchases; only the
   * newest one holds the goods in stock.
   */
  private async assertNewest(
    tx: Tx,
    purchase: PurchaseRow,
    items: ItemRow[],
  ): Promise<void> {
    const unitIds = items.flatMap((i) => i.serialUnitId ?? []);
    if (unitIds.length === 0) return;
    const ids = new Set(items.map((i) => i.id));
    const standing = await tx.purchaseItem.findMany({
      where: {
        serialUnitId: { in: unitIds },
        returnedQty: 0,
        purchase: { deletedAt: null },
      },
      select: { id: true, serialUnitId: true },
    });
    if (standing.every((item) => ids.has(item.id))) return;
    const movements = await tx.stockMovement.findMany({
      where: { sourceLineId: { in: standing.map((i) => i.id) }, quantity: 1 },
      orderBy: { createdAt: 'desc' },
      distinct: ['serialUnitId'],
      select: {
        sourceLineId: true,
        serialUnit: { select: { serial: true } },
      },
    });
    const newer = movements.find((m) => !ids.has(m.sourceLineId!));
    if (newer) {
      throw new ConflictException(
        `Serial ${newer.serialUnit!.serial} of ${purchase.number} was sold and taken back in trade since.`,
      );
    }
  }

  private async post(
    tx: Tx,
    user: AuthenticatedUser,
    draft: Pick<
      Draft,
      'branchId' | 'supplierId' | 'supplierRef' | 'boughtFrom' | 'date' | 'note'
    > & {
      method: { id: string; directorId: string | null } | null;
      totals: Pick<Totals, 'grandTotal'>;
    },
    purchase: { id: string; number: string },
  ): Promise<string | null> {
    const lines = purchaseLines(
      draft.totals.grandTotal,
      draft.method
        ? {
            money: await this.posting.moneyAccount(tx, draft.method),
            paymentMethodId: draft.method.id,
          }
        : { supplierId: draft.supplierId! },
    );
    if (lines.length === 0) return null;
    const entry = await this.posting.post(tx, {
      branchId: draft.branchId,
      date: draft.date,
      sourceType: JournalSource.Purchase,
      sourceId: purchase.id,
      reference: purchase.number,
      memo: draft.supplierRef
        ? `Supplier invoice ${draft.supplierRef}`
        : (draft.boughtFrom ?? draft.note),
      userId: user.id,
      lines,
    });
    return entry.id;
  }

  private async reverse(
    tx: Tx,
    user: AuthenticatedUser,
    row: PurchaseRow,
    why: 'changed' | 'deleted',
    on?: Date,
  ): Promise<void> {
    if (!row.journalEntryId) return;
    await this.posting.reverse(tx, row.journalEntryId, {
      // Its own day, which is later than the purchase's once corrected.
      date: on ?? (await entryDate(tx, row.journalEntryId)),
      sourceType: JournalSource.PurchaseReversal,
      sourceId: row.id,
      reference: row.number,
      memo: `${row.number} ${why}`,
      userId: user.id,
    });
  }

  /** The suppliers, then the row; returns it as it is now. */
  private async lock(
    tx: Tx,
    current: PurchaseRow,
    alsoSuppliers: (string | null)[] = [],
  ): Promise<PurchaseRow> {
    await this.support.lockContacts(
      tx,
      [current.supplierId, ...alsoSuppliers],
      [current.branchId],
    );
    await tx.$queryRaw`SELECT id FROM purchases WHERE id = ${current.id} FOR UPDATE`;
    const row = await this.row(current.id, tx);
    if (!row) throw new NotFoundException('Purchase not found.');
    if (row.updatedAt.getTime() !== current.updatedAt.getTime()) {
      throw new ConflictException(
        `${row.number} was just changed by someone else; load it again.`,
      );
    }
    return row;
  }

  private async record(
    tx: Tx,
    action: AuditAction,
    before: PurchaseRow | null,
    after: PurchaseRow | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.Purchase,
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

/** Free goods have nothing to pay. */
export const statusFor = (total: Decimal, paid: Decimal): DocPaymentStatus =>
  total.isZero() ? DocPaymentStatus.PAID : paymentStatusFor(total, paid);

const stockSource = (
  purchase: { id: string; number: string },
  userId: string,
): LedgerSource => ({
  type: PURCHASE_SOURCE,
  id: purchase.id,
  userId,
  details: { number: purchase.number },
});

const unitOf = (item: ItemRow) => ({
  variantId: item.variantId,
  serial: item.serialUnit?.serial ?? null,
});
const costOf = (item: ItemRow) => ({
  quantity: item.quantity,
  landedCost: decimal(item.landedCost),
});

/** Lines with the same key are the same stock at the same cost. */
const lineKey = (line: {
  serial: string | null;
  variantId: string;
  quantity: number;
  landedCost: Decimal;
}) =>
  [
    line.variantId,
    line.serial ?? '',
    line.quantity,
    line.landedCost.toFixed(4),
  ].join('|');

function columns(draft: Draft) {
  return {
    supplierId: draft.supplierId,
    supplierRef: draft.supplierRef,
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

const readOpen = async (tx: Tx, where: Prisma.Sql): Promise<OpenDocument[]> => {
  const rows = await tx.$queryRaw<
    {
      id: string;
      number: string;
      numberValue: number;
      date: Date;
      total: string;
      paid: string;
    }[]
  >`
    SELECT id, number, "numberValue", date, "grandTotal"::text AS total, "paidAmount"::text AS paid
    FROM purchases
    WHERE kind IN ('NORMAL', 'EXCHANGE') AND "deletedAt" IS NULL AND ${where}
    ORDER BY id
    FOR UPDATE`;
  return rows.map((r) => ({
    type: PURCHASE_SOURCE,
    id: r.id,
    number: r.number,
    date: r.date,
    sequence: r.numberValue,
    total: new Decimal(r.total),
    paid: new Decimal(r.paid),
  }));
};

/** Lets supplier payments and return deductions find and settle purchases. */
export const settlementSource: SettlementSource = {
  type: PURCHASE_SOURCE,
  side: 'PAYABLE',
  label: 'purchase',
  lockOpen: (tx, contactId, branchId) =>
    readOpen(
      tx,
      Prisma.sql`"supplierId" = ${contactId} AND "branchId" = ${branchId} AND "paidAmount" < "grandTotal"`,
    ),
  lock: (tx, ids) =>
    ids.length === 0
      ? Promise.resolve([])
      : readOpen(tx, Prisma.sql`id IN (${Prisma.join(ids)})`),
  setPaid: async (tx, id, paid, paymentStatus) => {
    const { sale, grandTotal } = await tx.purchase.update({
      where: { id },
      data: { paidAmount: paid.toFixed(4), paymentStatus },
      select: {
        grandTotal: true,
        sale: { select: { id: true, grandTotal: true } },
      },
    });
    if (!sale) return;
    // A trade-in worth more than its sale: the sale shows the payout.
    const payout = decimal(sale.grandTotal).neg();
    const paidOut = payout.minus(decimal(grandTotal).minus(paid));
    await tx.sale.update({
      where: { id: sale.id },
      data: {
        paidAmount: paidOut.toFixed(4),
        paymentStatus: statusFor(payout, paidOut),
      },
    });
  },
};

function toDto(
  row: Omit<PurchaseRow, 'items'> & { items: { quantity: number }[] },
): Plain<PurchaseDto> {
  return {
    id: row.id,
    number: row.number,
    kind: row.kind,
    branch: row.branch,
    supplier: row.supplier,
    supplierRef: row.supplierRef,
    boughtFrom: row.boughtFrom,
    paymentMethod: row.paymentMethod && {
      id: row.paymentMethod.id,
      name: row.paymentMethod.name,
      type: row.paymentMethod.type,
    },
    ...amountsOf(row, row.paidAmount),
    paymentStatus: row.paymentStatus,
    note: row.note,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: PurchaseRow): AuditSnapshot {
  return {
    number: row.number,
    branch: row.branch.code,
    supplier: row.supplier
      ? `${row.supplier.name} (${row.supplier.phone})`
      : row.boughtFrom,
    supplierRef: row.supplierRef,
    paymentMethod: row.paymentMethod?.name ?? null,
    ...amountsOf(row, row.paidAmount),
    paymentStatus: row.paymentStatus,
    items: row.items.map(
      (i) =>
        `${i.variant.sku} ${i.serialUnit?.serial ?? `x ${i.quantity}`} at ${moneyText(i.unitPrice)}`,
    ),
    note: row.note,
  };
}
