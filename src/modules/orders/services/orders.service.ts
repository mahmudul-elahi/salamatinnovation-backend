import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AuditAction,
  DocumentType,
  OrderPaymentMethod,
  type OrderSource,
  OrderStatus,
  Prisma,
  SaleItemKind,
  SalesChannel,
  SerialStatus,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { sum } from '../../accounting/ledger/allocation.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { DocumentSequenceService } from '../../document-sequences/document-sequence.service.js';
import { GeoService } from '../../geo/geo.service.js';
import { toStockVariant } from '../../inventory/dto/common.dto.js';
import { lockStockIn } from '../../inventory/ledger/ledger.js';
import { StockSupport } from '../../inventory/services/stock-support.js';
import { deviceIsFree, usedUnits } from '../../pre-owned/pre-owned.rules.js';
import {
  type AppliedCoupon,
  CouponsService,
} from '../../promotions/services/coupons.service.js';
import { LoyaltyService } from '../../promotions/services/loyalty.service.js';
import { decimal } from '../../purchases/services/purchase-support.js';
import type {
  DeliveryDto,
  OrderActionDto,
  OrderDetailDto,
  OrderDto,
  OrderItemInputDto,
  OrderListDto,
  OrderQueryDto,
  UpdateOrderDto,
  UpdateOrderItemDto,
} from '../dto/order.dto.js';
import { orderLine, orderTotals } from '../order-math.js';
import {
  nextStatus,
  OPEN_STATUSES,
  type OrderAction,
  type SalesLeft,
  STATUS_LABELS,
} from '../order-status.js';
import {
  orderInclude,
  orderMoney,
  type OrderRow,
  unbooked,
} from '../order-row.js';
import {
  ORDER_PLACED_EVENT,
  ORDER_STATUS_EVENT,
  type OrderPlacedEvent,
  type OrderStatusEvent,
} from '../orders.events.js';
import {
  itemColumns,
  OrderCatalog,
  type PricedLine,
} from './order-catalog.service.js';

export type Tx = Prisma.TransactionClient;

export interface PlaceOrder extends Omit<DeliveryDto, 'customerNote'> {
  source: OrderSource;
  status: OrderStatus;
  customerId: string;
  accountId?: string | null;
  email?: string | null;
  paymentMethod: OrderPaymentMethod;
  customerNote?: string | null;
  shippingCharge: Decimal;
  bookingTotal?: Decimal;
  coupon?: AppliedCoupon | null;
  lines: PricedLine[];
  createdById: string | null;
}

