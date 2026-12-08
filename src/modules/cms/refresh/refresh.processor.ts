import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { type RefreshJob, WEBSITE_REFRESH_QUEUE } from './refresh.js';
import { WebsiteRefresh } from './website-refresh.service.js';

@Processor(WEBSITE_REFRESH_QUEUE, { concurrency: 3 })
export class WebsiteRefreshProcessor extends WorkerHost {
  private readonly logger = new Logger(WebsiteRefreshProcessor.name);

  constructor(private readonly refresh: WebsiteRefresh) {
    super();
  }

  process(job: Job<RefreshJob>): Promise<void> {
    return this.refresh.send(job.data);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<RefreshJob> | undefined, error: Error) {
    this.logger.warn(
      `[WEBSITE] Refresh of ${job?.name ?? '?'} ${job?.data.slug ?? ''} failed (attempt ${job?.attemptsMade ?? 0}): ${error.message}`,
    );
  }
}
