import { Injectable, Logger } from '@nestjs/common';
import { OnOneInstance } from '@nestjs/locks';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DocumentJobsService } from './document-jobs.service.js';

/** Deletes expired documents and their files; fails jobs lost with a worker. */
@Injectable()
export class DocumentJobsCleanupJob {
  private readonly logger = new Logger(DocumentJobsCleanupJob.name);

  constructor(private readonly jobs: DocumentJobsService) {}

  @Cron(CronExpression.EVERY_HOUR, { name: 'documents-cleanup' })
  @OnOneInstance({ key: 'documents:cleanup' })
  async run(): Promise<void> {
    const { expired, lost } = await this.jobs.cleanUp();
    if (expired || lost) {
      this.logger.log(
        `[JOB] Deleted ${expired} expired document(s); ${lost} lost job(s) failed.`,
      );
    }
  }
}