/**
 * Online orders before and after they become sales. They belong to no
 * branch until approved, so everyone with orders:read sees them all.
 *
 * Locks: the order first, then (approving) what a sale locks, or stock.
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequenceService,
    private readonly catalog: OrderCatalog,
    private readonly geo: GeoService,
    private readonly stock: StockSupport,
    private readonly coupons: CouponsService,
    private readonly loyalty: LoyaltyService,
    private readonly events: EventEmitter2,
  ) {}

  // ------------------------------------------------------------------ reads

  async list(scope: BranchScope, query: OrderQueryDto): Promise<OrderListDto> {
    const { from, to } = AccountingSupport.period(query);
    if (query.branchId && !scope.canAccess(query.branchId)) {
      throw new BadRequestException('You do not work in this branch.');
    }
    const search = query.search?.trim();
    const contains = (value: string) =>
      ({ contains: value, mode: 'insensitive' }) as const;
    const where: Prisma.OrderWhereInput = {
      deletedAt: null,
      source: query.source,
      paymentMethod: query.paymentMethod,
      customerId: query.customerId,
      createdAt: {
        gte: from ?? undefined,
        lt: to ? new Date(to.getTime() + 86_400_000) : undefined,
      },
      AND: [
        ...(query.branchId
          ? [
              {
                OR: [
                  { branchId: query.branchId },
                  {
                    sales: {
                      some: { branchId: query.branchId, deletedAt: null },
                    },
                  },
                ],
              },
            ]
          : []),
        ...(search
          ? [
              {
                OR: [
                  { number: contains(search) },
                  { street: contains(search) },
                  { email: contains(search) },
                  { recipientName: contains(search) },
                  { recipientPhone: { contains: search } },
                  { customer: { name: contains(search) } },
                  { customer: { phone: { contains: search } } },
                  { payments: { some: { transactionId: contains(search) } } },
                  // Every word, in any order: "anker 20w".
                  {
                    items: {
                      some: {
                        variant: {
                          product: {
                            AND: search
                              .split(/\s+/)
                              .map((word) => ({ name: contains(word) })),
                          },
                        },
                      },
                    },
                  },
                ],
              },
            ]
          : []),
      ],
    };
    const page = { ...where, status: query.status };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total, counts] = await Promise.all([
      this.prisma.order.findMany({
        where: page,
        include: orderInclude,
        orderBy: [{ createdAt: order }, { id: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.order.count({ where: page }),
      this.prisma.order.groupBy({ by: ['status'], where, _count: true }),
    ]);
    return {
      ...createPaginatedResult(
        await Promise.all(rows.map((row) => this.toDto(row))),
        total,
        query.page,
        query.limit,
      ),
      counts: Object.fromEntries(
        Object.values(OrderStatus).map((status) => [
          status,
          counts.find((c) => c.status === status)?._count ?? 0,
        ]),
      ) as Record<OrderStatus, number>,
    };
  }

  async findById(id: string): Promise<OrderDetailDto> {
    return this.toDetail(await this.load(id));
  }

  async load(id: string, db: Tx = this.prisma): Promise<OrderRow> {
    const row = await db.order.findFirst({
      where: { id, deletedAt: null },
      include: orderInclude,
    });
    if (!row) throw new NotFoundException('Order not found.');
    return row;
  }

  /** The order, locked until the transaction ends. */
  async lock(tx: Tx, id: string): Promise<OrderRow> {
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id} FOR NO KEY UPDATE`;
    return this.load(id, tx);
  }

  address(row: OrderRow): Promise<string> {
    return this.geo.addressLine(row);
  }

  async toDto(row: OrderRow): Promise<Plain<OrderDto>> {
    const { paid, due, status } = orderMoney(row);
    return {
      id: row.id,
      number: row.number,
      source: row.source,
      status: row.status,
      customer: row.customer,
      paymentMethod: row.paymentMethod,
      paymentStatus: status,
      bookingTotal: moneyText(row.bookingTotal)!,
      goodsTotal: moneyText(row.goodsTotal)!,
      careTotal: moneyText(row.careTotal)!,
      couponCode: row.couponCode,
      couponDiscount: moneyText(row.couponDiscount)!,
      shippingCharge: moneyText(row.shippingCharge)!,
      grandTotal: moneyText(row.grandTotal)!,
      paidAmount: paid.toFixed(2),
      dueAmount: due.toFixed(2),
      recipientName: row.recipientName,
      recipientPhone: row.recipientPhone,
      address: await this.address(row),
      branch: row.branch,
      items: row.items.map((item) => ({
        id: item.id,
        variant: toStockVariant(item.variant),
        quantity: item.quantity,
        unitPrice: moneyText(item.unitPrice)!,
        unitDiscount: moneyText(item.unitDiscount)!,
        lineTotal: moneyText(item.lineTotal)!,
        couponDiscount: moneyText(item.couponDiscount)!,
        preOwnedId: item.preOwnedId,
        carePlanId: item.carePlanId,
        carePlanName: item.carePlanName,
        careCharge: moneyText(item.careCharge)!,
        purchasePoint: item.purchasePoint,
        gift: item.giftVariant && toStockVariant(item.giftVariant),
      })),
      sales: row.sales.map((sale) => ({
        id: sale.id,
        number: sale.number,
        branch: sale.branch,
        grandTotal: moneyText(sale.grandTotal)!,
        paidAmount: moneyText(sale.paidAmount)!,
      })),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async toDetail(row: OrderRow): Promise<OrderDetailDto> {
    return {
      ...(await this.toDto(row)),
      email: row.email,
      street: row.street,
      district: row.district,
      area: row.area,
      customerNote: row.customerNote,
      note: row.note,
      payments: row.payments.map((p) => ({
        id: p.id,
        gateway: p.gateway,
        status: p.status,
        amount: moneyText(p.amount)!,
        tranId: p.tranId,
        transactionId: p.transactionId,
        paymentMethod: p.paymentMethod,
        bookedAt: p.bookedAt,
        note: p.note,
        createdBy: p.createdBy,
        createdAt: p.createdAt,
      })),
      history: row.history.map(({ from, to, note, by, at }) => ({
        from,
        to,
        note,
        by,
        at,
      })),
      confirmationId: row.confirmation?.deletedAt
        ? null
        : (row.confirmation?.id ?? null),
      createdBy: row.createdBy,
    };
  }

  // ----------------------------------------------------------------- writes

  /** Saves a new order; `announce` it once committed. */
  async place(tx: Tx, input: PlaceOrder): Promise<OrderRow> {
    const place = await this.geo.check({
      districtId: input.districtId,
      areaId: input.areaId,
    });
    await this.holdDevices(
      tx,
      input.lines.flatMap((l) => l.preOwnedId ?? []),
    );
    const { coupon } = input;
    const totals = orderTotals(input.lines, {
      couponDiscount: coupon?.discount ?? new Decimal(0),
      shippingCharge: input.shippingCharge,
    });
    const { value, number } = await this.sequences.next(tx, DocumentType.ORDER);
    const { id } = await tx.order.create({
      data: {
        number,
        numberValue: value,
        source: input.source,
        status: input.status,
        customerId: input.customerId,
        accountId: input.accountId,
        email: input.email,
        paymentMethod: input.paymentMethod,
        bookingTotal: (input.bookingTotal ?? new Decimal(0)).toFixed(4),
        couponId: coupon?.id,
        couponCode: coupon?.code,
        ...totalColumns(totals),
        shippingCharge: input.shippingCharge.toFixed(4),
        recipientName: input.recipientName,
        recipientPhone: input.recipientPhone,
        street: input.street,
        districtId: place.districtId,
        areaId: place.areaId,
        customerNote: input.customerNote,
        createdById: input.createdById,
        items: {
          create: input.lines.map((line, i) => ({
            ...itemColumns(line, i),
            couponDiscount: (coupon?.shares[i] ?? new Decimal(0)).toFixed(4),
          })),
        },
        history: {
          create: { to: input.status, byId: input.createdById },
        },
      },
      select: { id: true },
    });
    if (coupon) {
      await this.coupons.claim(
        tx,
        coupon.id,
        {
          contactId: input.customerId,
          accountId: input.accountId,
          email: input.email,
        },
        id,
      );
    }
    const row = await this.load(id, tx);
    await this.record(tx, AuditAction.CREATED, null, row);
    return row;
  }

  announce(row: OrderRow): void {
    this.events.emit(ORDER_PLACED_EVENT, {
      orderId: row.id,
      number: row.number,
      total: moneyText(row.grandTotal)!,
    } satisfies OrderPlacedEvent);
  }

  /** Notes can change any time; the rest until it becomes a sale. */
  async update(id: string, dto: UpdateOrderDto): Promise<OrderDetailDto> {
    const { note, customerNote, shippingCharge, couponCode, ...delivery } = dto;
    return this.change(id, async (tx, row) => {
      if (
        shippingCharge !== undefined ||
        couponCode !== undefined ||
        Object.values(delivery).some((value) => value !== undefined)
      ) {
        assertOpen(row);
      }
      // A new district without an area clears the old area.
      const moved =
        delivery.districtId !== undefined || delivery.areaId !== undefined;
      const place = moved
        ? await this.geo.check({
            districtId:
              delivery.districtId !== undefined
                ? delivery.districtId
                : delivery.areaId
                  ? undefined
                  : row.districtId,
            areaId: delivery.areaId ?? null,
          })
        : {};
      await tx.order.update({
        where: { id },
        data: { ...delivery, ...place, note, customerNote, shippingCharge },
      });
      if (couponCode !== undefined && couponCode !== row.couponCode) {
        await this.setCoupon(tx, row, couponCode);
      }
      if (shippingCharge !== undefined || couponCode !== undefined) {
        await this.retotal(tx, id);
      }
    });
  }

  async addItem(id: string, dto: OrderItemInputDto): Promise<OrderDetailDto> {
    return this.change(id, async (tx, row) => {
      assertOpen(row);
      const [line] = await this.catalog.accept([dto], { online: false });
      await this.holdDevices(tx, dto.preOwnedId ? [dto.preOwnedId] : []);
      const last = Math.max(0, ...row.items.map((i) => i.sortOrder));
      await tx.orderItem.create({
        data: { ...itemColumns(line, last + 1), orderId: id },
      });
      await this.retotal(tx, id);
    });
  }

  /**
   * Another variant gets today's price; otherwise the price agreed stays.
   * A care plan or gift the new product does not come with is dropped,
   * unless the request names it.
   */
  async updateItem(
    id: string,
    itemId: string,
    dto: UpdateOrderItemDto,
  ): Promise<OrderDetailDto> {
    return this.change(id, async (tx, row) => {
      assertOpen(row);
      const item = ownItem(row, itemId);
      const request = {
        variantId: dto.variantId ?? item.variantId,
        preOwnedId: item.preOwnedId,
        quantity: dto.quantity ?? item.quantity,
      };
      const swapped = request.variantId !== item.variantId;
      if (swapped && item.preOwnedId) {
        throw new BadRequestException(
          'A used device is not swapped for something else; add that as a line and remove this one.',
        );
      }
      const options = { online: false, orderId: id };
      const carePlanId =
        dto.carePlanId !== undefined ? dto.carePlanId : item.carePlanId;
      const giftVariantId =
        dto.giftVariantId !== undefined
          ? dto.giftVariantId
          : item.giftVariantId;
      const asked = {
        carePlanId: dto.carePlanId,
        giftVariantId: dto.giftVariantId,
      };
      const [, withCare, withGift] = await Promise.all([
        this.catalog.accept([{ ...request, ...asked }], options),
        this.catalog.price([{ ...request, carePlanId }], options),
        this.catalog.price([{ ...request, giftVariantId }], options),
      ]);
      // The price asked for, else today's for another variant, else the agreed one.
      const agreed = swapped ? withCare[0] : item;
      const price = {
        unitPrice: decimal(dto.unitPrice ?? agreed.unitPrice),
        unitDiscount: decimal(dto.unitDiscount ?? agreed.unitDiscount),
      };
      if (price.unitDiscount.gt(price.unitPrice)) {
        throw new BadRequestException(
          'unitDiscount cannot be more than unitPrice.',
        );
      }
      const line = {
        ...withCare[0],
        ...price,
        ...orderLine({
          quantity: request.quantity,
          ...price,
          carePercent: withCare[0].carePercent,
        }),
        gift: withGift[0].problem ? null : withGift[0].gift,
      };
      if (swapped) {
        await tx.orderItem.update({
          where: { id: itemId },
          data: itemColumns(line, item.sortOrder),
        });
      } else {
        // The care plan keeps its agreed percentage, even one since withdrawn.
        const care =
          dto.carePlanId === undefined || dto.carePlanId === item.carePlanId
            ? {
                carePlanId: item.carePlanId,
                carePlanName: item.carePlanName,
                carePercent: decimal(item.carePercent),
              }
            : {
                carePlanId: line.carePlanId,
                carePlanName: line.carePlanName,
                carePercent: line.carePercent,
              };
        const amounts = orderLine({
          quantity: request.quantity,
          ...price,
          carePercent: care.carePercent,
        });
        await tx.orderItem.update({
          where: { id: itemId },
          data: {
            quantity: request.quantity,
            unitPrice: price.unitPrice.toFixed(4),
            unitDiscount: price.unitDiscount.toFixed(4),
            carePlanId: care.carePlanId,
            carePlanName: care.carePlanName,
            carePercent: care.carePercent.toFixed(4),
            lineTotal: amounts.lineTotal.toFixed(4),
            careCharge: amounts.careCharge.toFixed(4),
            purchasePoint: line.purchasePoint,
            giftVariantId:
              dto.giftVariantId === undefined
                ? item.giftVariantId
                : dto.giftVariantId,
          },
        });
      }
      await this.retotal(tx, id);
    });
  }

  async removeItem(id: string, itemId: string): Promise<OrderDetailDto> {
    return this.change(id, async (tx, row) => {
      assertOpen(row);
      ownItem(row, itemId);
      if (row.items.length === 1) {
        throw new ConflictException(
          'An order needs a product; cancel it instead.',
        );
      }
      await tx.orderItem.delete({ where: { id: itemId } });
      await this.retotal(tx, id);
    });
  }

  /**
   * Totals from the saved lines; the coupon and what is set aside follow
   * them. Refused when the coupon no longer fits.
   */
  async retotal(tx: Tx, id: string): Promise<void> {
    const row = await this.load(id, tx);
    const shares = await this.couponShares(tx, row);
    for (const [i, item] of row.items.entries()) {
      if (shares[i].eq(item.couponDiscount.toString())) continue;
      await tx.orderItem.update({
        where: { id: item.id },
        data: { couponDiscount: shares[i].toFixed(4) },
      });
    }
    const totals = orderTotals(
      row.items.map((i) => ({
        lineTotal: decimal(i.lineTotal),
        careCharge: decimal(i.careCharge),
      })),
      {
        couponDiscount: sum(shares),
        shippingCharge: decimal(row.shippingCharge),
      },
    );
    if (totals.grandTotal.lt(row.paidAmount.toString())) {
      throw new ConflictException(
        `${moneyText(row.paidAmount)} is already received, more than the new total of ${totals.grandTotal.toFixed(2)}. Refund some first.`,
      );
    }
    await tx.order.update({
      where: { id },
      data: {
        ...totalColumns(totals),
        bookingTotal: Decimal.min(
          decimal(row.bookingTotal),
          totals.grandTotal,
        ).toFixed(4),
      },
    });
    if (row.branchId) await this.reserve(tx, row, row.branchId);
  }

  async act(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    { action, note, branchId }: OrderActionDto,
  ): Promise<OrderDetailDto> {
    if (branchId && action !== 'confirm') {
      throw new BadRequestException('branchId goes with confirm.');
    }
    if (branchId) await this.stock.ownBranch(scope, branchId, 'order');
    await this.move(id, action, {
      byId: user.id,
      note,
      after: async (tx, row) => {
        if (branchId) await this.reserve(tx, row, branchId);
      },
    });
    return this.findById(id);
  }

  /** Changes the status (also for the system: `byId` null). */
  async move(
    id: string,
    action: OrderAction,
    {
      byId,
      note,
      check,
      after,
    }: {
      byId: string | null;
      note?: string | null;
      /** False, under the lock: leave it. */
      check?: (row: OrderRow) => boolean;
      after?: (tx: Tx, row: OrderRow) => Promise<void>;
    },
  ): Promise<void> {
    const event = await this.prisma.$transaction(
      async (tx): Promise<OrderStatusEvent | null> => {
        const row = await this.lock(tx, id);
        if (check && !check(row)) return null;
        const to = nextStatus(
          row.status,
          action,
          await this.salesLeft(tx, row),
        );
        if (action === 'cancel' || action === 'resume') {
          await this.release(tx, id);
          // Its sales, if any, were deleted and their payments voided: the
          // money waits to be booked again, or refunded.
          await tx.orderPayment.updateMany({
            where: { orderId: id, bookedAt: { not: null } },
            data: { bookedAt: null },
          });
        }
        // Cancelled: its used devices may be promised to someone else now.
        if (!OPEN_STATUSES.includes(row.status) && OPEN_STATUSES.includes(to)) {
          await this.holdDevices(
            tx,
            row.items.flatMap((i) => i.preOwnedId ?? []),
            id,
          );
        }
        await this.setStatus(tx, row, to, byId, note);
        await after?.(tx, row);
        return { orderId: id, from: row.status, to };
      },
    );
    if (event) this.events.emit(ORDER_STATUS_EVENT, event);
  }

  async setStatus(
    tx: Tx,
    row: OrderRow,
    to: OrderStatus,
    byId: string | null,
    note?: string | null,
  ): Promise<void> {
    await tx.order.update({ where: { id: row.id }, data: { status: to } });
    await tx.orderStatusHistory.create({
      data: { orderId: row.id, from: row.status, to, note, byId },
    });
    await this.audit.record(
      {
        entityType: AuditEntity.Order,
        entityId: row.id,
        entityLabel: row.number,
        action: AuditAction.UPDATED,
        before: { status: row.status },
        after: { status: to, ...(note && { note }) },
      },
      tx,
    );
    await this.loyalty.sync(tx, row.id);
  }

  async reserveIn(
    scope: BranchScope,
    id: string,
    branchId: string | null,
  ): Promise<OrderDetailDto> {
    if (branchId) await this.stock.ownBranch(scope, branchId, 'order');
    return this.change(id, async (tx, row) => {
      assertOpen(row);
      if (branchId) await this.reserve(tx, row, branchId);
      else await this.release(tx, id);
    });
  }

  /** Cancelled orders and those never paid for; sales keep theirs. */
  async remove(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.lock(tx, id);
      if (row.sales.length > 0) {
        throw new ConflictException(
          `${row.number} is a sale; delete its sales first.`,
        );
      }
      if (unbooked(row).length > 0 || row.paidAmount.gt(0)) {
        throw new ConflictException(
          `${moneyText(row.paidAmount)} was received for ${row.number}; refund it first.`,
        );
      }
      await this.release(tx, id);
      const deletedAt = new Date();
      await tx.order.update({ where: { id }, data: { deletedAt } });
      await tx.orderConfirmation.updateMany({
        where: { orderId: id, deletedAt: null },
        data: { deletedAt },
      });
      await this.record(tx, AuditAction.DELETED, row, null);
    });
  }

  /** Nothing set aside any more. */
  async release(tx: Tx, id: string): Promise<void> {
    await tx.stockReservation.deleteMany({ where: { orderId: id } });
    await tx.order.update({ where: { id }, data: { branchId: null } });
  }

  // ---------------------------------------------------------------- helpers

  /** Runs a change under the order's lock and records it. */
  async change(
    id: string,
    work: (tx: Tx, row: OrderRow) => Promise<void>,
  ): Promise<OrderDetailDto> {
    const saved = await this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, id);
      await work(tx, before);
      const after = await this.load(id, tx);
      await this.record(tx, AuditAction.UPDATED, before, after);
      return after;
    });
    return this.toDetail(saved);
  }

  /** Gives the order another coupon (as for a new order), or none. */
  private async setCoupon(
    tx: Tx,
    row: OrderRow,
    code: string | null,
  ): Promise<void> {
    const { id } = row;
    let couponId: string | null = null;
    if (code) {
      const customer = {
        contactId: row.customerId,
        email: row.email,
      };
      const coupon = await this.coupons.apply(
        code,
        basket(row),
        { channel: SalesChannel.ONLINE, customer },
        tx,
      );
      couponId = coupon.id;
      await this.coupons.claim(tx, couponId, customer, id);
    }
    await tx.order.update({
      where: { id },
      data: { couponId, couponCode: code },
    });
    await tx.orderItem.updateMany({
      where: { orderId: id },
      data: { couponDiscount: 0 },
    });
  }

  private async couponShares(tx: Tx, row: OrderRow): Promise<Decimal[]> {
    if (!row.couponId) {
      return row.items.map((i) =>
        Decimal.min(decimal(i.couponDiscount), decimal(i.lineTotal)),
      );
    }
    try {
      const { shares } = await this.coupons.apply(
        row.couponCode!,
        basket(row),
        { channel: SalesChannel.ONLINE, agreed: true },
        tx,
      );
      return shares;
    } catch (err) {
      if (!(err instanceof BadRequestException)) throw err;
      throw new ConflictException(
        `${err.message} Take it off the order first (couponCode: null).`,
      );
    }
  }

  /** Locks used devices until the order is saved; 409 if one is taken. */
  private async holdDevices(
    tx: Tx,
    ids: string[],
    orderId?: string,
  ): Promise<void> {
    if (ids.length === 0) return;
    await tx.$queryRaw`
      SELECT id FROM pre_owned WHERE id IN (${Prisma.join(ids)})
      ORDER BY id FOR NO KEY UPDATE`;
    const free = await tx.preOwned.count({
      where: { id: { in: ids }, AND: [deviceIsFree(orderId)] },
    });
    if (free < new Set(ids).size) {
      throw new ConflictException('A used device is no longer available.');
    }
  }

  /**
   * Sets the lines (as saved now) and their gifts aside in a branch, or a
   * 409 when it has too few. Pre-orders have nothing to set aside yet.
   */
  private async reserve(
    tx: Tx,
    { id }: OrderRow,
    branchId: string,
  ): Promise<void> {
    const items = await tx.orderItem.findMany({
      where: { orderId: id },
      select: {
        quantity: true,
        variant: { select: { id: true, sku: true, isPreorder: true } },
        giftVariant: { select: { id: true, sku: true, isPreorder: true } },
        preOwned: {
          select: {
            serialUnit: {
              select: { serial: true, branchId: true, status: true },
            },
          },
        },
      },
    });
    for (const { preOwned } of items) {
      const unit = preOwned?.serialUnit;
      if (
        unit &&
        (unit.branchId !== branchId || unit.status !== SerialStatus.IN_STOCK)
      ) {
        throw new ConflictException(
          `The used device ${unit.serial} is not in this branch's stock.`,
        );
      }
    }
    const wanted = new Map<string, { sku: string; quantity: number }>();
    for (const { quantity, variant, giftVariant, preOwned } of items) {
      for (const goods of [variant, giftVariant]) {
        const isDevice = goods === variant && preOwned;
        if (!goods || (goods.isPreorder && !isDevice)) continue;
        const { quantity: before = 0 } = wanted.get(goods.id) ?? {};
        wanted.set(goods.id, { sku: goods.sku, quantity: before + quantity });
      }
    }
    const variantIds = [...wanted.keys()];
    // First, so its own used devices count as set aside below.
    await tx.order.update({ where: { id }, data: { branchId } });
    // Rows of the old branch go; only the new one's stock needs the lock.
    await tx.stockReservation.deleteMany({ where: { orderId: id } });
    await lockStockIn(
      tx,
      variantIds.map((variantId) => ({ branchId, variantId, serial: null })),
    );
    if (!(await this.stock.allowNegativeStock())) {
      const where = { branchId, variantId: { in: variantIds } };
      const [levels, others, used] = await Promise.all([
        tx.stockLevel.findMany({ where }),
        tx.stockReservation.groupBy({
          by: ['variantId'],
          where,
          _sum: { quantity: true },
        }),
        usedUnits(tx, variantIds, { id: branchId }),
      ]);
      for (const [variantId, { sku, quantity }] of wanted) {
        const inStock =
          levels.find((l) => l.variantId === variantId)?.quantity ?? 0;
        const taken =
          others.find((o) => o.variantId === variantId)?._sum.quantity ?? 0;
        const free = Math.max(inStock - taken - (used.get(variantId) ?? 0), 0);
        if (free < quantity) {
          throw new ConflictException(
            `This branch has ${free} of ${sku} free; the order needs ${quantity}.`,
          );
        }
      }
    }
    await tx.stockReservation.createMany({
      data: [...wanted].map(([variantId, { quantity }]) => ({
        orderId: id,
        variantId,
        branchId,
        quantity,
      })),
    });
  }

  private async salesLeft(tx: Tx, row: OrderRow): Promise<SalesLeft> {
    if (row.sales.length === 0) return { standing: false, goodsOut: false };
    const items = await tx.saleItem.findMany({
      where: {
        saleId: { in: row.sales.map((s) => s.id) },
        kind: { notIn: [SaleItemKind.TRADE_IN, SaleItemKind.GIFT] },
      },
      select: { quantity: true, returnedQty: true },
    });
    return {
      standing: true,
      goodsOut: items.some((i) => i.returnedQty < i.quantity),
    };
  }

  async record(
    tx: Tx,
    action: AuditAction,
    before: OrderRow | null,
    after: OrderRow | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.Order,
        entityId: row.id,
        entityLabel: row.number,
        action,
        before: before ? snapshot(before) : undefined,
        after: after ? snapshot(after) : undefined,
      },
      tx,
    );
  }
}

