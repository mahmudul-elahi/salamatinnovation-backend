import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  OrderPaymentMethod,
  OrderPaymentState,
  OrderSource,
  OrderStatus,
  SaleItemKind,
  SalesChannel,
  SerialStatus,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { PaginationDto } from '../../common/pagination/pagination.dto.js';
import { toCalendarDate } from '../../common/time/calendar-date.js';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import { sum } from '../accounting/ledger/allocation.js';
import { GeoService } from '../geo/geo.service.js';
import type { CartLineDto } from '../orders/dto/order.dto.js';
import { orderTotals } from '../orders/order-math.js';
import { orderInclude, type OrderRow } from '../orders/order-row.js';
import { STATUS_LABELS } from '../orders/order-status.js';
import { Carts, lineDto } from '../orders/services/carts.service.js';
import { OrderAccess } from '../orders/services/order-access.service.js';
import {
  ONLINE_MAX_QUANTITY,
  OrderCatalog,
  type PricedLine,
} from '../orders/services/order-catalog.service.js';
import { OrderContacts } from '../orders/services/order-contacts.service.js';
import { OrderPayments } from '../orders/services/order-payments.service.js';
import { OrdersService, type Tx } from '../orders/services/orders.service.js';
import {
  type AppliedCoupon,
  CouponsService,
} from '../promotions/services/coupons.service.js';
import { Shipments } from '../couriers/shipments.service.js';
import { ORDERS_SETTINGS } from '../settings/definitions/orders.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { decimal } from '../purchases/services/purchase-support.js';
import type { Customer } from './customer.js';
import { CustomerAccounts } from './customer-accounts.service.js';
import type {
  CartItemInputDto,
  CartQuoteDto,
  CheckoutDto,
  CustomerDashboardDto,
  CustomerOrderDto,
  GuestOrderDto,
  OrderTrackingDto,
  PlacedOrderDto,
  QuoteDto,
  QuoteResultDto,
  UpdateCartItemDto,
} from './storefront.dto.js';

const MAX_CART = 50;
const DONE: OrderStatus[] = [
  OrderStatus.COMPLETE,
  OrderStatus.CANCELLED,
  OrderStatus.RETURNED,
];

/** Cart, wishlist, checkout and the customer's own orders. */
@Injectable()
export class Shop {
  private readonly logger = new Logger(Shop.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoService,
    private readonly accounts: CustomerAccounts,
    private readonly carts: Carts,
    private readonly catalog: OrderCatalog,
    private readonly contacts: OrderContacts,
    private readonly orders: OrdersService,
    private readonly payments: OrderPayments,
    private readonly access: OrderAccess,
    private readonly coupons: CouponsService,
    private readonly images: PublicImagesService,
    private readonly shipments: Shipments,
    private readonly settings: SettingsService,
  ) {}

  // --------------------------------------------------------- cart, wishlist

  /** More of a variant already in the cart adds up, to the limit. */
  async addToCart(
    accountId: string,
    dto: CartItemInputDto,
  ): Promise<CartLineDto[]> {
    const { variantId, preOwnedId = null } = dto;
    const lineKey = keyOf(dto);
    const where = { accountId_lineKey: { accountId, lineKey } };
    const old = await this.prisma.cartItem.findUnique({ where });
    const line = {
      carePlanId: dto.carePlanId ?? old?.carePlanId ?? null,
      giftVariantId: dto.giftVariantId ?? old?.giftVariantId ?? null,
      // There is one of a used device, however often it is added.
      quantity: Math.min(
        dto.quantity + (old?.quantity ?? 0),
        preOwnedId && old ? 1 : ONLINE_MAX_QUANTITY,
      ),
    };
    await this.catalog.accept([{ variantId, preOwnedId, ...line }], {
      online: true,
    });
    if (!old) {
      const count = await this.prisma.cartItem.count({ where: { accountId } });
      if (count >= MAX_CART) {
        throw new BadRequestException(
          `A cart holds ${MAX_CART} products; remove one first.`,
        );
      }
    }
    await this.prisma.cartItem.upsert({
      where,
      create: { accountId, variantId, preOwnedId, lineKey, ...line },
      update: { ...line, isSelected: true },
    });
    return this.carts.cart([accountId]);
  }

