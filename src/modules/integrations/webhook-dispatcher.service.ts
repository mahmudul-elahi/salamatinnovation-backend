import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { OnOneInstance } from '@nestjs/locks';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  type Prisma,
  WebhookDeliveryStatus,
  WebhookEndpointStatus,
} from '@prisma/client';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../database/prisma.service.js';
import { SecretBox } from '../../infrastructure/crypto/secret-box.js';
import { AuditService } from '../audit/audit.service.js';
import {
  InventoryEvent,
  type StockChangedEvent,
} from '../inventory/inventory.events.js';
import {
  ORDER_PAID_EVENT,
  ORDER_STATUS_EVENT,
  type OrderPaidEvent,
  type OrderStatusEvent,
} from '../orders/orders.events.js';
import { WEBHOOKS_CHANGED_EVENT } from './webhook-events.js';
import { WebhookSender, type WebhookResponse } from './webhook-sender.js';
import { signWebhook } from './webhook-signature.js';
import {
  DELIVERY_JOB_OPTIONS,
  DELIVERY_RETENTION_DAYS,
  MAX_CONSECUTIVE_FAILURES,
  WEBHOOKS_QUEUE,
  type WebhookJob,
} from './webhooks.queue.js';

/** Outbox rows turned into deliveries per run. */
const DISPATCH_BATCH = 200;
/** A pending delivery this old without a job is queued again. */
const STUCK_AFTER_MS = 5 * 60_000;

interface OutboxRow {
  id: string;
  event: string;
  data: Prisma.JsonValue;
  occurredAt: Date;
}

/** The JSON body of every delivery. */
export interface WebhookEnvelope {
  /** The event's id: the same on every endpoint and every redelivery. */
  id: string;
  event: string;
  occurredAt: string;
  data: Prisma.JsonValue;
}

export interface AttemptResult {
  ok: boolean;
  response: WebhookResponse | null;
  error: string | null;
}

/**
 * Sends the events in the outbox: a delivery per subscribed endpoint, each
 * a queued job with retries. Events from audited changes are written in
 * the change's transaction (AuditService); the ones below come after their
 * commit.
 */
@Injectable()
export class WebhookDispatcher {
  private readonly logger = new Logger(WebhookDispatcher.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly box: SecretBox,
    private readonly sender: WebhookSender,
    private readonly events: EventEmitter2,
    @InjectQueue(WEBHOOKS_QUEUE) private readonly queue: Queue<WebhookJob>,
  ) {}

  // ------------------------------------------------- events after a commit

  @OnEvent(ORDER_STATUS_EVENT)
  async onOrderStatus(event: OrderStatusEvent): Promise<void> {
    await this.audit.addWebhookEvent('order.status_changed', {
      id: event.orderId,
      from: event.from,
      to: event.to,
    });
  }

  @OnEvent(ORDER_PAID_EVENT)
  async onOrderPaid(event: OrderPaidEvent): Promise<void> {
    await this.audit.addWebhookEvent('order.paid', { id: event.orderId });
  }

  @OnEvent(InventoryEvent.StockChanged)
  async onStockChanged(event: StockChangedEvent): Promise<void> {
    await this.audit.addWebhookEvent('stock.changed', {
      branchId: event.branchId,
      variantIds: event.variantIds,
    });
  }

  // ------------------------------------------------------------ dispatch

  @Cron(CronExpression.EVERY_5_SECONDS, { name: 'webhooks-dispatch' })
  @OnOneInstance({ key: 'webhooks:dispatch' })
  async dispatch(): Promise<number> {
    const endpoints = await this.prisma.webhookEndpoint.findMany({
      where: { status: WebhookEndpointStatus.ACTIVE },
      select: { id: true, events: true },
    });

    const deliveries = await this.prisma.$transaction(async (tx) => {
      // Rows another run holds are skipped, so two runs never send twice.
      const rows = await tx.$queryRaw<OutboxRow[]>`
        SELECT id, event, data, "occurredAt" FROM webhook_outbox
        WHERE "dispatchedAt" IS NULL
        ORDER BY "occurredAt"
        LIMIT ${DISPATCH_BATCH}
        FOR UPDATE SKIP LOCKED`;
      if (rows.length === 0) return [];
      const data: Prisma.WebhookDeliveryCreateManyInput[] = [];
      for (const row of rows) {
        const payload: WebhookEnvelope = {
          id: row.id,
          event: row.event,
          occurredAt: row.occurredAt.toISOString(),
          data: row.data,
        };
        for (const endpoint of endpoints) {
          if (
            endpoint.events.includes('*') ||
            endpoint.events.includes(row.event)
          ) {
            data.push({
              endpointId: endpoint.id,
              event: row.event,
              payload: payload as unknown as Prisma.InputJsonObject,
            });
          }
        }
      }
      const created = data.length
        ? await tx.webhookDelivery.createManyAndReturn({
            data,
            select: { id: true },
          })
        : [];
      await tx.webhookOutbox.updateMany({
        where: { id: { in: rows.map((r) => r.id) } },
        data: { dispatchedAt: new Date() },
      });
      return created;
    });
    await this.enqueue(deliveries.map((d) => d.id));
    return deliveries.length;
  }

  /** Queues deliveries; the job id is the delivery id, so a repeat is ignored. */
  async enqueue(deliveryIds: string[]): Promise<void> {
    if (deliveryIds.length === 0) return;
    await this.queue.addBulk(
      deliveryIds.map((deliveryId) => ({
        name: 'deliver',
        data: { deliveryId },
        opts: { ...DELIVERY_JOB_OPTIONS, jobId: deliveryId },
      })),
    );
  }

