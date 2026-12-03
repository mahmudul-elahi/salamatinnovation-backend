import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { DocumentJobsService } from './document-jobs.service.js';
import {
  DOCUMENTS_QUEUE,
  type DocumentJobData,
} from './documents.constants.js';

/**
 * Makes queued documents, two at a time per worker process: they are CPU
 * and memory heavy, so more would slow every other job.
 */
@Processor(DOCUMENTS_QUEUE, { concurrency: 2 })
export class DocumentJobsProcessor extends WorkerHost {
  private readonly logger = new Logger(DocumentJobsProcessor.name);

  constructor(private readonly jobs: DocumentJobsService) {
    super();
  }

  async process(job: Job<DocumentJobData>): Promise<void> {
    const status = await this.jobs.run(job.data.documentJobId);
    if (status) {
      this.logger.log(`[DOCUMENTS] ${job.data.documentJobId}: ${status}`);
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<DocumentJobData> | undefined, error: Error) {
    this.logger.error(
      `[DOCUMENTS] Job ${job?.data.documentJobId ?? '?'} crashed: ${error.message}`,
    );
  }
}