  async updateCartItem(
    accountId: string,
    id: string,
    dto: UpdateCartItemDto,
  ): Promise<CartLineDto[]> {
    const item = await this.prisma.cartItem.findFirst({
      where: { id, accountId },
    });
    if (!item) throw new NotFoundException('Cart item not found.');
    const { isSelected, ...goods } = dto;
    // Ticking works whatever is wrong with the line.
    if (Object.values(goods).some((value) => value !== undefined)) {
      await this.catalog.accept(
        [
          {
            variantId: item.variantId,
            preOwnedId: item.preOwnedId,
            quantity: goods.quantity ?? item.quantity,
            carePlanId:
              goods.carePlanId === undefined
                ? item.carePlanId
                : goods.carePlanId,
            giftVariantId:
              goods.giftVariantId === undefined
                ? item.giftVariantId
                : goods.giftVariantId,
          },
        ],
        { online: true },
      );
    }
    await this.prisma.cartItem.update({
      where: { id },
      data: { ...goods, isSelected },
    });
    return this.carts.cart([accountId]);
  }

  async selectCart(
    accountId: string,
    isSelected: boolean,
  ): Promise<CartLineDto[]> {
    await this.prisma.cartItem.updateMany({
      where: { accountId },
      data: { isSelected },
    });
    return this.carts.cart([accountId]);
  }

  async removeFromCart(accountId: string, id: string): Promise<CartLineDto[]> {
    await this.prisma.cartItem.deleteMany({ where: { id, accountId } });
    return this.carts.cart([accountId]);
  }

  async addToWishlist(accountId: string, variantId: string): Promise<void> {
    const variant = await this.prisma.productVariant.findFirst({
      where: {
        id: variantId,
        product: { deletedAt: null, isOnline: true, posOnly: false },
      },
      select: { id: true },
    });
    if (!variant) throw new NotFoundException('Product not found.');
    const count = await this.prisma.wishlistItem.count({
      where: { accountId },
    });
    if (count >= 200) {
      throw new BadRequestException('Your wishlist is full; remove some.');
    }
    await this.prisma.wishlistItem.createMany({
      data: [{ accountId, variantId }],
      skipDuplicates: true,
    });
  }

  async removeFromWishlist(
    accountId: string,
    variantId: string,
  ): Promise<void> {
    await this.prisma.wishlistItem.deleteMany({
      where: { accountId, variantId },
    });
  }

  // --------------------------------------------------------------- checkout

  /** What these products would cost, delivered there. */
  async quote(dto: QuoteDto): Promise<QuoteResultDto> {
    assertDistinct(dto.items);
    return this.quoteLines(
      await this.catalog.price(dto.items, { online: true }),
      dto,
    );
  }

  /** The same for the ticked items of the cart. */
  async quoteCart(
    accountId: string,
    dto: CartQuoteDto,
  ): Promise<QuoteResultDto> {
    const cart = await this.carts.lines([accountId], true);
    return this.quoteLines(
      cart.map((c) => c.line),
      dto,
      accountId,
    );
  }

  private async quoteLines(
    lines: PricedLine[],
    dto: CartQuoteDto,
    accountId: string | null = null,
  ): Promise<QuoteResultDto> {
    const place = await this.geo.check({
      districtId: dto.districtId,
      areaId: dto.areaId,
    });
    const shippingCharge = await this.catalog.shipping(place);
    let coupon: AppliedCoupon | null = null;
    let couponProblem: string | null = null;
    try {
      coupon = await this.coupon(dto.couponCode, lines, accountId);
    } catch (err) {
      if (!(err instanceof BadRequestException)) throw err;
      couponProblem = err.message;
    }
    const totals = orderTotals(lines, {
      couponDiscount: coupon?.discount ?? new Decimal(0),
      shippingCharge,
    });
    return {
      items: lines.map((line, i) => ({
        ...lineDto(line),
        couponDiscount: (coupon?.shares[i] ?? new Decimal(0)).toFixed(2),
      })),
      goodsTotal: totals.goodsTotal.toFixed(2),
      careTotal: totals.careTotal.toFixed(2),
      couponDiscount: totals.couponDiscount.toFixed(2),
      couponProblem,
      shippingCharge: shippingCharge.toFixed(2),
      grandTotal: totals.grandTotal.toFixed(2),
      bookingTotal: Decimal.min(
        sum(lines.map((l) => l.booking)),
        totals.grandTotal,
      ).toFixed(2),
    };
  }