  /** Queues again the pending deliveries whose job was lost (crash, Redis). */
  @Cron(CronExpression.EVERY_5_MINUTES, { name: 'webhooks-requeue' })
  @OnOneInstance({ key: 'webhooks:requeue' })
  async requeueStuck(): Promise<void> {
    const stuck = await this.prisma.webhookDelivery.findMany({
      where: {
        status: WebhookDeliveryStatus.PENDING,
        createdAt: {
          lt: new Date(Date.now() - STUCK_AFTER_MS),
          gt: new Date(Date.now() - 24 * 60 * 60_000),
        },
      },
      select: { id: true },
      take: 500,
    });
    const ids: string[] = [];
    for (const { id } of stuck) {
      if (!(await this.queue.getJob(id))) ids.push(id);
    }
    await this.enqueue(ids);
  }

  // ------------------------------------------------------------- delivery

  /**
   * One try of a queued delivery. Throws when it failed, so the queue tries
   * again; `giveUp` runs after the last try.
   */
  async deliver(deliveryId: string): Promise<void> {
    const delivery = await this.prisma.webhookDelivery.findUnique({
      where: { id: deliveryId },
      include: { endpoint: true },
    });
    if (!delivery || delivery.status !== WebhookDeliveryStatus.PENDING) return;
    if (delivery.endpoint.status !== WebhookEndpointStatus.ACTIVE) {
      await this.prisma.webhookDelivery.update({
        where: { id: deliveryId },
        data: {
          status: WebhookDeliveryStatus.FAILED,
          error: `Not sent: the endpoint is ${delivery.endpoint.status.toLowerCase()}.`,
        },
      });
      return;
    }

    const result = await this.attempt(
      delivery.endpoint,
      delivery.id,
      delivery.payload,
    );
    await this.prisma.$transaction([
      this.prisma.webhookDelivery.update({
        where: { id: deliveryId },
        data: {
          attempts: { increment: 1 },
          ...this.outcome(result),
          ...(result.ok && {
            status: WebhookDeliveryStatus.SUCCEEDED,
            deliveredAt: new Date(),
          }),
        },
      }),
      this.prisma.webhookEndpoint.update({
        where: { id: delivery.endpointId },
        data: {
          lastDeliveryAt: new Date(),
          ...(result.ok && { lastSuccessAt: new Date(), failureCount: 0 }),
        },
      }),
    ]);
    if (!result.ok) throw new Error(result.error ?? 'Delivery failed.');
  }

  /**
   * After the last try: the delivery failed, and so did one more in a row
   * for its endpoint. At the limit the endpoint stops (FAILING).
   */
  async giveUp(deliveryId: string): Promise<void> {
    const delivery = await this.prisma.webhookDelivery.updateMany({
      where: { id: deliveryId, status: WebhookDeliveryStatus.PENDING },
      data: { status: WebhookDeliveryStatus.FAILED },
    });
    if (delivery.count === 0) return;
    const { endpointId } = await this.prisma.webhookDelivery.findUniqueOrThrow({
      where: { id: deliveryId },
      select: { endpointId: true },
    });
    const endpoint = await this.prisma.webhookEndpoint.update({
      where: { id: endpointId },
      data: { failureCount: { increment: 1 } },
    });
    if (
      endpoint.failureCount >= MAX_CONSECUTIVE_FAILURES &&
      endpoint.status === WebhookEndpointStatus.ACTIVE
    ) {
      await this.prisma.webhookEndpoint.update({
        where: { id: endpointId },
        data: { status: WebhookEndpointStatus.FAILING },
      });
      this.events.emit(WEBHOOKS_CHANGED_EVENT);
      this.logger.warn(
        `[WEBHOOKS] ${endpoint.name} stopped after ${endpoint.failureCount} failed deliveries in a row.`,
      );
    }
  }

  /** Signs and POSTs a payload; never throws. */
  async attempt(
    endpoint: { url: string; secret: string },
    deliveryId: string,
    payload: Prisma.JsonValue,
  ): Promise<AttemptResult> {
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000);
    const event = (payload as { event?: string } | null)?.event ?? 'unknown';
    try {
      const secret = this.box.open(endpoint.secret);
      const response = await this.sender.post(endpoint.url, body, {
        'x-webhook-event': event,
        'x-webhook-delivery': deliveryId,
        'x-webhook-signature': signWebhook(secret, timestamp, body),
      });
      const ok = response.status >= 200 && response.status < 300;
      return {
        ok,
        response,
        error: ok ? null : `The receiver answered ${response.status}.`,
      };
    } catch (err) {
      return {
        ok: false,
        response: null,
        error: (err as Error).message.slice(0, 1000) || 'Delivery failed.',
      };
    }
  }

  /** The delivery fields an attempt sets. */
  outcome(result: AttemptResult) {
    return {
      responseStatus: result.response?.status ?? null,
      responseBody: result.response?.body || null,
      durationMs: result.response?.durationMs ?? null,
      error: result.error,
    };
  }

  // -------------------------------------------------------------- cleanup

  @Cron(CronExpression.EVERY_DAY_AT_4AM, { name: 'webhooks-cleanup' })
  @OnOneInstance({ key: 'webhooks:cleanup' })
  async cleanup(): Promise<void> {
    const before = new Date(
      Date.now() - DELIVERY_RETENTION_DAYS * 24 * 60 * 60_000,
    );
    const [deliveries, outbox] = await this.prisma.$transaction([
      this.prisma.webhookDelivery.deleteMany({
        where: {
          createdAt: { lt: before },
          status: { not: WebhookDeliveryStatus.PENDING },
        },
      }),
      this.prisma.webhookOutbox.deleteMany({
        where: { dispatchedAt: { lt: before } },
      }),
    ]);
    this.logger.log(
      `[JOB] Deleted ${deliveries.count} webhook deliveries and ${outbox.count} sent events.`,
    );
  }
}
