import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import { FileFoldersController } from './file-folders.controller.js';
import { FilesCleanupJob } from './files-cleanup.job.js';
import { FILE_SCAN_QUEUE } from './files.constants.js';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';
import { MediaLibraryService } from './media-library.service.js';
import { PublicFilesController } from './public-files.controller.js';

/**
 * Stored files (a row per object) and the media library. Global: every
 * module that keeps a file (employee photos, logos…) stores it through
 * FilesService.
 */
@Global()
@Module({
  imports: [BullModule.registerQueue({ name: FILE_SCAN_QUEUE })],
  controllers: [FilesController, FileFoldersController, PublicFilesController],
  providers: [
    FilesService,
    PublicImagesService,
    MediaLibraryService,
    FilesCleanupJob,
  ],
  exports: [FilesService, PublicImagesService],
})
export class FilesModule {}
