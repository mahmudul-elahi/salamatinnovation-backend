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
  PaymentStatus,
  Prisma,
  SaleItemKind,
  StockReason,
  SystemAccount,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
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
import { type OpenDocument, sum } from '../../accounting/ledger/allocation.js';
import { JournalSource } from '../../accounting/ledger/journal-sources.js';
import { PostingService } from '../../accounting/ledger/posting.service.js';
import {
  AccountingSupport,
  type BranchFilter,
} from '../../accounting/services/accounting-support.js';
import {
  PAYMENT_SERIES,
  PaymentsService,
  type PreparedMove,
} from '../../accounting/services/payments.service.js';
import {
  SettlementRegistry,
  type SettlementSource,
} from '../../accounting/settlement/settlement.registry.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { BranchScope } from '../../branches/branch-scope.js';
import { DocumentSequenceService } from '../../document-sequences/document-sequence.service.js';
import {
  costText,
  stockVariantSelect,
  toStockVariant,
} from '../../inventory/dto/common.dto.js';
import { InventoryLedger } from '../../inventory/ledger/inventory-ledger.service.js';
import {
  lockStock,
  lockStockIn,
  type PostResult,
  type StockEntry,
} from '../../inventory/ledger/ledger.js';
import { StockSupport } from '../../inventory/services/stock-support.js';
import { diffLines } from '../../purchases/purchase-math.js';
import {
  decimal,
  PurchaseSupport,
  TRANSACTION,
} from '../../purchases/services/purchase-support.js';
import {
  PURCHASE_SOURCE,
  PurchasesService,
  statusFor,
} from '../../purchases/services/purchases.service.js';
import { trackingUrl } from '../../couriers/shipments.service.js';
import { CouponsService } from '../../promotions/services/coupons.service.js';
import { LoyaltyService } from '../../promotions/services/loyalty.service.js';
import { BackordersService, SALE_SOURCE } from '../backorders.service.js';
import type {
  CreateSaleDto,
  PaySaleDto,
  SaleDetailDto,
  SaleDto,
  SaleListDto,
  SaleQueryDto,
  SaleQuoteDto,
  SaleTransactionListDto,
  SaleTransactionQueryDto,
  UpdateSaleDeliveryDto,
  UpdateSaleDto,
} from '../dto/sale.dto.js';
import { saleLines } from '../sale-math.js';
import {
  SaleDrafts,
  type SaleLine,
  type WorkedOutSale,
} from './sale-drafts.service.js';

type Tx = Prisma.TransactionClient;
type Touched = PostResult['touched'];

const headInclude = {
  branch: { select: branchRefSelect },
  customer: { select: contactRefSelect },
  seller: { select: userRefSelect },
  createdBy: { select: userRefSelect },
  order: { select: { id: true, number: true } },
} as const;

