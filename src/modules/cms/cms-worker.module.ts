import { Module } from '@nestjs/common';
import { CmsModule } from './cms.module.js';
import { WebsiteRefreshProcessor } from './refresh/refresh.processor.js';

/** Tells the website what changed. Loaded by WorkersModule. */
@Module({ imports: [CmsModule], providers: [WebsiteRefreshProcessor] })
export class CmsWorkerModule {}
