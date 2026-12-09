import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { WebhookDispatcher } from './webhook-dispatcher.service.js';
import { WEBHOOKS_QUEUE, type WebhookJob } from './webhooks.queue.js';

/** Webhook deliveries to outside systems. */
@Processor(WEBHOOKS_QUEUE, { concurrency: 8 })
export class WebhooksProcessor extends WorkerHost {
  private readonly logger = new Logger(WebhooksProcessor.name);

  constructor(private readonly dispatcher: WebhookDispatcher) {
    super();
  }

  process({ data }: Job<WebhookJob>): Promise<void> {
    return this.dispatcher.deliver(data.deliveryId);
  }

  @OnWorkerEvent('failed')
  async onFailed(
    job: Job<WebhookJob> | undefined,
    error: Error,
  ): Promise<void> {
    if (!job) return;
    this.logger.warn(
      `[WEBHOOKS] Delivery ${job.data.deliveryId} failed (attempt ${job.attemptsMade}): ${error.message}`,
    );
    if (job.attemptsMade >= (job.opts.attempts ?? 1)) {
      await this.dispatcher.giveUp(job.data.deliveryId).catch(() => undefined);
    }
  }
}
