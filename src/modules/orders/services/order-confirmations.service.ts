import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  OrderConfirmationOptionType,
  OrderPaymentMethod,
  OrderPaymentState,
  OrderSource,
  OrderStatus,
  type Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { sum } from '../../accounting/ledger/allocation.js';
import { userRefSelect } from '../../accounting/dto/common.dto.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { isInUse, isUniqueViolation } from '../../catalog/prisma-errors.js';
import { GeoService } from '../../geo/geo.service.js';
import { StockSupport } from '../../inventory/services/stock-support.js';
import { decimal } from '../../purchases/services/purchase-support.js';
import type {
  ConfirmationDto,
  ConfirmationItemInputDto,
  ConfirmationListDto,
  ConfirmationOptionDto,
  ConfirmationQueryDto,
  CreateConfirmationOptionDto,
  DeliveryInfoDto,
  SaveConfirmationDto,
  UpdateConfirmationOptionDto,
} from '../dto/confirmation.dto.js';
import { orderLine } from '../order-math.js';
import { orderInclude, type OrderRow } from '../order-row.js';
import {
  itemColumns,
  OrderCatalog,
  type PricedLine,
} from './order-catalog.service.js';
import { OrderPayments } from './order-payments.service.js';
import { OrdersService, type Tx } from './orders.service.js';

const optionSelect = { select: { id: true, name: true, color: true } } as const;

const include = {
  order: { include: orderInclude },
  orderPerson: { select: userRefSelect },
  createdBy: { select: userRefSelect },
  advanceMedia: optionSelect,
  deliveryStatus: optionSelect,
  deliveryBy: optionSelect,
} satisfies Prisma.OrderConfirmationInclude;

type Row = Prisma.OrderConfirmationGetPayload<{ include: typeof include }>;

const OPTION_FIELDS = {
  advanceMediaId: OrderConfirmationOptionType.ADVANCE_MEDIA,
  deliveryStatusId: OrderConfirmationOptionType.DELIVERY_STATUS,
  deliveryById: OrderConfirmationOptionType.DELIVERY_BY,
} as const;

/** The advance is this payment of the order. */
const advanceId = (order: { number: string }) => `${order.number}-ADV`;

/**
 * Orders taken by phone or social media (Laravel OrderConfirmation). Saving
 * one raises a confirmed cash-on-delivery order; the lines, address and
 * totals live on that order. Edits reach it while it is still Confirmed;
 * after that only the confirmation's own fields change.
 */
