import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  CourierProvider,
  type Prisma,
  ShipmentEventSource,
} from '@prisma/client';
import type { Queue } from 'bullmq';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service.js';
import type { Json } from '../orders/gateways/gateway.js';
import type { WebhookRequest } from './courier.js';
import { COURIER_QUEUE, type CourierJob } from './couriers.queue.js';
import { Shipments } from './shipments.service.js';

const PREFIX = 'courier:';

/**
 * Messages from the couriers: checked, saved, then handled by a queue. The
 * same message counts once.
 */
@Injectable()
export class CourierWebhooks {
  constructor(
    private readonly prisma: PrismaService,
    private readonly shipments: Shipments,
    @InjectQueue(COURIER_QUEUE) private readonly queue: Queue<CourierJob>,
  ) {}

  async receive(
    provider: CourierProvider,
    request: WebhookRequest,
  ): Promise<void> {
    const courier = this.shipments.courier(provider);
    if (!(await courier.isGenuine(request))) {
      throw new UnauthorizedException('Wrong or missing webhook secret.');
    }
    // Pathao's test when the address is saved there, and news of its stores.
    const { event } = request.body;
    if (
      typeof event === 'string' &&
      (event === 'webhook_integration' || event.startsWith('store.'))
    ) {
      return;
    }
    const news = courier.parse(request.body);
    if (!news.consignmentId && !news.invoiceNumber) {
      throw new BadRequestException('Neither a consignment nor an invoice.');
    }
    const key = {
      provider: `${PREFIX}${provider.toLowerCase()}`,
      externalId: createHash('sha256')
        .update(JSON.stringify(request.body))
        .digest('hex'),
    };
    await this.prisma.webhookEvent.createMany({
      data: [{ ...key, payload: request.body as Prisma.InputJsonObject }],
      skipDuplicates: true,
    });
    const saved = await this.prisma.webhookEvent.findUniqueOrThrow({
      where: { provider_externalId: key },
    });
    if (saved.processedAt) return;
    await this.queue.add(
      'webhook',
      { kind: 'webhook', eventId: saved.id },
      {
        jobId: saved.id,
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
    let error: string | null = null;
    try {
      const provider = event.provider
        .slice(PREFIX.length)
        .toUpperCase() as CourierProvider;
      const news = this.shipments
        .courier(provider)
        .parse(event.payload as Json);
      // The invoice finds the newest parcel, if there is no better key.
      const parcel = await this.prisma.shipment.findFirst({
        where: {
          provider,
          ...(news.consignmentId
            ? { consignmentId: news.consignmentId }
            : { invoiceNumber: news.invoiceNumber }),
        },
        orderBy: { bookedAt: 'desc' },
        select: { id: true },
      });
      if (parcel) {
        await this.shipments.apply(
          parcel.id,
          news,
          ShipmentEventSource.WEBHOOK,
        );
      } else {
        // Booked at the courier; a sync or import adds it.
        error = 'Unknown parcel';
      }
    } catch (err) {
      await this.prisma.webhookEvent.update({
        where: { id: eventId },
        data: { error: (err as Error).message },
      });
      throw err;
    }
    await this.prisma.webhookEvent.update({
      where: { id: eventId },
      data: { processedAt: new Date(), error },
    });
  }
}
