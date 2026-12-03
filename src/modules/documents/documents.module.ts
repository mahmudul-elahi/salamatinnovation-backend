import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DocumentJobsCleanupJob } from './document-jobs-cleanup.job.js';
import { DocumentJobsService } from './document-jobs.service.js';
import { DocumentKindRegistry } from './document-kind.js';
import { DocumentLayoutService } from './document-layout.service.js';
import { DOCUMENTS_QUEUE } from './documents.constants.js';
import { DocumentsController } from './documents.controller.js';

/**
 * Document jobs and the shared PDF layout. Global: modules register their
 * document kinds with DocumentKindRegistry and lay out PDFs with
 * DocumentLayoutService.
 */
@Global()
@Module({
  imports: [BullModule.registerQueue({ name: DOCUMENTS_QUEUE })],
  controllers: [DocumentsController],
  providers: [
    DocumentKindRegistry,
    DocumentJobsService,
    DocumentLayoutService,
    DocumentJobsCleanupJob,
  ],
  exports: [DocumentKindRegistry, DocumentJobsService, DocumentLayoutService],
})
export class DocumentsModule {}
