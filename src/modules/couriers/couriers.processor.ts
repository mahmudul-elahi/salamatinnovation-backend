import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { CourierImports } from './courier-imports.service.js';
import { CourierWebhooks } from './courier-webhooks.service.js';
import { COURIER_QUEUE, type CourierJob } from './couriers.queue.js';

/** Two at a time: messages go on during a sync. */
@Processor(COURIER_QUEUE, { concurrency: 2 })
export class CouriersProcessor extends WorkerHost {
  private readonly logger = new Logger(CouriersProcessor.name);

  constructor(
    private readonly webhooks: CourierWebhooks,
    private readonly imports: CourierImports,
  ) {
    super();
  }

  process({ data }: Job<CourierJob>): Promise<void> {
    return data.kind === 'sync'
      ? this.imports.sync(data.userId, data.storeId)
      : this.webhooks.handle(data.eventId);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<CourierJob> | undefined, error: Error) {
    this.logger.error(
      `[COURIERS] ${job?.data.kind ?? 'Job'} ${job?.id ?? '?'} failed (attempt ${job?.attemptsMade ?? 0}): ${error.message}`,
    );
  }
}
