import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { OrderPaymentMethod, type Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../../database/prisma.service.js';
import { text } from '../gateways/gateway.js';
import { WEBHOOK_QUEUE, type WebhookJob } from '../orders.events.js';
import { OrderPayments } from './order-payments.service.js';

/**
 * Messages from payment gateways: saved first, then handled by a queue, so
 * a repeated message counts once and a failed one can run again. They only
 * say that something happened; the gateway is asked what.
 */
@Injectable()
export class OrderWebhooks {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: OrderPayments,
    @InjectQueue(WEBHOOK_QUEUE) private readonly queue: Queue<WebhookJob>,
  ) {}

  /** Laravel POST /api/ipn. Anyone can call it: unknown payments are ignored. */
  async sslcommerz(payload: Record<string, unknown>): Promise<void> {
    const tranId = text(payload.tran_id);
    const payment =
      tranId &&
      (await this.prisma.orderPayment.findFirst({
        where: {
          tranId: tranId.slice(0, 60),
          gateway: OrderPaymentMethod.SSLCOMMERZ,
        },
        select: { id: true },
      }));
    if (!payment) return;
    const key = {
      provider: 'sslcommerz',
      externalId: [tranId, text(payload.status), text(payload.val_id)]
        .filter(Boolean)
        .join(':')
        .slice(0, 191),
    };
    await this.prisma.webhookEvent.createMany({
      data: [{ ...key, payload: payload as Prisma.InputJsonObject }],
      skipDuplicates: true,
    });
    const event = await this.prisma.webhookEvent.findUniqueOrThrow({
      where: { provider_externalId: key },
    });
    if (event.processedAt) return;
    await this.queue.add(
      'webhook',
      { eventId: event.id },
      {
        jobId: event.id,
        attempts: 8,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }

  async handle(eventId: string): Promise<void> {
    const event = await this.prisma.webhookEvent.findUnique({
      where: { id: eventId },
    });
    if (!event || event.processedAt) return;
    try {
      const { tran_id } = event.payload as { tran_id: string };
      const { id } = await this.prisma.orderPayment.findUniqueOrThrow({
        where: { tranId: tran_id },
        select: { id: true },
      });
      await this.payments.settle(id);
      await this.prisma.webhookEvent.update({
        where: { id: eventId },
        data: { processedAt: new Date(), error: null },
      });
    } catch (err) {
      await this.prisma.webhookEvent.update({
        where: { id: eventId },
        data: { error: (err as Error).message },
      });
      throw err;
    }
  }
}
