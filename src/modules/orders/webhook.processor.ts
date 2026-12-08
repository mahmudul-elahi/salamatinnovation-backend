import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { WEBHOOK_QUEUE, type WebhookJob } from './orders.events.js';
import { OrderWebhooks } from './services/order-webhooks.service.js';

@Processor(WEBHOOK_QUEUE)
export class WebhookProcessor extends WorkerHost {
  private readonly logger = new Logger(WebhookProcessor.name);

  constructor(private readonly webhooks: OrderWebhooks) {
    super();
  }

  process(job: Job<WebhookJob>): Promise<void> {
    return this.webhooks.handle(job.data.eventId);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<WebhookJob> | undefined, error: Error) {
    this.logger.error(
      `[ORDERS] Webhook ${job?.data.eventId ?? '?'} failed (attempt ${job?.attemptsMade ?? 0}): ${error.message}`,
    );
  }
}