@Injectable()
export class OrderConfirmations {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accounting: AccountingSupport,
    private readonly stock: StockSupport,
    private readonly geo: GeoService,
    private readonly orders: OrdersService,
    private readonly payments: OrderPayments,
    private readonly catalog: OrderCatalog,
  ) {}

  async list(query: ConfirmationQueryDto): Promise<ConfirmationListDto> {
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const contains = (value: string) =>
      ({ contains: value, mode: 'insensitive' }) as const;
    const where: Prisma.OrderConfirmationWhereInput = {
      deletedAt: null,
      date: { gte: from ?? undefined, lte: to ?? undefined },
      sourceMedia: query.sourceMedia,
      isOnline: query.orderType && query.orderType === 'online',
      orderPersonId: query.orderPersonId,
      advanceMediaId: query.advanceMediaId,
      deliveryStatusId: query.deliveryStatusId,
      deliveryById: query.deliveryById,
      confirmationDate:
        query.confirmed && (query.confirmed === 'yes' ? { not: null } : null),
      ...(search && {
        OR: [
          { invoiceNo: contains(search) },
          { order: { number: contains(search) } },
          { order: { street: contains(search) } },
          { order: { customer: { name: contains(search) } } },
          { order: { customer: { phone: { contains: search } } } },
        ],
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.orderConfirmation.findMany({
        where,
        include,
        orderBy: [{ date: order }, { createdAt: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.orderConfirmation.count({ where }),
    ]);
    return createPaginatedResult(
      await Promise.all(rows.map((row) => this.toDto(row))),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<ConfirmationDto> {
    return this.toDto(await this.load(id));
  }

  async create(
    user: AuthenticatedUser,
    dto: SaveConfirmationDto,
  ): Promise<ConfirmationDto> {
    const { customer, lines, advance, shippingCharge } = await this.check(dto);
    const { row, order } = await this.prisma.$transaction(async (tx) => {
      const order = await this.orders.place(tx, {
        source: OrderSource.CONFIRMATION,
        status: OrderStatus.CONFIRMED,
        paymentMethod: OrderPaymentMethod.COD,
        customerId: customer.id,
        recipientName: customer.name.slice(0, 191),
        recipientPhone: customer.phone,
        street: dto.address,
        districtId: dto.districtId,
        areaId: dto.areaId,
        customerNote: dto.note,
        shippingCharge,
        lines,
        createdById: user.id,
      });
      await this.syncAdvance(tx, user, order, advance, dto);
      const { id } = await tx.orderConfirmation.create({
        data: {
          ...ownColumns(dto),
          advanceAmount: advance.toFixed(4),
          advanceMediaId: dto.advanceMediaId,
          orderId: order.id,
          createdById: user.id,
        },
        select: { id: true },
      });
      const row = await this.load(id, tx);
      await this.record(tx, AuditAction.CREATED, null, row);
      return { row, order };
    });
    this.orders.announce(order);
    return this.toDto(row);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    dto: SaveConfirmationDto,
  ): Promise<ConfirmationDto> {
    const { customer, lines, advance, shippingCharge } = await this.check(dto);
    const place = await this.geo.check({
      districtId: dto.districtId,
      areaId: dto.areaId,
    });
    return this.save(id, async (tx, before) => {
      const order = await this.orders.lock(tx, before.orderId);
      const sync = order.status === OrderStatus.CONFIRMED;
      if (sync) {
        // What staff added on the order's own page stays with its product.
        const kept = new Map(order.items.map((i) => [i.variantId, i]));
        await tx.orderItem.deleteMany({ where: { orderId: order.id } });
        await tx.orderItem.createMany({
          data: lines.map((line, i) => {
            const old = kept.get(line.variant.id);
            kept.delete(line.variant.id);
            const carePercent = decimal(old?.carePercent ?? 0);
            return {
              ...itemColumns(line, i),
              ...(old && {
                carePlanId: old.carePlanId,
                carePlanName: old.carePlanName,
                carePercent: carePercent.toFixed(4),
                careCharge: orderLine({
                  ...line,
                  carePercent,
                }).careCharge.toFixed(4),
                giftVariantId: old.giftVariantId,
                preOwnedId: line.quantity === 1 ? old.preOwnedId : null,
              }),
              orderId: order.id,
            };
          }),
        });
        await tx.order.update({
          where: { id: order.id },
          data: {
            customerId: customer.id,
            ...(customer.id !== order.customerId && {
              recipientName: customer.name.slice(0, 191),
              recipientPhone: customer.phone,
            }),
            street: dto.address,
            districtId: place.districtId ?? null,
            areaId: place.areaId ?? null,
            customerNote: dto.note ?? null,
            shippingCharge: shippingCharge.toFixed(4),
          },
        });
        await this.syncAdvance(tx, user, order, advance, dto);
        await this.orders.retotal(tx, order.id);
        await this.orders.record(
          tx,
          AuditAction.UPDATED,
          order,
          await this.orders.load(order.id, tx),
        );
      }
      return {
        ...ownColumns(dto),
        ...(sync && {
          advanceAmount: advance.toFixed(4),
          advanceMediaId: dto.advanceMediaId ?? null,
        }),
      };
    });
  }

  /** "I called, they said yes." */
  async confirm(id: string, day?: string): Promise<ConfirmationDto> {
    const confirmationDate = await this.accounting.documentDate(day);
    return this.save(id, () => Promise.resolve({ confirmationDate }));
  }

  async delivery(id: string, dto: DeliveryInfoDto): Promise<ConfirmationDto> {
    const data = deliveryColumns(dto);
    return this.save(id, async (_tx, before) => {
      await this.checkOptions(dto, before);
      return data;
    });
  }

  /** The order it raised stays; delete or cancel that itself. */
  async remove(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const row = await this.load(id, tx);
      await tx.orderConfirmation.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await this.record(tx, AuditAction.DELETED, row, null);
    });
  }

  // ---------------------------------------------------------------- options

  async options(
    type?: OrderConfirmationOptionType,
  ): Promise<ConfirmationOptionDto[]> {
    const rows = await this.prisma.orderConfirmationOption.findMany({
      where: { type },
      orderBy: [{ type: 'asc' }, { sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map(optionDto);
  }

  createOption(dto: Plain<CreateConfirmationOptionDto>) {
    return this.saveOption(null, (tx) =>
      tx.orderConfirmationOption.create({ data: { ...dto } }),
    );
  }

  async updateOption(id: string, dto: Plain<UpdateConfirmationOptionDto>) {
    const before = await this.option(id);
    if (dto.type && dto.type !== before.type) {
      throw new BadRequestException('The type of an option cannot change.');
    }
    return this.saveOption(before, (tx) =>
      tx.orderConfirmationOption.update({ where: { id }, data: { ...dto } }),
    );
  }

  async removeOption(id: string): Promise<void> {
    const before = await this.option(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.orderConfirmationOption.delete({ where: { id } });
        await this.recordOption(tx, AuditAction.DELETED, before, null);
      });
    } catch (err) {
      if (!isInUse(err)) throw err;
      throw new ConflictException(
        `${before.name} is used on orders; disable it instead.`,
      );
    }
  }

  private async option(id: string): Promise<ConfirmationOptionDto> {
    const row = await this.prisma.orderConfirmationOption.findUnique({
      where: { id },
    });
    if (!row) throw new NotFoundException('Option not found.');
    return optionDto(row);
  }

  private async saveOption(
    before: ConfirmationOptionDto | null,
    write: (tx: Tx) => Promise<ConfirmationOptionDto>,
  ): Promise<ConfirmationOptionDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = optionDto(await write(tx));
        await this.recordOption(
          tx,
          before ? AuditAction.UPDATED : AuditAction.CREATED,
          before,
          row,
        );
        return row;
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      throw new ConflictException('There is already an option of this name.');
    }
  }

  private recordOption(
    tx: Tx,
    action: AuditAction,
    before: Plain<ConfirmationOptionDto> | null,
    after: Plain<ConfirmationOptionDto> | null,
  ) {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        entityType: AuditEntity.OrderConfirmationOption,
        entityId: row.id,
        entityLabel: row.name,
        action,
        before: before ? { ...before } : undefined,
        after: after ? { ...after } : undefined,
      },
      tx,
    );
  }

  // ---------------------------------------------------------------- helpers

  private async check(dto: SaveConfirmationDto) {
    const customer = await this.accounting.contact(dto.customerId);
    if (!customer.isCustomer) {
      throw new BadRequestException(`${customer.name} is not a customer.`);
    }
    if (dto.orderPersonId) {
      await this.stock.activeUser(dto.orderPersonId, 'orderPersonId');
    }
    if (dto.advancePaymentMethodId) {
      await this.payments.assertMethod(dto.advancePaymentMethodId);
    }
    await this.checkOptions(dto);
    const lines = await this.lines(dto.items);
    const shippingCharge = new Decimal(dto.shippingCharge ?? 0);
    const advance = new Decimal(dto.advanceAmount ?? 0);
    const total = sum(lines.map((l) => l.lineTotal)).plus(shippingCharge);
    if (advance.gt(total)) {
      throw new BadRequestException(
        `The advance is more than the order's ${total.toFixed(2)}.`,
      );
    }
    return { customer, lines, shippingCharge, advance };
  }

  /**
   * Stored like storefront lines: the regular price with a discount down to
   * the price agreed on the call.
   */
  private async lines(
    items: ConfirmationItemInputDto[],
  ): Promise<PricedLine[]> {
    const priced = await this.catalog.price(items, { online: false });
    return priced.map((line, i) => {
      if (line.variant.product.deletedAt) {
        throw new BadRequestException(line.problem!);
      }
      const agreed = new Decimal(items[i].unitPrice);
      const unitPrice = Decimal.max(agreed, line.unitPrice);
      const terms = {
        quantity: line.quantity,
        unitPrice,
        unitDiscount: unitPrice.minus(agreed),
        carePercent: line.carePercent,
      };
      // Phone orders earn no loyalty points (as Laravel).
      return { ...line, ...terms, ...orderLine(terms), purchasePoint: 0 };
    });
  }

  private async checkOptions(
    dto: Partial<Record<keyof typeof OPTION_FIELDS, string | null>>,
    before?: Row,
  ): Promise<void> {
    for (const [field, type] of Object.entries(OPTION_FIELDS)) {
      const key = field as keyof typeof OPTION_FIELDS;
      const id = dto[key];
      if (!id || id === before?.[key]) continue;
      const found = await this.prisma.orderConfirmationOption.count({
        where: { id, type },
      });
      if (found === 0) {
        throw new BadRequestException(`${field} is not a ${type} option.`);
      }
    }
  }

  /** The advance as a payment of the order: added, changed or taken away. */
  private async syncAdvance(
    tx: Tx,
    user: AuthenticatedUser,
    order: OrderRow,
    advance: Decimal,
    dto: SaveConfirmationDto,
  ): Promise<void> {
    const tranId = advanceId(order);
    const old = order.payments.find((p) => p.tranId === tranId);
    // Given back: it is history now.
    if (old?.status === OrderPaymentState.REFUNDED) return;
    if (old) {
      await tx.orderPayment.delete({ where: { id: old.id } });
      await tx.order.update({
        where: { id: order.id },
        data: { paidAmount: { decrement: old.amount } },
      });
    }
    if (advance.lte(0)) return;
    await this.payments.note(tx, order, advance, {
      tranId,
      paymentMethodId:
        dto.advancePaymentMethodId !== undefined
          ? dto.advancePaymentMethodId
          : (old?.paymentMethodId ?? null),
      createdById: old?.createdById ?? user.id,
    });
  }

  private async load(id: string, db: Tx = this.prisma): Promise<Row> {
    const row = await db.orderConfirmation.findFirst({
      where: { id, deletedAt: null },
      include,
    });
    if (!row) throw new NotFoundException('Order confirmation not found.');
    return row;
  }

  private async save(
    id: string,
    work: (
      tx: Tx,
      before: Row,
    ) => Promise<Prisma.OrderConfirmationUncheckedUpdateInput>,
  ): Promise<ConfirmationDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const before = await this.load(id, tx);
      const data = await work(tx, before);
      await tx.orderConfirmation.update({ where: { id }, data });
      const after = await this.load(id, tx);
      await this.record(tx, AuditAction.UPDATED, before, after);
      return after;
    });
    return this.toDto(row);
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
        entityType: AuditEntity.OrderConfirmation,
        entityId: row.id,
        entityLabel: row.order.number,
        action,
        before: before ? snapshot(before) : undefined,
        after: after ? snapshot(after) : undefined,
      },
      tx,
    );
  }

  private async toDto(row: Row): Promise<ConfirmationDto> {
    const order = await this.orders.toDto(row.order);
    return {
      id: row.id,
      order: { id: order.id, number: order.number, status: order.status },
      date: toCalendarDate(row.date),
      confirmationDate:
        row.confirmationDate && toCalendarDate(row.confirmationDate),
      customer: order.customer,
      address: row.order.street,
      districtId: row.order.districtId,
      areaId: row.order.areaId,
      sourceMedia: row.sourceMedia,
      isOnline: row.isOnline,
      orderPerson: row.orderPerson,
      items: order.items,
      goodsTotal: order.goodsTotal,
      shippingCharge: order.shippingCharge,
      grandTotal: order.grandTotal,
      advanceMedia: row.advanceMedia,
      advancePaymentMethod:
        row.order.payments.find((p) => p.tranId === advanceId(row.order))
          ?.paymentMethod ?? null,
      advanceAmount: moneyText(row.advanceAmount)!,
      dueAmount: order.dueAmount,
      cod: moneyText(row.cod)!,
      note: row.note,
      deliveryStatus: row.deliveryStatus,
      deliveryBy: row.deliveryBy,
      invoiceNo: row.invoiceNo,
      trackUrl: row.trackUrl,
      deliveryNote: row.deliveryNote,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
    };
  }
}

