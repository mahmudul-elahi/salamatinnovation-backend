import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { FILE_SCAN_QUEUE } from './files.constants.js';
import { FileScanProcessor } from './file-scan.processor.js';

/** Scans files that waited for the malware scanner. Loaded by WorkersModule. */
@Module({
  imports: [BullModule.registerQueue({ name: FILE_SCAN_QUEUE })],
  // FilesService comes from the global FilesModule.
  providers: [FileScanProcessor],
})
export class FilesWorkerModule {}