const basket = (row: OrderRow) =>
  row.items.map((item) => ({
    variantId: item.variantId,
    preOwnedId: item.preOwnedId,
    amount: decimal(item.lineTotal),
  }));

export function assertOpen(row: OrderRow): void {
  if (!OPEN_STATUSES.includes(row.status)) {
    throw new ConflictException(
      `${row.number} is ${STATUS_LABELS[row.status].toLowerCase()} and cannot change. ${row.sales.length > 0 ? 'Change its sale instead.' : ''}`.trim(),
    );
  }
}

function ownItem(row: OrderRow, itemId: string) {
  const item = row.items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundException('Order line not found.');
  return item;
}

const totalColumns = ({
  goodsTotal,
  careTotal,
  couponDiscount,
  grandTotal,
}: ReturnType<typeof orderTotals>) => ({
  goodsTotal: goodsTotal.toFixed(4),
  careTotal: careTotal.toFixed(4),
  couponDiscount: couponDiscount.toFixed(4),
  grandTotal: grandTotal.toFixed(4),
});

const snapshot = (row: OrderRow): AuditSnapshot => ({
  number: row.number,
  status: row.status,
  customer: `${row.customer.name} (${row.customer.phone})`,
  recipient: `${row.recipientName} (${row.recipientPhone})`,
  address: [row.street, row.area?.name, row.district?.name]
    .filter(Boolean)
    .join(', '),
  customerNote: row.customerNote,
  note: row.note,
  branch: row.branch?.code ?? null,
  items: row.items
    .map((i) =>
      [
        `${i.quantity} x ${i.variant.sku} at ${decimal(i.unitPrice).minus(decimal(i.unitDiscount)).toFixed(2)}`,
        i.preOwned && `used ${i.preOwned.serialUnit.serial}`,
        i.carePlanName,
        i.giftVariant && `gift ${i.giftVariant.sku}`,
      ]
        .filter(Boolean)
        .join(', '),
    )
    .join('; '),
  coupon: row.couponCode,
  couponDiscount: moneyText(row.couponDiscount),
  shippingCharge: moneyText(row.shippingCharge),
  grandTotal: moneyText(row.grandTotal),
  paidAmount: moneyText(row.paidAmount),
});
