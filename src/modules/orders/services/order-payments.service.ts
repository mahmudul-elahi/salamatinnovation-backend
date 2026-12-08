import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AuditAction,
  OrderPaymentMethod,
  OrderPaymentState,
  OrderStatus,
  Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { randomBytes } from 'node:crypto';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { moneyText } from '../../../common/validation/money.js';
import type { Env } from '../../../config/env.schema.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { decimal } from '../../purchases/services/purchase-support.js';
import { SalesService } from '../../sales/services/sales.service.js';
import { ORDERS_SETTINGS } from '../../settings/definitions/orders.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import type {
  BookOrderPaymentDto,
  OrderDetailDto,
  ReceiveOrderPaymentDto,
} from '../dto/order.dto.js';
import { BkashGateway } from '../gateways/bkash.gateway.js';
import type { PaymentGateway } from '../gateways/gateway.js';
import { SslCommerzGateway } from '../gateways/sslcommerz.gateway.js';
import { OPEN_STATUSES, STATUS_LABELS } from '../order-status.js';
import { orderMoney, type OrderRow, unbooked } from '../order-row.js';
import {
  ORDER_LATE_PAYMENT_EVENT,
  ORDER_PAID_EVENT,
  type OrderLatePaymentEvent,
  type OrderPaidEvent,
} from '../orders.events.js';
import { assertOpen, OrdersService, type Tx } from './orders.service.js';

/** The payment is over for us, whatever a gateway says later. */
const DONE: readonly OrderPaymentState[] = [
  OrderPaymentState.SUCCESSFUL,
  OrderPaymentState.REFUNDED,
];

const CLOSED: readonly OrderStatus[] = [
  OrderStatus.CANCELLED,
  OrderStatus.RETURNED,
];

/**
 * Money for orders. Until an order is approved it is only noted here; the
 * accounts get it as payments of the sale (OrderApproval), or through
 * `book` when it came in later.
 */
