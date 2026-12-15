import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  CourierProvider,
  Prisma,
  type Shipment,
  ShipmentEventSource,
  ShipmentState,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { createPaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import type { Plain } from '../../common/types/plain.js';
import { moneyText } from '../../common/validation/money.js';
import { normalizePhone } from '../../common/validation/phone.js';
import { PrismaService } from '../../database/prisma.service.js';
import { RedisService } from '../../infrastructure/redis/redis.service.js';
import {
  branchRefSelect,
  userRefSelect,
} from '../accounting/dto/common.dto.js';
import { AccountingSupport } from '../accounting/services/accounting-support.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { COMPANY_SETTINGS } from '../settings/definitions/company.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { PathaoCourier } from './adapters/pathao.js';
import { RedxCourier } from './adapters/redx.js';
import { SteadfastCourier } from './adapters/steadfast.js';
import {
  type Courier,
  COURIER_NAMES,
  type CourierNews,
  isFinal,
  localPhone,
  stateOf,
} from './courier.js';
import type {
  BookShipmentDto,
  ShipmentDto,
  ShipmentListDto,
  ShipmentQueryDto,
  ShipmentTrackingDto,
} from './couriers.dto.js';

const include = {
  sale: { select: { id: true, number: true } },
  branch: { select: branchRefSelect },
  createdBy: { select: userRefSelect },
} as const;
type Row = Prisma.ShipmentGetPayload<{ include: typeof include }>;

/** Parcels at the couriers: booking, the list, tracking. */
@Injectable()
export class Shipments {
  private readonly couriers: Record<CourierProvider, Courier>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
    private readonly accounting: AccountingSupport,
    private readonly settings: SettingsService,
    pathao: PathaoCourier,
    steadfast: SteadfastCourier,
    redx: RedxCourier,
  ) {
    this.couriers = { PATHAO: pathao, STEADFAST: steadfast, REDX: redx };
  }

  courier(provider: CourierProvider): Courier {
    return this.couriers[provider];
  }

  async list(
    scope: BranchScope,
    query: ShipmentQueryDto,
  ): Promise<ShipmentListDto> {
    const { from, to } = AccountingSupport.period(query);
    const { timeZone } = await this.settings.get(COMPANY_SETTINGS);
    const search = query.search?.trim();
    const like = { contains: search, mode: 'insensitive' } as const;
    const where: Prisma.ShipmentWhereInput = {
      provider: query.provider && { in: query.provider },
      state: query.state,
      saleId: query.saleId,
      bookedAt: {
        gte: from ? startOfDay(from, timeZone) : undefined,
        lt: to
          ? startOfDay(new Date(to.getTime() + 86_400_000), timeZone)
          : undefined,
      },
      AND: [
        this.visible(scope, query.branchId),
        search
          ? {
              OR: [
                { invoiceNumber: like },
                { consignmentId: like },
                { trackingCode: like },
                { recipientName: like },
                {
                  recipientPhone: {
                    contains: normalizePhone(search) ?? search,
                  },
                },
              ],
            }
          : {},
      ],
    };
    const [rows, sums] = await Promise.all([
      this.prisma.shipment.findMany({
        where,
        include,
        orderBy: [{ bookedAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.shipment.aggregate({
        where,
        _count: true,
        _sum: { amount: true, discount: true, deliveryFee: true },
      }),
    ]);
    return {
      ...createPaginatedResult(
        rows.map(toDto),
        sums._count,
        query.page,
        query.limit,
      ),
      totals: {
        amount: moneyText(sums._sum.amount ?? 0)!,
        discount: moneyText(sums._sum.discount ?? 0)!,
        deliveryFee: moneyText(sums._sum.deliveryFee ?? 0)!,
      },
    };
  }

  /** The parcel with its history, after asking the courier. */
  async track(scope: BranchScope, id: string): Promise<ShipmentTrackingDto> {
    const row = await this.prisma.shipment.findFirst({
      where: { id, AND: this.visible(scope) },
    });
    if (!row) throw new NotFoundException('Parcel not found.');
    let messages: ShipmentTrackingDto['messages'] = [];
    let problem: string | null = null;
    try {
      const news = await this.courier(row.provider).track(row);
      messages = news.messages;
      if (news.status) {
        await this.apply(
          id,
          { status: news.status, at: new Date() },
          ShipmentEventSource.TRACKING,
        );
      }
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      problem = err.message;
    }
    const now = await this.prisma.shipment.findUniqueOrThrow({
      where: { id },
      include: { ...include, events: { orderBy: { at: 'desc' } } },
    });
    return {
      ...toDto(now),
      events: now.events.map(({ source, status, message, at }) => ({
        source,
        status,
        message,
        at,
      })),
      messages,
      problem,
    };
  }

  async book(
    userId: string,
    scope: BranchScope,
    saleId: string,
    dto: BookShipmentDto,
  ): Promise<ShipmentDto> {
    const sale = await this.prisma.sale.findFirst({
      where: { id: saleId, deletedAt: null },
      include: {
        customer: { select: { name: true, phone: true, email: true } },
        order: { select: { email: true } },
        items: {
          where: { kind: { not: 'TRADE_IN' } },
          select: {
            variant: { select: { product: { select: { name: true } } } },
          },
        },
      },
    });
    if (!sale || !scope.canAccess(sale.branchId)) {
      throw new NotFoundException('Sale not found.');
    }
    const address = dto.address ?? sale.address;
    if (!address) {
      throw new ConflictException('The sale has no address: type one.');
    }
    const { provider } = dto;
    const phone =
      dto.recipientPhone ?? sale.recipientPhone ?? sale.customer.phone;
    const due = Decimal.max(
      new Decimal(sale.grandTotal.toString()).minus(sale.paidAmount.toString()),
      0,
    );
    const products = sale.items.map((i) => i.variant.product.name);
    const booking = {
      invoiceNumber: sale.number,
      storeId: dto.storeId,
      recipientName:
        dto.recipientName ?? sale.recipientName ?? sale.customer.name,
      phone: localPhone(phone),
      otherPhone: dto.otherPhone ? localPhone(dto.otherPhone) : undefined,
      email: dto.email ?? sale.order?.email ?? sale.customer.email ?? undefined,
      address,
      cityId: dto.cityId,
      zoneId: dto.zoneId,
      areaId: dto.areaId,
      district: dto.district ?? undefined,
      thana: dto.thana ?? undefined,
      itemType: dto.itemType ?? ('PARCEL' as const),
      deliveryType: dto.deliveryType ?? ('HOME' as const),
      quantity: dto.quantity ?? 1,
      weightKg: dto.weightKg ?? 0.5,
      amount: dto.amount ?? due.toDecimalPlaces(0).toNumber(),
      value: Decimal.max(sale.grandTotal.toString(), 0)
        .toDecimalPlaces(0)
        .toNumber(),
      isExchange: dto.isExchange ?? false,
      itemDescription:
        dto.itemDescription ??
        ([...new Set(products)].join(', ').slice(0, 255) || sale.number),
      note: dto.note ?? undefined,
    };

    // Two clicks must not send two riders.
    const lock = `courier_booking:${saleId}`;
    if (!(await this.redis.setIfAbsent(lock, '1', 120_000))) {
      throw new ConflictException('This sale is being booked right now.');
    }
    try {
      const open =
        !dto.again &&
        (await this.prisma.shipment.findFirst({
          where: {
            saleId,
            state: { notIn: [ShipmentState.CANCELLED, ShipmentState.RETURNED] },
          },
        }));
      if (open) {
        throw new ConflictException(
          `${sale.number} already has a parcel at ${COURIER_NAMES[open.provider]} (${open.consignmentId}). Send again: true to book another.`,
        );
      }
      const booked = await this.courier(provider).book(booking);
      const data = {
        trackingCode: booked.trackingCode,
        trackingLink: booked.trackingLink,
        invoiceNumber: sale.number,
        saleId,
        branchId: sale.branchId,
        storeName: booked.storeName,
        recipientName: booking.recipientName,
        recipientPhone: normalizePhone(phone)!,
        address,
        area: booked.area?.slice(0, 300),
        itemType: booking.itemType,
        deliveryType: booking.deliveryType,
        quantity: booking.quantity,
        weightKg: booking.weightKg,
        amount: booking.amount,
        isExchange: booking.isExchange,
        note: booking.note,
        createdById: userId,
      };
      const key = { provider, consignmentId: booked.consignmentId };
      const row = await this.prisma.$transaction(async (tx) => {
        // A sync may have fetched it a moment ago.
        const saved = await tx.shipment.upsert({
          where: { provider_consignmentId: key },
          create: {
            ...key,
            ...data,
            status: booked.status,
            state: stateOf(booked.status) ?? ShipmentState.BOOKED,
            deliveryFee: booked.deliveryFee,
            paymentStatus: booked.paymentStatus,
            events: {
              create: {
                source: ShipmentEventSource.BOOKING,
                status: booked.status,
              },
            },
          },
          update: data,
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Shipment,
            entityId: saved.id,
            entityLabel: shipmentLabel(saved),
            action: AuditAction.CREATED,
            after: {
              sale: sale.number,
              amount: moneyText(saved.amount),
              recipient: `${saved.recipientName} ${saved.recipientPhone}`,
              address,
            },
          },
          tx,
        );
        return saved;
      });
      return toDto(row);
    } finally {
      await this.redis.del(lock);
    }
  }

  /**
   * Takes over what a courier says. News older than the last is kept in the
   * history only; news without a time can't reopen a settled parcel.
   * Returns whether anything changed.
   */
  async apply(
    id: string,
    news: CourierNews,
    source: ShipmentEventSource,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM shipments WHERE id = ${id} FOR UPDATE`;
      const row = await tx.shipment.findUniqueOrThrow({ where: { id } });
      const status = news.status?.slice(0, 100);
      const state = status ? stateOf(status) : null;
      // A courier's clock may run ahead; that must not block later news.
      const at = news.at && new Date(Math.min(news.at.getTime(), Date.now()));
      const isOld = Boolean(at && row.statusAt && at < row.statusAt);
      const reopens =
        !at && isFinal(row.state) && state !== null && !isFinal(state);
      const takes = Boolean(status) && !isOld && !reopens;
      const differs =
        status !== undefined &&
        status.toLowerCase() !== row.status.toLowerCase() &&
        !reopens &&
        // Each sync would add the same old news again.
        (!isOld || source === ShipmentEventSource.WEBHOOK);
      const data: Prisma.ShipmentUpdateInput = {
        ...(takes && differs && { status, state: state ?? row.state }),
        ...(!isOld && {
          paymentStatus: news.paymentStatus?.slice(0, 50),
          deliveryFee: news.deliveryFee,
          discount: news.discount,
        }),
      };
      const changed = isChange(row, data);
      if (changed || (takes && at)) {
        await tx.shipment.update({
          where: { id },
          data: { ...data, ...(takes && at && { statusAt: at }) },
        });
      }
      if (differs || news.message) {
        await tx.shipmentEvent.create({
          data: {
            shipmentId: id,
            source,
            status: differs ? status : row.status,
            message: news.message?.slice(0, 500),
            at,
          },
        });
      }
      return changed;
    });
  }

  /** The parcels of an order, as its customer may see them. */
  async ofOrder(orderId: string) {
    const rows = await this.prisma.shipment.findMany({
      where: { sale: { orderId, deletedAt: null } },
      include: { events: { orderBy: { at: 'desc' } } },
      orderBy: { bookedAt: 'desc' },
    });
    return rows.map((row) => ({
      courier: COURIER_NAMES[row.provider],
      trackingCode: row.trackingCode ?? row.consignmentId,
      trackingUrl: trackingUrl(row),
      state: row.state,
      history: row.events.map(({ status, message, at }) => ({
        status,
        message,
        at,
      })),
    }));
  }

  /**
   * The parcels of your branches, and those made at the courier that belong
   * to no sale, unless one branch is asked for.
   */
  private visible(
    scope: BranchScope,
    branchId?: string,
  ): Prisma.ShipmentWhereInput {
    const branches = AccountingSupport.where(
      this.accounting.branches(scope, branchId),
    );
    return branchId || !branches.branchId
      ? branches
      : { OR: [branches, { branchId: null }] };
  }
}

/** Whether `data` holds a value the row doesn't have yet. */
function isChange(row: Shipment, data: Prisma.ShipmentUpdateInput): boolean {
  return Object.entries(data).some(([key, value]) => {
    if (value === undefined) return false;
    const old = row[key as keyof Shipment];
    return old instanceof Prisma.Decimal
      ? !old.equals(value as string)
      : old !== value;
  });
}

/** Midnight of a calendar date in the company's time zone. */
function startOfDay(day: Date, timeZone: string): Date {
  const there = new Date(
    `${day.toLocaleString('sv-SE', { timeZone }).replace(' ', 'T')}Z`,
  );
  return new Date(2 * day.getTime() - there.getTime());
}

export const shipmentLabel = (row: Shipment) =>
  `${COURIER_NAMES[row.provider]} ${row.consignmentId}`;

/** The courier's tracking page for a parcel. */
export function trackingUrl(
  row: Pick<Shipment, 'provider' | 'consignmentId' | 'trackingLink'>,
): string | null {
  const id = encodeURIComponent(row.consignmentId);
  if (row.provider === CourierProvider.PATHAO) {
    return `https://merchant.pathao.com/tracking?consignment_id=${id}`;
  }
  return row.provider === CourierProvider.REDX
    ? `https://redx.com.bd/track-parcel/?trackingId=${id}`
    : row.trackingLink;
}

const toDto = (row: Row): Plain<ShipmentDto> => ({
  id: row.id,
  provider: row.provider,
  consignmentId: row.consignmentId,
  trackingCode: row.trackingCode,
  trackingUrl: trackingUrl(row),
  invoiceNumber: row.invoiceNumber,
  sale: row.sale,
  branch: row.branch,
  storeName: row.storeName,
  recipientName: row.recipientName,
  recipientPhone: row.recipientPhone,
  address: row.address,
  area: row.area,
  itemType: row.itemType,
  deliveryType: row.deliveryType,
  quantity: row.quantity,
  weightKg: row.weightKg && row.weightKg.toNumber(),
  amount: moneyText(row.amount)!,
  isExchange: row.isExchange,
  note: row.note,
  status: row.status,
  state: row.state,
  paymentStatus: row.paymentStatus,
  deliveryFee: moneyText(row.deliveryFee),
  discount: moneyText(row.discount),
  bookedAt: row.bookedAt,
  statusAt: row.statusAt,
  createdBy: row.createdBy,
});