  /** Guests can't use coupons for members; a tier belongs to an account. */
  private async coupon(
    code: string | null | undefined,
    lines: PricedLine[],
    accountId: string | null,
  ): Promise<AppliedCoupon | null> {
    if (!code) return null;
    return this.coupons.apply(
      code,
      lines.map((line) => ({
        variantId: line.variant.id,
        preOwnedId: line.preOwnedId,
        amount: line.lineTotal,
      })),
      { channel: SalesChannel.ONLINE, customer: { accountId } },
    );
  }

  /** Orders the ticked items of the cart. */
  async checkout(
    customer: Customer,
    dto: CheckoutDto,
  ): Promise<PlacedOrderDto> {
    const cart = await this.carts.lines([customer.id], true);
    if (cart.length === 0) {
      throw new BadRequestException('Choose something in your cart first.');
    }
    const lines = cart.map((c) => c.line);
    const problems = lines.flatMap((l) => l.problem ?? []);
    if (problems.length > 0) throw new BadRequestException(problems);
    return this.place(dto, lines, {
      coupon: await this.coupon(dto.couponCode, lines, customer.id),
      customerId: () => this.accounts.contact(customer),
      accountId: customer.id,
      email: customer.email,
      first: async (tx) => {
        const taken = await tx.cartItem.deleteMany({
          where: { id: { in: cart.map((c) => c.item.id) } },
        });
        if (taken.count !== cart.length) {
          throw new ConflictException(
            'Your cart changed, or this order was just placed. Please look again.',
          );
        }
      },
    });
  }

  /**
   * An order without signing in. It shows in the account that confirmed the
   * email, now or later.
   */
  async guestOrder(dto: GuestOrderDto): Promise<PlacedOrderDto> {
    assertDistinct(dto.items);
    const { guestPhoneCodeRequired } = await this.settings.get(ORDERS_SETTINGS);
    if (
      guestPhoneCodeRequired &&
      !(await this.accounts.isGuestPhoneConfirmed(dto.recipientPhone))
    ) {
      throw new BadRequestException('Confirm your phone number first.');
    }
    const lines = await this.catalog.accept(dto.items, { online: true });
    const email = dto.email ?? null;
    const account =
      email &&
      (await this.prisma.customerAccount.findFirst({
        where: { email, emailVerifiedAt: { not: null } },
        select: { id: true },
      }));
    return this.place(dto, lines, {
      coupon: await this.coupon(dto.couponCode, lines, null),
      customerId: () =>
        this.contacts.forPhone({
          phone: dto.recipientPhone,
          name: dto.recipientName,
          email,
        }),
      accountId: account ? account.id : null,
      email,
    });
  }