const deliveryColumns = ({
  deliveryStatusId,
  deliveryById,
  invoiceNo,
  trackUrl,
  deliveryNote,
}: DeliveryInfoDto) => ({
  deliveryStatusId,
  deliveryById,
  invoiceNo,
  trackUrl,
  deliveryNote,
});

const ownColumns = (dto: SaveConfirmationDto) => ({
  ...deliveryColumns(dto),
  date: fromCalendarDate(dto.date),
  confirmationDate:
    dto.confirmationDate && fromCalendarDate(dto.confirmationDate),
  sourceMedia: dto.sourceMedia,
  isOnline: dto.isOnline,
  orderPersonId: dto.orderPersonId,
  cod: dto.cod,
  note: dto.note,
});

const optionDto = (row: ConfirmationOptionDto): ConfirmationOptionDto => ({
  id: row.id,
  type: row.type,
  name: row.name,
  color: row.color,
  sortOrder: row.sortOrder,
  isActive: row.isActive,
});

const snapshot = (row: Row): AuditSnapshot => ({
  date: toCalendarDate(row.date),
  confirmationDate:
    row.confirmationDate && toCalendarDate(row.confirmationDate),
  sourceMedia: row.sourceMedia,
  orderType: row.isOnline ? 'online' : 'offline',
  orderPerson: row.orderPerson?.name ?? null,
  advanceMedia: row.advanceMedia?.name ?? null,
  advanceAmount: moneyText(row.advanceAmount),
  cod: moneyText(row.cod),
  note: row.note,
  deliveryStatus: row.deliveryStatus?.name ?? null,
  deliveryBy: row.deliveryBy?.name ?? null,
  invoiceNo: row.invoiceNo,
  trackUrl: row.trackUrl,
  deliveryNote: row.deliveryNote,
});
