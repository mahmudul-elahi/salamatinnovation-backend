import { Module } from '@nestjs/common';
import { MailWorkerModule } from './infrastructure/mail/mail-worker.module.js';
import { CmsWorkerModule } from './modules/cms/cms-worker.module.js';
import { CouriersWorkerModule } from './modules/couriers/couriers-worker.module.js';
import { ChatWorkerModule } from './modules/chat/chat-worker.module.js';
import { IntegrationsWorkerModule } from './modules/integrations/integrations-worker.module.js';
import { FilesWorkerModule } from './modules/files/files-worker.module.js';
import { DocumentsWorkerModule } from './modules/documents/documents-worker.module.js';
import { OrdersWorkerModule } from './modules/orders/orders-worker.module.js';
import { PayrollWorkerModule } from './modules/payroll/payroll-worker.module.js';

/**
 * Every BullMQ processor, so they can run apart from the HTTP API. AppModule
 * loads this unless APP_ROLE=api; `node dist/worker` runs it without HTTP.
 * A new queue's processor goes in a `<name>-worker.module.ts` imported here,
 * never in the module that adds jobs to the queue.
 */
@Module({
  imports: [
    MailWorkerModule,
    FilesWorkerModule,
    DocumentsWorkerModule,
    PayrollWorkerModule,
    OrdersWorkerModule,
    CmsWorkerModule,
    CouriersWorkerModule,
    ChatWorkerModule,
    IntegrationsWorkerModule,
  ],
})
export class WorkersModule {}

/** Whether this process runs queue workers (APP_ROLE is `all` or `worker`). */
export const runsWorkers = (env: NodeJS.ProcessEnv): boolean =>
  env.APP_ROLE !== 'api';