  private async place(
    dto: CheckoutDto,
    lines: PricedLine[],
    who: {
      coupon: AppliedCoupon | null;
      customerId: () => Promise<string>;
      accountId: string | null;
      email: string | null;
      first?: (tx: Tx) => Promise<void>;
    },
  ): Promise<PlacedOrderDto> {
    const place = await this.geo.check({
      districtId: dto.districtId,
      areaId: dto.areaId,
    });
    if (!place.districtId) {
      throw new BadRequestException('Choose your district.');
    }
    await this.payments.assertOffered(dto.paymentMethod);
    const online = dto.paymentMethod !== OrderPaymentMethod.COD;
    const bookingTotal = dto.bookingOnly
      ? sum(lines.map((l) => l.booking))
      : new Decimal(0);
    if (dto.bookingOnly && (!online || bookingTotal.isZero())) {
      throw new BadRequestException(
        online
          ? 'These products have no booking amount.'
          : 'A booking amount is paid online.',
      );
    }
    const shippingCharge = await this.catalog.shipping(place);
    const { grandTotal } = orderTotals(lines, {
      couponDiscount: who.coupon?.discount ?? new Decimal(0),
      shippingCharge,
    });
    const customerId = await who.customerId();
    const row = await this.prisma.$transaction(async (tx) => {
      await who.first?.(tx);
      return this.orders.place(tx, {
        source: OrderSource.STOREFRONT,
        status: OrderStatus.PENDING,
        customerId,
        accountId: who.accountId,
        email: who.email,
        paymentMethod: dto.paymentMethod,
        bookingTotal: Decimal.min(bookingTotal, grandTotal),
        coupon: who.coupon,
        shippingCharge,
        recipientName: dto.recipientName,
        recipientPhone: dto.recipientPhone,
        street: dto.street,
        ...place,
        customerNote: dto.customerNote,
        lines,
        createdById: null,
      });
    });
    this.orders.announce(row);

    // The order stands; paying can be tried again.
    let paymentUrl: string | null = null;
    let paymentError: string | null = null;
    if (online) {
      try {
        paymentUrl = await this.payments.start(row, dto.paymentMethod);
      } catch (err) {
        this.logger.error(
          `[STOREFRONT] Payment of ${row.number} did not open: ${(err as Error).message}`,
        );
        paymentError =
          err instanceof HttpException
            ? err.message
            : 'The payment page did not open. Please try again.';
      }
    }
    return {
      order: await this.toDto(row),
      token: this.access.token(row.id),
      paymentUrl,
      paymentError,
    };
  }

  // ----------------------------------------------------------------- orders

