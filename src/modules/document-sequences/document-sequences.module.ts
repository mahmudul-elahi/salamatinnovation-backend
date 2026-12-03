import { Global, Module } from '@nestjs/common';
import { DocumentSequenceService } from './document-sequence.service.js';

/** Document numbers (PS-000123…) for every module that saves documents. */
@Global()
@Module({
  providers: [DocumentSequenceService],
  exports: [DocumentSequenceService],
})
export class DocumentSequencesModule {}
