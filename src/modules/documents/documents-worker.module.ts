import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DocumentJobsProcessor } from './document-jobs.processor.js';
import { DOCUMENTS_QUEUE } from './documents.constants.js';

/** Makes queued documents. Loaded by WorkersModule. */
@Module({
  imports: [BullModule.registerQueue({ name: DOCUMENTS_QUEUE })],
  // DocumentJobsService comes from the global DocumentsModule.
  providers: [DocumentJobsProcessor],
})
export class DocumentsWorkerModule {}