const include = {
  ...headInclude,
  journalEntry: { select: { id: true, number: true } },
  exchanges: {
    where: { deletedAt: null },
    select: { id: true, number: true },
  },
  items: {
    include: {
      variant: { select: stockVariantSelect },
      serialUnit: { select: { id: true, serial: true, status: true } },
    },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.SaleInclude;

export type SaleRow = Prisma.SaleGetPayload<{ include: typeof include }>;
type ItemRow = SaleRow['items'][number];

interface Draft extends WorkedOutSale {
  customerId: string;
  sellerId: string | null;
  date: Date;
}

const ZERO = new Decimal(0);
const isTradeIn = (line: { kind: SaleItemKind }) =>
  line.kind === SaleItemKind.TRADE_IN;

/**
 * The counter (Laravel SaleService): goods leave stock, the customer owes
 * the total, payments settle it. Trade-ins become a purchase from the
 * customer that the goods sold pay for; when they are worth more, we owe
 * the customer the rest on that purchase.
 *
 * An edit moves stock only for lines whose goods changed; prices can change
 * on any line. Journal reversals carry the sale's own date.
 *
 * Locks: the customer, the sale, sales waiting for goods, number series,
 * then stock; the journal comes last.
 */
@Injectable()
export class SalesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequenceService,
    private readonly posting: PostingService,
    private readonly settlements: SettlementRegistry,
    private readonly payments: PaymentsService,
    private readonly accounting: AccountingSupport,
    private readonly ledger: InventoryLedger,
    private readonly stock: StockSupport,
    private readonly support: PurchaseSupport,
    private readonly purchases: PurchasesService,
    private readonly backorders: BackordersService,
    private readonly drafts: SaleDrafts,
    private readonly coupons: CouponsService,
    private readonly loyalty: LoyaltyService,
  ) {}

  /** Money received pays due sales, oldest first. */
  onModuleInit(): void {
    this.settlements.register(saleSettlement);
  }

  // ------------------------------------------------------------------ reads

  async list(scope: BranchScope, query: SaleQueryDto): Promise<SaleListDto> {
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const contains = (value: string) =>
      ({ contains: value, mode: 'insensitive' }) as const;
    const branches = this.accounting.branches(scope, query.branchId);
    const paidWith = query.paymentMethodId
      ? await this.paidWith(query.paymentMethodId, branches, from, to)
      : null;
    const where: Prisma.SaleWhereInput = {
      ...AccountingSupport.where(branches),
      deletedAt: null,
      customerId: query.customerId,
      sellerId: query.sellerId,
      createdById: query.createdById,
      paymentStatus: query.paymentStatus,
      date: { gte: from ?? undefined, lte: to ?? undefined },
      ...(query.brandId && {
        items: { some: { variant: { product: { brandId: query.brandId } } } },
      }),
      AND: [
        ...(paidWith ? [{ id: { in: paidWith } }] : []),
        ...(search
          ? [
              {
                OR: [
                  { number: contains(search) },
                  { note: contains(search) },
                  { customer: { name: contains(search) } },
                  { customer: { phone: { contains: search } } },
                  {
                    items: {
                      some: { serial: { contains: search.toUpperCase() } },
                    },
                  },
                ],
              },
            ]
          : []),
      ],
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, totals, owed, units] = await Promise.all([
      this.prisma.sale.findMany({
        where,
        include: {
          ...headInclude,
          exchanges: { where: { deletedAt: null }, select: { id: true } },
          items: { select: { kind: true, quantity: true } },
          shipments: {
            orderBy: { bookedAt: 'desc' },
            take: 1,
            select: {
              id: true,
              provider: true,
              consignmentId: true,
              trackingCode: true,
              trackingLink: true,
              state: true,
              status: true,
              bookedAt: true,
            },
          },
        },
        orderBy: [{ date: order }, { numberValue: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.sale.aggregate({
        where,
        _count: true,
        _sum: { grandTotal: true },
      }),
      this.prisma.sale.aggregate({
        where: { AND: [where, { grandTotal: { gt: 0 } }] },
        _sum: { grandTotal: true, paidAmount: true },
      }),
      this.prisma.saleItem.aggregate({
        where: { sale: where, kind: { not: SaleItemKind.TRADE_IN } },
        _sum: { quantity: true },
      }),
    ]);
    const allocations = await this.allocations(rows);
    const received = decimal(owed._sum.paidAmount ?? 0);
    const result = createPaginatedResult(
      rows.map((row) => {
        const paid = allocations.filter(
          (a) =>
            (a.documentId === row.id ||
              a.documentId === row.exchanges[0]?.id) &&
            a.payment.status === PaymentStatus.POSTED,
        );
        const methods = paid.flatMap((a) => a.payment.paymentMethod ?? []);
        const parcel = row.shipments[0];
        return {
          ...toDto(row),
          paymentMethods: [...new Map(methods.map((m) => [m.id, m])).values()],
          primaryPaymentMethod: mainMethod(
            paid.map((a) => ({
              amount: a.amount,
              paymentMethod: a.payment.paymentMethod,
            })),
          ),
          shipment: parcel
            ? {
                id: parcel.id,
                provider: parcel.provider,
                consignmentId: parcel.consignmentId,
                trackingCode: parcel.trackingCode,
                trackingUrl: trackingUrl(parcel),
                state: parcel.state,
                status: parcel.status,
                bookedAt: parcel.bookedAt,
              }
            : null,
        };
      }),
      totals._count,
      query.page,
      query.limit,
    );
    return {
      ...result,
      totals: {
        invoices: totals._count,
        quantity: units._sum.quantity ?? 0,
        grandTotal: moneyText(totals._sum.grandTotal ?? 0)!,
        received: received.toFixed(2),
        due: decimal(owed._sum.grandTotal ?? 0)
          .minus(received)
          .toFixed(2),
      },
    };
  }

  async findById(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<SaleDetailDto> {
    const row = await this.load(scope, id);
    const costs = this.stock.costsVisible(user);
    const [allocations, deductions, returns] = await Promise.all([
      this.allocations([row]),
      this.deductions(id),
      this.prisma.saleReturn.findMany({
        where: {
          deletedAt: null,
          items: { some: { saleItem: { saleId: id } } },
        },
        select: { id: true, number: true },
        orderBy: { numberValue: 'asc' },
      }),
    ]);
    return {
      ...toDto(row),
      items: row.items.map((item) => ({
        id: item.id,
        kind: item.kind,
        variant: toStockVariant(item.variant),
        serialNumber: item.serial,
        serial: item.serialUnit,
        isWaiting: item.pendingSerial !== null,
        quantity: item.quantity,
        mrp: moneyText(item.mrp),
        unitPrice: moneyText(item.unitPrice)!,
        discountType: item.discountType,
        discountValue: moneyText(item.discountValue)!,
        discountAmount: moneyText(item.discountAmount)!,
        couponDiscount: moneyText(item.couponDiscount)!,
        lineTotal: moneyText(item.lineTotal)!,
        carePlanId: item.carePlanId,
        carePlanName: item.carePlanName,
        careCharge: moneyText(item.careCharge)!,
        returnedQuantity: item.returnedQty,
        warrantyUntil: item.warrantyUntil && toCalendarDate(item.warrantyUntil),
        note: item.note,
        cost: costs && item.cost ? costText(item.cost) : null,
      })),
      payments: [
        ...allocations.map(({ amount, payment }) => ({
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
      ],
      returns,
      tradeInPurchase: row.exchanges[0] ?? null,
      costTotal: costs ? costText(row.costTotal) : null,
      journalEntry: row.journalEntry,
    };
  }

  /** The sale, if the user works in its branch; else 404. */
  async load(scope: BranchScope, id: string): Promise<SaleRow> {
    const row = await this.row(id);
    if (!row || !scope.canAccess(row.branchId)) {
      throw new NotFoundException('Sale not found.');
    }
    return row;
  }

  /** Without access checks (document workers check in prepare). */
  row(id: string, db: Tx = this.prisma): Promise<SaleRow | null> {
    return db.sale.findFirst({ where: { id, deletedAt: null }, include });
  }

  /** Payments put towards sales, and payouts for trade-ins. */
  allocations(rows: { id: string; exchanges: { id: string }[] }[]) {
    return this.prisma.paymentAllocation.findMany({
      where: {
        OR: [
          {
            documentType: SALE_SOURCE,
            documentId: { in: rows.map((r) => r.id) },
          },
          {
            documentType: PURCHASE_SOURCE,
            documentId: {
              in: rows.flatMap((r) => r.exchanges.map((e) => e.id)),
            },
          },
        ],
      },
      include: {
        payment: {
          include: {
            paymentMethod: { select: paymentMethodRefSelect },
            createdBy: { select: userRefSelect },
          },
        },
      },
      orderBy: { payment: { createdAt: 'asc' } },
    });
  }

  /** Returned goods taken off the sale. */
  deductions(saleId: string) {
    return this.prisma.saleReturnSettlement.findMany({
      where: { saleId },
      include: {
        return: { select: { number: true } },
        createdBy: { select: userRefSelect },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Money received for sales (Laravel sale-transactions). */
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
        SELECT a."documentId", p.date, a.amount, p."paymentMethodId", p."createdAt"
        FROM payment_allocations a JOIN payments p ON p.id = a."paymentId"
        WHERE a."documentType" = ${SALE_SOURCE} AND p.status = 'POSTED'`,
      Prisma.sql`
        SELECT id, number, "branchId", "customerId" AS "supplierId", "grandTotal" AS total, "paidAmount" AS paid
        FROM sales WHERE "deletedAt" IS NULL`,
    );
    return {
      items: items.map(({ supplier, ...row }) => ({
        ...row,
        customer: supplier!,
      })),
      meta,
    };
  }

  /** What a sale would come to, without saving it. */
  async quote(scope: BranchScope, dto: UpdateSaleDto): Promise<SaleQuoteDto> {
    const { lines, coupon, charges, totals } = await this.drafts.workOut(
      scope.require(),
      await this.accounting.documentDate(dto.date),
      dto,
    );
    return {
      items: lines.map((line) => ({
        kind: line.kind,
        variantId: line.variantId,
        serialNumber: line.serial,
        quantity: line.quantity,
        mrp: line.mrp,
        unitPrice: line.unitPrice.toFixed(2),
        discountAmount: line.discountAmount.toFixed(2),
        couponDiscount: line.couponDiscount.toFixed(2),
        lineTotal: line.lineTotal.toFixed(2),
        carePlanName: line.carePlanName,
        careCharge: line.careCharge.toFixed(2),
      })),
      subTotal: totals.subTotal.toFixed(2),
      discountTotal: totals.discountTotal.toFixed(2),
      couponCode: coupon?.code ?? null,
      couponDiscount: (coupon?.discount ?? ZERO).toFixed(2),
      careTotal: totals.careTotal.toFixed(2),
      taxPercent: moneyText(charges.taxPercent),
      taxAmount: totals.taxAmount.toFixed(2),
      shippingCost: charges.shippingCost.toFixed(2),
      extraChargeName: dto.extraChargeName ?? null,
      extraCharge: charges.extraCharge.toFixed(2),
      tradeInTotal: totals.tradeInTotal.toFixed(2),
      grandTotal: totals.grandTotal.toFixed(2),
    };
  }

  // ----------------------------------------------------------------- writes

  async create(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateSaleDto,
  ): Promise<SaleDetailDto> {
    const [id] = await this.createAll(user, [
      { branchId: scope.require(), dto },
    ]);
    return this.findById(user, scope, id);
  }

  /**
   * Saves sales together, all or none: an online order makes one per
   * branch. `first` runs at the start of the transaction. The caller checked
   * that the user works in the branches.
   */
  async createAll(
    user: AuthenticatedUser,
    inputs: { branchId: string; dto: CreateSaleDto; orderId?: string }[],
    first?: (tx: Tx) => Promise<void>,
  ): Promise<string[]> {
    const sales: {
      id: string;
      branchId: string;
      orderId: string | null;
      dto: CreateSaleDto;
      draft: Draft;
      direction: PaymentDirection;
      paying: Decimal;
      prepared: PreparedMove[];
    }[] = [];
    for (const { branchId, dto, orderId } of inputs) {
      const draft = await this.draft(user, branchId, dto);
      const { grandTotal } = draft.totals;
      const direction = grandTotal.isNegative()
        ? PaymentDirection.OUT
        : PaymentDirection.IN;
      const payments = dto.payments ?? [];
      const paying = sum(payments.map((p) => new Decimal(p.amount)));
      if (paying.gt(grandTotal.abs())) {
        throw new BadRequestException(
          `The payments add up to ${paying.toFixed(2)}, more than ${grandTotal.abs().toFixed(2)}.`,
        );
      }
      const prepared: PreparedMove[] = [];
      for (const payment of payments) {
        prepared.push(
          await this.payments.prepare(user, branchId, {
            direction,
            contactId: draft.customerId,
            paymentMethodId: payment.paymentMethodId,
            amount: payment.amount,
            note: payment.note,
            date: toCalendarDate(draft.date),
          }),
        );
      }
      sales.push({
        id: randomUUID(),
        branchId,
        orderId: orderId ?? null,
        dto,
        draft,
        direction,
        paying,
        prepared,
      });
    }

    const paymentIds: string[] = [];
    const touched = await this.saving(async (tx) => {
      await first?.(tx);
      await this.support.lockContacts(
        tx,
        [...new Set(sales.map((s) => s.draft.customerId))],
        sales.map((s) => s.branchId),
      );
      for (const { branchId, draft, direction, prepared } of sales) {
        await this.lockForStock(tx, branchId, draft.lines, async () => {
          if (prepared.length > 0) {
            await this.sequences.lock(tx, PAYMENT_SERIES[direction]);
          }
        });
      }
      await this.sequences.lock(tx, [DocumentType.SALE]);
      await lockStockIn(
        tx,
        sales.flatMap(({ branchId, draft }) =>
          draft.lines.map(({ variantId, serial }) => ({
            branchId,
            variantId,
            serial,
          })),
        ),
      );
      const result: Touched[] = [];
      for (const { id, branchId, orderId, dto, draft, ...money } of sales) {
        const { grandTotal } = draft.totals;
        const { value, number } = await this.sequences.next(
          tx,
          DocumentType.SALE,
        );
        await tx.sale.create({
          data: {
            ...columns(draft, dto),
            id,
            number,
            numberValue: value,
            branchId,
            orderId,
            paymentStatus: statusFor(grandTotal.abs(), ZERO),
            createdById: user.id,
          },
        });
        await this.claimCoupon(tx, id, draft);
        const sale = { id, number, branchId };
        result.push(await this.sell(tx, user, sale, draft.lines));
        const exchange = await this.tradeIn(tx, user, sale, draft, ZERO);
        result.push(...exchange.touched);
        await this.post(tx, user, sale, draft);
        for (const payment of money.prepared) {
          paymentIds.push(
            await this.payments.createIn(
              tx,
              user,
              payment,
              money.direction === PaymentDirection.IN
                ? { documentType: SALE_SOURCE, documentId: id }
                : { documentType: PURCHASE_SOURCE, documentId: exchange.id! },
            ),
          );
        }
        if (grandTotal.gt(money.paying)) {
          await this.checkCredit(tx, draft.customerId);
        }
        await this.record(
          tx,
          AuditAction.CREATED,
          null,
          (await this.row(id, tx))!,
        );
      }
      return result;
    });
    for (const change of touched) this.ledger.announce(change);
    for (const paymentId of paymentIds) {
      await this.payments.announceCreated(paymentId);
    }
    return sales.map((s) => s.id);
  }

  async update(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateSaleDto,
  ): Promise<SaleDetailDto> {
    const current = await this.load(scope, id);
    const draft = await this.draft(user, current.branchId, dto, current);
    const { grandTotal } = draft.totals;
    const touched = await this.saving(async (tx) => {
      const locked = await this.lock(
        tx,
        current,
        [draft.customerId],
        draft.lines.some((line) => line.isWaiting),
      );
      const before = decimal(locked.grandTotal);
      const paid = decimal(locked.paidAmount);
      const newCustomer = draft.customerId !== locked.customerId;
      if (paid.gt(0)) {
        if (newCustomer) {
          throw new ConflictException(
            `${locked.number} has payments of ${paid.toFixed(2)}; void them before changing the customer.`,
          );
        }
        const room = before.isNegative() ? grandTotal.neg() : grandTotal;
        if (room.lt(paid)) {
          throw new ConflictException(
            `${locked.number} has payments of ${paid.toFixed(2)}; the new total (${grandTotal.toFixed(2)}) no longer covers them. Void a payment first.`,
          );
        }
      }
      if (newCustomer && locked.items.some((item) => item.returnedQty > 0)) {
        throw new ConflictException(
          `Goods of ${locked.number} were returned; its customer can't change.`,
        );
      }

      const { kept, removed, added } = diffLines(
        locked.items,
        draft.lines,
        (item) => goodsKey({ ...item, isWaiting: item.pendingSerial !== null }),
        goodsKey,
      );
      await this.lockForStock(tx, locked.branchId, added);
      await lockStock(tx, locked.branchId, [
        ...added,
        ...removed,
        // A trade-in whose price changed moves too.
        ...draft.lines.filter(isTradeIn),
      ]);
      const result = [await this.takeBack(tx, user, locked, removed)];
      await tx.saleItem.deleteMany({
        where: { id: { in: removed.map((item) => item.id) } },
      });
      const order = new Map(draft.lines.map((line, i) => [line, i + 1]));
      for (const { existing, wanted } of kept) {
        if (
          existing.returnedQty > 0 &&
          (!wanted.lineTotal.eq(existing.lineTotal.toString()) ||
            !wanted.careCharge.eq(existing.careCharge.toString()))
        ) {
          throw new ConflictException(
            `${existing.serial ?? existing.variant.sku} of ${locked.number} was returned; its price can't change while that return stands.`,
          );
        }
        await tx.saleItem.update({
          where: { id: existing.id },
          data: {
            ...itemColumns(wanted),
            // How it was sold stays (a completed back-order is one still).
            kind: existing.kind,
            sortOrder: order.get(wanted)!,
          },
        });
      }
      result.push(
        await this.sell(tx, user, locked, added, (line) => order.get(line)!),
      );
      const exchange = await this.tradeIn(
        tx,
        user,
        locked,
        draft,
        before.isNegative() ? paid : ZERO,
      );
      result.push(...exchange.touched);
      await this.reverse(tx, user, locked, 'changed');
      await tx.sale.update({
        where: { id },
        data: {
          ...columns(draft, dto),
          paymentStatus: statusFor(grandTotal.abs(), paid),
        },
      });
      if (draft.coupon?.id !== locked.couponId || newCustomer) {
        await this.claimCoupon(tx, id, draft);
      }
      await this.loyalty.sync(tx, locked.orderId);
      await this.post(tx, user, locked, draft);
      if (
        grandTotal
          .minus(paid)
          .gt(newCustomer ? 0 : Decimal.max(before, paid).minus(paid))
      ) {
        await this.checkCredit(tx, draft.customerId);
      }
      await this.record(
        tx,
        AuditAction.UPDATED,
        locked,
        (await this.row(id, tx))!,
      );
      return result;
    });
    for (const change of touched) this.ledger.announce(change);
    return this.findById(user, scope, id);
  }

  /** Puts the goods back into stock and reverses its entries. */
  async remove(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    const current = await this.load(scope, id);
    const touched = await this.saving(async (tx) => {
      const locked = await this.lock(tx, current);
      if (locked.paidAmount.gt(0)) {
        throw new ConflictException(
          `${locked.number} has payments of ${moneyText(locked.paidAmount)}; void them before deleting it (returned goods taken off it are voided on the return).`,
        );
      }
      await lockStock(tx, locked.branchId, locked.items);
      const result = [await this.takeBack(tx, user, locked, locked.items)];
      const exchange = await this.purchases.saveTradeIns(
        tx,
        user,
        locked,
        [],
        ZERO,
        ZERO,
      );
      result.push(...exchange.touched);
      await this.reverse(tx, user, locked, 'deleted');
      await tx.saleItem.updateMany({
        where: { saleId: id },
        data: { pendingSerial: null },
      });
      await tx.sale.update({
        where: { id },
        data: { deletedAt: new Date(), deletedById: user.id },
      });
      await this.loyalty.sync(tx, locked.orderId);
      await this.record(tx, AuditAction.DELETED, locked, null);
      return result;
    });
    for (const change of touched) this.ledger.announce(change);
  }

  /**
   * Takes money for a due sale, or pays the customer when their trade-in
   * was worth more (Laravel sale-payment).
   */
  async pay(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: PaySaleDto,
  ): Promise<SaleDetailDto> {
    const current = await this.load(scope, id);
    const date = await this.accounting.documentDate(dto.date);
    if (date < current.date) {
      throw new BadRequestException(
        `date cannot be before ${current.number} (${toCalendarDate(current.date)}).`,
      );
    }
    if (current.paymentStatus === DocPaymentStatus.PAID) {
      throw new ConflictException(`${current.number} is already paid.`);
    }
    const payout = current.grandTotal.isNegative();
    await this.payments.create(
      user,
      new BranchScope(current.branchId, scope.accessible),
      {
        direction: payout ? PaymentDirection.OUT : PaymentDirection.IN,
        contactId: current.customerId,
        paymentMethodId: dto.paymentMethodId,
        amount: dto.amount,
        date: toCalendarDate(date),
        note: dto.note,
        allocations: [
          {
            documentType: payout ? PURCHASE_SOURCE : SALE_SOURCE,
            documentId: payout ? current.exchanges[0].id : id,
            amount: dto.amount,
          },
        ],
      },
    );
    return this.findById(user, scope, id);
  }

  async changeSeller(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    sellerId: string | null,
  ): Promise<SaleDetailDto> {
    const current = await this.load(scope, id);
    if (sellerId) await this.stock.activeUser(sellerId, 'sellerId');
    await this.prisma.$transaction(async (tx) => {
      const saved = await tx.sale.update({
        where: { id },
        data: { sellerId },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, current, saved);
    });
    return this.findById(user, scope, id);
  }

  /** Recipient and address only; the lines, totals and books stay. */
  async changeDelivery(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateSaleDeliveryDto,
  ): Promise<SaleDetailDto> {
    const current = await this.load(scope, id);
    const data: Prisma.SaleUpdateInput = {
      recipientName: dto.recipientName,
      recipientPhone: dto.recipientPhone,
      address: dto.address,
    };
    if (Object.values(data).some((value) => value !== undefined)) {
      await this.prisma.$transaction(async (tx) => {
        const saved = await tx.sale.update({ where: { id }, data, include });
        await this.record(tx, AuditAction.UPDATED, current, saved);
      });
    }
    return this.findById(user, scope, id);
  }

  // ---------------------------------------------------------------- helpers

  private async draft(
    user: AuthenticatedUser,
    branchId: string,
    dto: UpdateSaleDto,
    current?: SaleRow,
  ): Promise<Draft> {
    if (dto.customerId !== current?.customerId) {
      const customer = await this.accounting.contact(dto.customerId);
      if (!customer.isCustomer) {
        throw new BadRequestException(`${customer.name} is not a customer.`);
      }
    }
    if (dto.items.every(isTradeInInput)) {
      throw new BadRequestException(
        'A sale sells something; record goods only bought from a customer as a purchase.',
      );
    }
    const sellerId = dto.sellerId ?? (current ? current.sellerId : user.id);
    if (sellerId && sellerId !== current?.sellerId && sellerId !== user.id) {
      await this.stock.activeUser(sellerId, 'sellerId');
    }
    const date =
      current &&
      (dto.date === undefined || dto.date === toCalendarDate(current.date))
        ? current.date
        : await this.accounting.documentDate(dto.date);
    return {
      customerId: dto.customerId,
      sellerId,
      date,
      ...(await this.drafts.workOut(
        branchId,
        date,
        dto,
        current?.items,
        current?.couponCode,
      )),
    };
  }

  private async claimCoupon(
    tx: Tx,
    saleId: string,
    { coupon, customerId }: Draft,
  ): Promise<void> {
    if (!coupon) return;
    await this.coupons.claim(tx, coupon.id, { contactId: customerId }, saleId);
  }

  /** Two people selling one serial ahead at once: the second gets a 409. */
  private async saving(work: (tx: Tx) => Promise<Touched[]>) {
    try {
      return await this.prisma.$transaction(work, TRANSACTION);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002' &&
        JSON.stringify(err.meta).includes('pendingSerial')
      ) {
        throw new ConflictException(
          'A serial on this sale was already sold ahead on another sale.',
        );
      }
      throw err;
    }
  }

  /** Locks that come before stock, in the order purchases take them. */
  private async lockForStock(
    tx: Tx,
    branchId: string,
    lines: SaleLine[],
    beforeNumbers?: () => Promise<void>,
  ): Promise<void> {
    const waiting = lines.filter((l) => l.isWaiting);
    if (waiting.length > 0) {
      await this.backorders.lockAlone(tx);
      const arrived = await tx.serialUnit.findFirst({
        where: {
          serial: { in: waiting.map((l) => l.serial!) },
          status: { notIn: ['GENERATED', 'RETURNED_TO_SUPPLIER'] },
        },
        select: { serial: true },
      });
      if (arrived) {
        throw new ConflictException(
          `Serial ${arrived.serial} just came in; load the sale again.`,
        );
      }
    }
    const tradeIns = lines.filter(isTradeIn);
    await this.backorders.lock(tx, branchId, tradeIns);
    await beforeNumbers?.();
    if (tradeIns.length > 0) {
      await this.sequences.lock(tx, [DocumentType.PURCHASE]);
    }
  }

  /** Takes sold lines and gifts out of stock and saves every line. */
  private async sell(
    tx: Tx,
    user: AuthenticatedUser,
    sale: { id: string; number: string; branchId: string },
    lines: SaleLine[],
    sortOrder: (line: SaleLine, index: number) => number = (_line, i) => i + 1,
  ): Promise<Touched> {
    if (lines.length === 0) return new Map();
    const items = lines.map((line) => ({ id: randomUUID(), line }));
    const leaving = items.filter(
      ({ line }) => !isTradeIn(line) && !line.isWaiting,
    );
    const costs = new Map<string, Decimal>();
    let touched: Touched = new Map();
    if (leaving.length > 0) {
      const result = await this.ledger.post(
        tx,
        stockSource(sale, user.id),
        leaving.map(({ id, line }) => ({
          kind: 'out',
          branchId: sale.branchId,
          variantId: line.variantId,
          reason: StockReason.SALE,
          quantity: line.quantity,
          serialUnitIds: line.serialUnitId ? [line.serialUnitId] : undefined,
          sourceLineId: id,
        })),
      );
      touched = result.touched;
      leaving.forEach(({ id }, i) => costs.set(id, result.costs[i]));
    }
    await tx.saleItem.createMany({
      data: items.map(({ id, line }, index) => ({
        ...itemColumns(line),
        id,
        saleId: sale.id,
        kind: line.kind,
        variantId: line.variantId,
        serial: line.serial,
        serialUnitId: line.serialUnitId,
        pendingSerial: line.isWaiting ? line.serial : null,
        quantity: line.quantity,
        cost: costs.get(id)?.toFixed(4) ?? null,
        sortOrder: sortOrder(line, index),
      })),
    });
    return touched;
  }

  /** Brings sold lines back into stock at the cost they left with. */
  private async takeBack(
    tx: Tx,
    user: AuthenticatedUser,
    sale: SaleRow,
    items: ItemRow[],
  ): Promise<Touched> {
    const returned = items.find((item) => item.returnedQty > 0);
    if (returned) {
      throw new ConflictException(
        `${returned.serial ?? returned.variant.sku} of ${sale.number} was returned; its line can't change while that return stands.`,
      );
    }
    const back = items.filter((i) => !isTradeIn(i) && i.pendingSerial === null);
    if (back.length === 0) return new Map();
    await assertNewestSale(tx, sale.number, back);
    const { touched } = await this.ledger.post(
      tx,
      stockSource(sale, user.id),
      back.map((item): StockEntry => ({
        kind: 'in',
        branchId: sale.branchId,
        variantId: item.variantId,
        reason: StockReason.SALE_UNDONE,
        quantity: item.quantity,
        unitCost: decimal(item.cost ?? 0).div(item.quantity),
        serials: item.serial ? [item.serial] : undefined,
        sourceLineId: item.id,
      })),
    );
    for (const item of back) {
      if (!item.costEntryId) continue;
      await this.posting.reverse(tx, item.costEntryId, {
        date: sale.date,
        sourceType: JournalSource.SaleReversal,
        sourceId: sale.id,
        reference: sale.number,
        memo: `Cost of ${item.serial} taken back`,
        userId: user.id,
      });
    }
    return touched;
  }

  private async tradeIn(
    tx: Tx,
    user: AuthenticatedUser,
    sale: { id: string; number: string; branchId: string },
    draft: Draft,
    paidOut: Decimal,
  ) {
    const lines = draft.lines.filter(isTradeIn);
    if (lines.length > 0) {
      // They sold us something, so money can be paid to them.
      await tx.contact.updateMany({
        where: { id: draft.customerId, isSupplier: false, isUsedSeller: false },
        data: { isUsedSeller: true },
      });
    }
    const { gross, tradeInTotal } = draft.totals;
    return this.purchases.saveTradeIns(
      tx,
      user,
      { ...sale, customerId: draft.customerId, date: draft.date },
      lines,
      Decimal.min(gross, tradeInTotal),
      paidOut,
    );
  }

  /** Posts the sale from its saved lines, and saves what they cost. */
  private async post(
    tx: Tx,
    user: AuthenticatedUser,
    sale: { id: string; number: string; branchId: string },
    draft: Draft,
  ): Promise<void> {
    const items = await tx.saleItem.findMany({
      where: { saleId: sale.id, cost: { not: null } },
      select: { cost: true, costEntryId: true },
    });
    const costOf = (rows: typeof items) =>
      sum(rows.map((row) => decimal(row.cost!)));
    // Completed back-orders have an entry of their own.
    const lines = saleLines(
      draft.customerId,
      draft.totals,
      costOf(items.filter((item) => !item.costEntryId)),
    );
    const entry =
      lines.length > 0
        ? await this.posting.post(tx, {
            branchId: sale.branchId,
            date: draft.date,
            sourceType: JournalSource.Sale,
            sourceId: sale.id,
            reference: sale.number,
            userId: user.id,
            lines,
          })
        : null;
    await tx.sale.update({
      where: { id: sale.id },
      data: {
        journalEntryId: entry?.id ?? null,
        costTotal: costOf(items).toFixed(4),
      },
    });
  }

  private async reverse(
    tx: Tx,
    user: AuthenticatedUser,
    row: SaleRow,
    why: 'changed' | 'deleted',
  ): Promise<void> {
    if (!row.journalEntryId) return;
    await this.posting.reverse(tx, row.journalEntryId, {
      date: row.date,
      sourceType: JournalSource.SaleReversal,
      sourceId: row.id,
      reference: row.number,
      memo: `${row.number} ${why}`,
      userId: user.id,
    });
  }

  /** What the customer owes everywhere, against their credit limit. */
  private async checkCredit(tx: Tx, customerId: string): Promise<void> {
    const { name, creditLimit } = await tx.contact.findUniqueOrThrow({
      where: { id: customerId },
      select: { name: true, creditLimit: true },
    });
    if (creditLimit === null) return;
    const { _sum } = await tx.journalLine.aggregate({
      where: {
        contactId: customerId,
        account: {
          systemKey: {
            in: [SystemAccount.RECEIVABLES, SystemAccount.CUSTOMER_ADVANCES],
          },
        },
      },
      _sum: { debit: true, credit: true },
    });
    const owed = decimal(_sum.debit ?? 0).minus(decimal(_sum.credit ?? 0));
    if (owed.gt(creditLimit.toString())) {
      throw new ConflictException(
        `${name} would owe ${owed.toFixed(2)}, above their credit limit of ${moneyText(creditLimit)}.`,
      );
    }
  }

  /** The customers, then the row; returns it as it is now. */
  private async lock(
    tx: Tx,
    current: SaleRow,
    alsoCustomers: string[] = [],
    hasBackorders = false,
  ): Promise<SaleRow> {
    await this.support.lockContacts(
      tx,
      [current.customerId, ...alsoCustomers],
      [current.branchId],
    );
    // Before the row: a purchase holding this lock may be waiting for it.
    if (hasBackorders) await this.backorders.lockAlone(tx);
    await tx.$queryRaw`SELECT id FROM sales WHERE id = ${current.id} FOR UPDATE`;
    const row = await this.row(current.id, tx);
    if (!row) throw new NotFoundException('Sale not found.');
    if (row.updatedAt.getTime() !== current.updatedAt.getTime()) {
      throw new ConflictException(
        `${row.number} was just changed by someone else; load it again.`,
      );
    }
    return row;
  }

  /** Sales of the period with a standing payment by this method. */
  private async paidWith(
    paymentMethodId: string,
    branches: BranchFilter,
    from: Date | null | undefined,
    to: Date | null | undefined,
  ): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT s.id FROM sales s
      WHERE ${AccountingSupport.sql(branches, 's')} AND s."deletedAt" IS NULL
        ${from ? Prisma.sql`AND s.date >= ${from}` : Prisma.empty}
        ${to ? Prisma.sql`AND s.date <= ${to}` : Prisma.empty}
        AND EXISTS (
          SELECT 1 FROM payment_allocations a
          JOIN payments p ON p.id = a."paymentId"
          WHERE p."paymentMethodId" = ${paymentMethodId} AND p.status = 'POSTED'
            AND ((a."documentType" = ${SALE_SOURCE} AND a."documentId" = s.id)
              OR (a."documentType" = ${PURCHASE_SOURCE} AND a."documentId" IN (
                SELECT x.id FROM purchases x
                WHERE x."saleId" = s.id AND x."deletedAt" IS NULL))))`;
    return rows.map((r) => r.id);
  }

  private async record(
    tx: Tx,
    action: AuditAction,
    before: SaleRow | null,
    after: SaleRow | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.Sale,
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

/**
 * A unit sold more than once (traded in or returned between) belongs to its
 * newest sale; 409 if that is not among `items`. Returned sales count only
 * with `withReturned`.
 */
export async function assertNewestSale(
  tx: Tx,
  saleNumber: string,
  items: { id: string; serialUnitId: string | null }[],
  withReturned = false,
): Promise<void> {
  const ids = items.map((item) => item.id);
  const others = await tx.saleItem.findMany({
    where: {
      serialUnitId: { in: items.flatMap((i) => i.serialUnitId ?? []) },
      id: { notIn: ids },
      kind: { not: SaleItemKind.TRADE_IN },
      returnedQty: withReturned ? undefined : 0,
      sale: { deletedAt: null },
    },
    select: { id: true },
  });
  if (others.length === 0) return;
  const newest = await tx.stockMovement.findMany({
    where: {
      sourceLineId: { in: [...ids, ...others.map((o) => o.id)] },
      reason: StockReason.SALE,
      serialUnitId: { not: null },
    },
    orderBy: { createdAt: 'desc' },
    distinct: ['serialUnitId'],
    select: { sourceLineId: true, serialUnit: { select: { serial: true } } },
  });
  const newer = newest.find((m) => !ids.includes(m.sourceLineId!));
  if (newer) {
    throw new ConflictException(
      `Serial ${newer.serialUnit!.serial} of ${saleNumber} was sold again since.`,
    );
  }
}

const isTradeInInput = (item: { kind?: SaleItemKind }) =>
  item.kind === SaleItemKind.TRADE_IN;

const stockSource = (sale: { id: string; number: string }, userId: string) => ({
  type: SALE_SOURCE,
  id: sale.id,
  userId,
  details: { number: sale.number },
});

/** Lines with the same key are the same goods. */
function goodsKey(line: {
  kind: SaleItemKind;
  variantId: string;
  serial: string | null;
  quantity: number;
  isWaiting: boolean;
}): string {
  const group =
    isTradeIn(line) || line.kind === SaleItemKind.GIFT ? line.kind : 'SOLD';
  return [
    group,
    line.variantId,
    line.serial ?? '',
    line.quantity,
    line.isWaiting,
  ].join('|');
}

/** What can change on a line without moving goods. */
const itemColumns = (line: SaleLine) => ({
  mrp: line.mrp,
  unitPrice: line.unitPrice.toFixed(4),
  discountType: line.discountType,
  discountValue: line.discountValue.toFixed(4),
  discountAmount: line.discountAmount.toFixed(4),
  couponDiscount: line.couponDiscount.toFixed(4),
  lineTotal: line.lineTotal.toFixed(4),
  carePlanId: line.carePlanId,
  carePlanName: line.carePlanName,
  careCharge: line.careCharge.toFixed(4),
  warrantyUntil: line.warrantyUntil,
  note: line.note,
});

const columns = (
  { customerId, sellerId, date, coupon, charges, totals }: Draft,
  dto: UpdateSaleDto,
) => ({
  customerId,
  sellerId,
  date,
  subTotal: totals.subTotal.toFixed(4),
  discountTotal: totals.discountTotal.toFixed(4),
  couponId: coupon?.id ?? null,
  couponCode: coupon?.code ?? null,
  couponDiscount: (coupon?.discount ?? ZERO).toFixed(4),
  careTotal: totals.careTotal.toFixed(4),
  taxPercent: charges.taxPercent?.toFixed(2) ?? null,
  taxAmount: totals.taxAmount.toFixed(4),
  shippingCost: charges.shippingCost.toFixed(4),
  extraChargeName: dto.extraChargeName ?? null,
  extraCharge: charges.extraCharge.toFixed(4),
  tradeInTotal: totals.tradeInTotal.toFixed(4),
  grandTotal: totals.grandTotal.toFixed(4),
  recipientName: dto.recipientName ?? null,
  recipientPhone: dto.recipientPhone ?? null,
  address: dto.address ?? null,
  note: dto.note ?? null,
});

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
    FROM sales
    WHERE "deletedAt" IS NULL AND "grandTotal" > 0 AND ${where}
    ORDER BY id
    FOR UPDATE`;
  return rows.map((r) => ({
    type: SALE_SOURCE,
    id: r.id,
    number: r.number,
    date: r.date,
    sequence: r.numberValue,
    total: new Decimal(r.total),
    paid: new Decimal(r.paid),
  }));
};

/** Lets payments and returned goods find and settle due sales. */
export const saleSettlement: SettlementSource = {
  type: SALE_SOURCE,
  side: 'RECEIVABLE',
  label: 'sale',
  lockOpen: (tx, contactId, branchId) =>
    readOpen(
      tx,
      Prisma.sql`"customerId" = ${contactId} AND "branchId" = ${branchId} AND "paidAmount" < "grandTotal"`,
    ),
  lock: (tx, ids) =>
    ids.length === 0
      ? Promise.resolve([])
      : readOpen(tx, Prisma.sql`id IN (${Prisma.join(ids)})`),
  setPaid: async (tx, id, paid, paymentStatus) => {
    await tx.sale.update({
      where: { id },
      data: { paidAmount: paid.toFixed(4), paymentStatus },
    });
  },
};

/** The amounts of a sale as the API, audit log and invoice show them. */
export function saleAmounts(
  row: Omit<
    Prisma.SaleGetPayload<object>,
    'customerId' | 'journalEntryId' | 'deletedById' | 'orderId' | 'couponId'
  >,
) {
  return {
    subTotal: moneyText(row.subTotal)!,
    discountTotal: moneyText(row.discountTotal)!,
    couponCode: row.couponCode,
    couponDiscount: moneyText(row.couponDiscount)!,
    careTotal: moneyText(row.careTotal)!,
    taxPercent: moneyText(row.taxPercent),
    taxAmount: moneyText(row.taxAmount)!,
    shippingCost: moneyText(row.shippingCost)!,
    extraChargeName: row.extraChargeName,
    extraCharge: moneyText(row.extraCharge)!,
    tradeInTotal: moneyText(row.tradeInTotal)!,
    grandTotal: moneyText(row.grandTotal)!,
    paidAmount: moneyText(row.paidAmount)!,
    dueAmount: moneyText(row.grandTotal.abs().minus(row.paidAmount))!,
  };
}

function toDto(
  row: Omit<SaleRow, 'items' | 'exchanges' | 'journalEntry'> & {
    items: { kind: SaleItemKind; quantity: number }[];
  },
): Plain<SaleDto> {
  return {
    id: row.id,
    number: row.number,
    date: toCalendarDate(row.date),
    order: row.order,
    branch: row.branch,
    customer: row.customer,
    seller: row.seller,
    totalQuantity: row.items
      .filter((i) => !isTradeIn(i))
      .reduce((n, i) => n + i.quantity, 0),
    ...saleAmounts(row),
    paymentStatus: row.paymentStatus,
    recipientName: row.recipientName,
    recipientPhone: row.recipientPhone,
    address: row.address,
    note: row.note,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: SaleRow): AuditSnapshot {
  return {
    number: row.number,
    date: toCalendarDate(row.date),
    order: row.order?.number ?? null,
    branch: row.branch.code,
    customer: `${row.customer.name} (${row.customer.phone})`,
    seller: row.seller?.name ?? null,
    ...saleAmounts(row),
    paymentStatus: row.paymentStatus,
    items: row.items.map(
      (i) =>
        `${i.kind} ${i.variant.sku} ${i.serial ?? `x ${i.quantity}`} at ${moneyText(i.unitPrice)}`,
    ),
    recipientName: row.recipientName,
    recipientPhone: row.recipientPhone,
    address: row.address,
    note: row.note,
  };
}