@Injectable()
export class OrderPayments {
  private readonly logger = new Logger(OrderPayments.name);
  private readonly gateways: Partial<
    Record<OrderPaymentMethod, PaymentGateway>
  >;
  private readonly apiUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly sales: SalesService,
    private readonly settings: SettingsService,
    private readonly events: EventEmitter2,
    sslcommerz: SslCommerzGateway,
    bkash: BkashGateway,
    config: ConfigService<Env, true>,
  ) {
    this.gateways = { SSLCOMMERZ: sslcommerz, BKASH: bkash };
    this.apiUrl =
      config.get('PUBLIC_API_URL', { infer: true }) ??
      `http://localhost:${config.get('PORT', { infer: true })}`;
  }

  // ----------------------------------------------------------------- online

  /** The ways to pay a customer can choose now. */
  async methods(): Promise<OrderPaymentMethod[]> {
    const methods: OrderPaymentMethod[] = [OrderPaymentMethod.COD];
    for (const gateway of Object.values(this.gateways)) {
      if (await gateway.isConfigured()) methods.push(gateway.name);
    }
    return methods;
  }

  async assertOffered(method: OrderPaymentMethod): Promise<void> {
    if (!(await this.methods()).includes(method)) {
      throw new ServiceUnavailableException(
        'This way to pay is not available now. Please choose another.',
      );
    }
  }

  /**
   * Opens a payment for what is due, or first for the deposit the customer
   * chose to pay. Returns the gateway's page.
   */
  async start(row: OrderRow, method: OrderPaymentMethod): Promise<string> {
    const gateway = this.gateways[method];
    if (!gateway) {
      throw new BadRequestException('Choose a way to pay online.');
    }
    // Also once it is a sale: staff then book the money on it.
    if (CLOSED.includes(row.status)) {
      throw new ConflictException(
        `${row.number} is ${STATUS_LABELS[row.status].toLowerCase()} and can no longer be paid.`,
      );
    }
    await this.assertOffered(method);
    const { paid, due } = orderMoney(row);
    const deposit = decimal(row.bookingTotal).minus(paid);
    const amount = deposit.gt(0) ? Decimal.min(deposit, due) : due;
    if (amount.lte(0)) throw new ConflictException('This order is paid.');
    const payment = await this.prisma.orderPayment.create({
      data: {
        orderId: row.id,
        gateway: method,
        status: OrderPaymentState.INITIATED,
        amount: amount.toFixed(4),
        // SSLCommerz takes at most 30 characters.
        tranId: `${row.number}-${randomBytes(4).toString('hex')}`,
      },
    });
    try {
      const { url, gatewayRef } = await gateway.start({
        tranId: payment.tranId,
        orderNumber: row.number,
        amount,
        customer: {
          name: row.recipientName,
          phone: row.recipientPhone,
          email: row.email,
          address: await this.orders.address(row),
        },
        apiUrl: this.apiUrl,
      });
      if (gatewayRef) {
        await this.prisma.orderPayment.update({
          where: { id: payment.id },
          data: { gatewayRef },
        });
      }
      return url;
    } catch (err) {
      await this.prisma.orderPayment.update({
        where: { id: payment.id },
        data: { status: OrderPaymentState.FAILED },
      });
      throw err;
    }
  }

  /**
   * Asks the gateway about a payment and saves the answer; safe to repeat.
   * Money it took counts whatever happened to the order meanwhile.
   */
  async settle(
    paymentId: string,
    complete = false,
  ): Promise<OrderPaymentState> {
    const payment = await this.prisma.orderPayment.findUniqueOrThrow({
      where: { id: paymentId },
    });
    const gateway = this.gateways[payment.gateway];
    if (!gateway || DONE.includes(payment.status)) return payment.status;
    const answer = await gateway.check(payment, complete);

    const { state, events } = await this.prisma.$transaction(async (tx) => {
      const events: (() => void)[] = [];
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${payment.orderId} FOR UPDATE`;
      const now = await tx.orderPayment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      if (DONE.includes(now.status)) return { state: now.status, events };
      const state = {
        PAID: OrderPaymentState.SUCCESSFUL,
        PENDING: now.status,
        FAILED: OrderPaymentState.FAILED,
        CANCELLED: OrderPaymentState.CANCELLED,
      }[answer.state];
      const amount = new Decimal(
        (answer.state === 'PAID' && answer.amount) || now.amount.toString(),
      );
      await tx.orderPayment.update({
        where: { id: paymentId },
        data: {
          status: state,
          amount: amount.toFixed(4),
          transactionId: answer.transactionId,
          raw: answer.raw as Prisma.InputJsonObject,
        },
      });
      if (answer.state !== 'PAID') return { state, events };
      if (!amount.eq(now.amount.toString())) {
        this.logger.warn(
          `[ORDERS] ${now.tranId}: asked for ${moneyText(now.amount)}, the gateway took ${amount.toFixed(2)}`,
        );
      }
      // A deleted order someone paid for comes back.
      await tx.order.update({
        where: { id: payment.orderId },
        data: {
          paidAmount: { increment: amount.toFixed(4) },
          deletedAt: null,
        },
      });
      const row = await this.orders.load(payment.orderId, tx);
      await this.orders.record(
        tx,
        AuditAction.UPDATED,
        { ...row, paidAmount: row.paidAmount.minus(amount.toFixed(4)) },
        row,
      );
      events.push(() =>
        this.events.emit(ORDER_PAID_EVENT, {
          orderId: row.id,
        } satisfies OrderPaidEvent),
      );
      if (!OPEN_STATUSES.includes(row.status)) {
        events.push(() =>
          this.events.emit(ORDER_LATE_PAYMENT_EVENT, {
            orderId: row.id,
            number: row.number,
            amount: amount.toFixed(2),
          } satisfies OrderLatePaymentEvent),
        );
      }
      return { state, events };
    });
    for (const emit of events) emit();
    return state;
  }

  /** Asks the gateways about every payment of the order not settled yet. */
  async recheck(orderId: string): Promise<OrderDetailDto> {
    const row = await this.orders.load(orderId);
    for (const payment of row.payments) {
      if (payment.gateway === OrderPaymentMethod.COD) continue;
      // Never reached the gateway.
      if (
        payment.gateway === OrderPaymentMethod.BKASH &&
        payment.gatewayRef === null
      ) {
        continue;
      }
      await this.settle(payment.id);
    }
    return this.orders.findById(orderId);
  }

  // ------------------------------------------------------------------ staff

  async receive(
    user: AuthenticatedUser,
    id: string,
    dto: ReceiveOrderPaymentDto,
  ): Promise<OrderDetailDto> {
    const amount = new Decimal(dto.amount);
    if (amount.lte(0)) {
      throw new BadRequestException('amount must be more than 0.');
    }
    await this.assertMethod(dto.paymentMethodId);
    return this.orders.change(id, async (tx, row) => {
      assertOpen(row);
      const { due } = orderMoney(row);
      if (amount.gt(due)) {
        throw new BadRequestException(
          `${row.number} owes ${due.toFixed(2)}; you cannot receive more.`,
        );
      }
      await this.note(tx, row, amount, {
        tranId: `${row.number}-${randomBytes(4).toString('hex')}`,
        paymentMethodId: dto.paymentMethodId,
        note: dto.note,
        createdById: user.id,
      });
    });
  }

  /** Notes money staff received. */
  async note(
    tx: Tx,
    row: OrderRow,
    amount: Decimal,
    data: {
      tranId: string;
      paymentMethodId: string | null;
      note?: string | null;
      createdById: string;
    },
  ): Promise<void> {
    await tx.orderPayment.create({
      data: {
        ...data,
        orderId: row.id,
        gateway: OrderPaymentMethod.COD,
        status: OrderPaymentState.SUCCESSFUL,
        amount: amount.toFixed(4),
      },
    });
    await tx.order.update({
      where: { id: row.id },
      data: { paidAmount: { increment: amount.toFixed(4) } },
    });
  }

  /** Given back (by hand, or in the gateway's own panel): notes it here. */
  async refund(id: string, paymentId: string): Promise<OrderDetailDto> {
    return this.orders.change(id, async (tx, row) => {
      const payment = waiting(row, paymentId);
      await tx.orderPayment.update({
        where: { id: paymentId },
        data: { status: OrderPaymentState.REFUNDED },
      });
      await tx.order.update({
        where: { id },
        data: { paidAmount: { decrement: payment.amount } },
      });
    });
  }

  /** Books money that came in after the order was approved on its sale. */
  async book(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    paymentId: string,
    dto: BookOrderPaymentDto,
  ): Promise<OrderDetailDto> {
    const row = await this.orders.load(id);
    const payment = waiting(row, paymentId);
    const sale = row.sales.find((s) =>
      dto.saleId
        ? s.id === dto.saleId
        : s.grandTotal.minus(s.paidAmount).gte(payment.amount),
    );
    if (!sale) {
      throw new ConflictException(
        row.sales.length === 0
          ? 'The order is not a sale yet; approving it books the money.'
          : `No sale of this order owes ${moneyText(payment.amount)}; refund it.`,
      );
    }
    const paymentMethodId = await this.methodOf(payment, dto.paymentMethodId);
    // Claimed first, so two clicks book it once.
    const claim = await this.prisma.orderPayment.updateMany({
      where: {
        id: paymentId,
        bookedAt: null,
        status: OrderPaymentState.SUCCESSFUL,
      },
      data: { bookedAt: new Date() },
    });
    if (claim.count === 0) {
      throw new ConflictException('This payment was just booked or refunded.');
    }
    try {
      await this.sales.pay(user, scope, sale.id, {
        amount: moneyText(payment.amount)!,
        paymentMethodId,
        note: payment.transactionId ?? payment.tranId,
      });
    } catch (err) {
      await this.prisma.orderPayment.update({
        where: { id: paymentId },
        data: { bookedAt: null },
      });
      throw err;
    }
    return this.orders.findById(id);
  }

  /** Where a payment is booked: its own method, its gateway's, or the given. */
  async methodOf(
    payment: OrderRow['payments'][number],
    given?: string,
  ): Promise<string> {
    const settings = await this.settings.get(ORDERS_SETTINGS);
    const method =
      payment.paymentMethodId ??
      {
        COD: null,
        SSLCOMMERZ: settings.sslcommerzPaymentMethodId,
        BKASH: settings.bkashPaymentMethodId,
      }[payment.gateway] ??
      given;
    if (!method) {
      throw new BadRequestException(
        `Choose a paymentMethodId: ${moneyText(payment.amount)} (${payment.tranId}) has nowhere to be booked.`,
      );
    }
    return method;
  }

  async assertMethod(id: string): Promise<void> {
    const method = await this.prisma.paymentMethod.findFirst({
      where: { id, isActive: true },
      select: { id: true },
    });
    if (!method) {
      throw new BadRequestException(
        'paymentMethodId is not an active payment method.',
      );
    }
  }
}

/** A payment whose money is neither booked nor refunded. */
function waiting(row: OrderRow, paymentId: string) {
  const payment = row.payments.find((p) => p.id === paymentId);
  if (!payment) throw new NotFoundException('Payment not found.');
  if (!unbooked(row).includes(payment)) {
    throw new ConflictException(
      payment.bookedAt
        ? 'This payment is booked on a sale; void it there.'
        : 'No money was received with this payment, or it was refunded.',
    );
  }
  return payment;
}