  async list(
    accountId: string,
    query: PaginationDto,
  ): Promise<PaginatedResult<CustomerOrderDto>> {
    const where = { accountId, deletedAt: null };
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: orderInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.order.count({ where }),
    ]);
    return createPaginatedResult(
      await Promise.all(rows.map((row) => this.toDto(row))),
      total,
      query.page,
      query.limit,
    );
  }

  async own(accountId: string, id: string): Promise<OrderRow> {
    const row = await this.prisma.order.findFirst({
      where: { id, accountId, deletedAt: null },
      include: orderInclude,
    });
    if (!row) throw new NotFoundException('Order not found.');
    return row;
  }

  /** With the token of the order response or the email. */
  async withToken(number: string, token: string): Promise<OrderRow> {
    const row = await this.prisma.order.findFirst({
      where: { number, deletedAt: null },
      include: orderInclude,
    });
    if (!row || !this.access.isValid(row.id, token)) {
      throw new NotFoundException('Order not found.');
    }
    return row;
  }

  /** Numbers are easy to guess, so the status is all it tells. */
  async track(number: string): Promise<OrderTrackingDto> {
    const row = await this.prisma.order.findFirst({
      where: { number: number.trim().toUpperCase(), deletedAt: null },
      select: {
        number: true,
        status: true,
        history: { select: { at: true }, orderBy: { at: 'desc' }, take: 1 },
        createdAt: true,
      },
    });
    if (!row) throw new NotFoundException('Order not found.');
    return {
      number: row.number,
      status: row.status,
      statusLabel: STATUS_LABELS[row.status],
      updatedAt: row.history[0]?.at ?? row.createdAt,
    };
  }

  async dashboard(customer: Customer): Promise<CustomerDashboardDto> {
    const accountId = customer.id;
    const mine = { accountId, deletedAt: null };
    const [orders, activeOrders, cartItems, wishlistItems, recent, addresses] =
      await Promise.all([
        this.prisma.order.count({ where: mine }),
        this.prisma.order.count({
          where: { ...mine, status: { notIn: DONE } },
        }),
        this.prisma.cartItem.count({ where: { accountId } }),
        this.prisma.wishlistItem.count({ where: { accountId } }),
        this.prisma.order.findMany({
          where: mine,
          include: orderInclude,
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),
        this.accounts.addresses(accountId),
      ]);
    const bought = await this.prisma.order.findMany({
      where: { ...mine, status: OrderStatus.COMPLETE },
      select: { grandTotal: true, createdAt: true },
    });
    const devices = await this.prisma.saleItem.findMany({
      where: {
        serialUnitId: { not: null },
        kind: { not: SaleItemKind.TRADE_IN },
        serialUnit: { status: SerialStatus.SOLD },
        sale: { deletedAt: null, order: mine },
        returnedQty: 0,
      },
      select: {
        serial: true,
        warrantyUntil: true,
        sale: { select: { date: true } },
        variant: {
          select: {
            name: true,
            product: {
              select: { name: true, slug: true, thumbnailFileId: true },
            },
          },
        },
      },
      orderBy: [{ sale: { date: 'desc' } }, { id: 'asc' }],
      take: 20,
    });
    const now = new Date();
    const months = [5, 4, 3, 2, 1, 0].map((back) =>
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))
        .toISOString()
        .slice(0, 7),
    );
    const total = (rows: typeof bought) =>
      sum(rows.map((o) => decimal(o.grandTotal))).toFixed(2);
    return {
      profile: this.accounts.profile(customer),
      orders,
      activeOrders,
      cartItems,
      wishlistItems,
      spent: total(bought),
      monthlySpending: months.map((month) => ({
        month,
        total: total(
          bought.filter((o) => o.createdAt.toISOString().startsWith(month)),
        ),
      })),
      defaultAddress: addresses.find((a) => a.isDefault) ?? null,
      recentOrders: await Promise.all(recent.map((row) => this.toDto(row))),
      devices: devices.map(({ serial, sale, variant, warrantyUntil }) => ({
        serial: serial!,
        name: [variant.product.name, variant.name].filter(Boolean).join(' '),
        slug: variant.product.slug,
        imageUrl: this.images.url(variant.product.thumbnailFileId),
        boughtOn: toCalendarDate(sale.date),
        warrantyUntil: warrantyUntil && toCalendarDate(warrantyUntil),
      })),
    };
  }

  /** What the customer may see: no staff, notes, branches or sales. */
  async toDto(row: OrderRow): Promise<CustomerOrderDto> {
    const order = await this.orders.toDto(row);
    return {
      id: order.id,
      number: order.number,
      status: order.status,
      statusLabel: STATUS_LABELS[order.status],
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      items: order.items,
      goodsTotal: order.goodsTotal,
      careTotal: order.careTotal,
      couponCode: order.couponCode,
      couponDiscount: order.couponDiscount,
      shippingCharge: order.shippingCharge,
      grandTotal: order.grandTotal,
      bookingTotal: order.bookingTotal,
      paidAmount: order.paidAmount,
      dueAmount: order.dueAmount,
      recipientName: order.recipientName,
      recipientPhone: order.recipientPhone,
      address: order.address,
      customerNote: row.customerNote,
      trackUrl: row.confirmation?.trackUrl ?? null,
      payments: row.payments
        .filter((p) => p.status === OrderPaymentState.SUCCESSFUL)
        .map((p) => ({
          gateway: p.gateway,
          amount: moneyText(p.amount)!,
          transactionId: p.transactionId,
          at: p.createdAt,
        })),
      history: row.history.map((h) => ({
        status: h.to,
        label: STATUS_LABELS[h.to],
        at: h.at,
      })),
      parcels: await this.shipments.ofOrder(row.id),
      placedAt: row.createdAt,
    };
  }
}

/** A used device is a line of its own next to new units of its variant. */
const keyOf = (item: { variantId: string; preOwnedId?: string | null }) =>
  item.preOwnedId ?? item.variantId;

function assertDistinct(items: CartItemInputDto[]): void {
  if (new Set(items.map(keyOf)).size !== items.length) {
    throw new BadRequestException('Give each product once, with its quantity.');
  }
}
