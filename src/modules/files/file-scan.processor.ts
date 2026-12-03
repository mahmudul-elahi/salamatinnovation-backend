import { Logger } from '@nestjs/common';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { FILE_SCAN_QUEUE, type FileScanJobData } from './files.constants.js';
import { FilesService } from './files.service.js';

/** Scans files that waited while the scanner was down; retries until it is back. */
@Processor(FILE_SCAN_QUEUE)
export class FileScanProcessor extends WorkerHost {
  private readonly logger = new Logger(FileScanProcessor.name);

  constructor(private readonly files: FilesService) {
    super();
  }

  async process(job: Job<FileScanJobData>): Promise<void> {
    const status = await this.files.rescan(job.data.fileId);
    if (status) {
      this.logger.log(`[FILES] Scanned ${job.data.fileId}: ${status}`);
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<FileScanJobData> | undefined, error: Error) {
    this.logger.warn(
      `[FILES] Scan of ${job?.data.fileId ?? '?'} failed (attempt ${job?.attemptsMade ?? 0}): ${error.message}`,
    );
  }
}
