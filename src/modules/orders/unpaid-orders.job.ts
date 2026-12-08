import { Injectable, Logger } from '@nestjs/common';
import { OnOneInstance } from '@nestjs/locks';
import { Cron, CronExpression } from '@nestjs/schedule';
import { OrderPaymentMethod, OrderSource, OrderStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { ORDERS_SETTINGS } from '../settings/definitions/orders.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { OrderPayments } from './services/order-payments.service.js';
import { OrdersService } from './services/orders.service.js';

/**
 * Cancels online-payment orders nobody paid for (setting
 * orders.cancelUnpaidAfterMinutes, off by default), after asking the
 * gateways once more.
 */
@Injectable()
export class UnpaidOrdersJob {
  private readonly logger = new Logger(UnpaidOrdersJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly orders: OrdersService,
    private readonly payments: OrderPayments,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES, { name: 'orders-unpaid' })
  @OnOneInstance({ key: 'orders:unpaid' })
  async run(): Promise<void> {
    const { cancelUnpaidAfterMinutes: minutes } =
      await this.settings.get(ORDERS_SETTINGS);
    if (minutes === 0) return;
    const before = new Date(Date.now() - minutes * 60_000);
    const unpaid = await this.prisma.order.findMany({
      where: {
        source: OrderSource.STOREFRONT,
        status: OrderStatus.PENDING,
        paymentMethod: { not: OrderPaymentMethod.COD },
        paidAmount: 0,
        deletedAt: null,
        createdAt: { lt: before },
        // Someone may be on the payment page right now.
        payments: { none: { createdAt: { gte: before } } },
      },
      select: { id: true, number: true },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    for (const { id, number } of unpaid) {
      try {
        await this.payments.recheck(id);
        await this.orders.move(id, 'cancel', {
          byId: null,
          note: 'Not paid in time',
          check: (row) =>
            row.status === OrderStatus.PENDING && row.paidAmount.isZero(),
        });
      } catch (err) {
        this.logger.warn(
          `[ORDERS] ${number} not cancelled: ${(err as Error).message}`,
        );
      }
    }
  }
}
