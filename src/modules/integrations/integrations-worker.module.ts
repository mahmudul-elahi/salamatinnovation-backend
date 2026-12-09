import { Module } from '@nestjs/common';
import { IntegrationsModule } from './integrations.module.js';
import { WebhooksProcessor } from './webhooks.processor.js';

/** Sends webhook deliveries. Loaded by WorkersModule. */
@Module({ imports: [IntegrationsModule], providers: [WebhooksProcessor] })
export class IntegrationsWorkerModule {}
