import { Module } from '@nestjs/common';
import { OrdersModule } from './orders.module.js';
import { WebhookProcessor } from './webhook.processor.js';

/** Handles payment gateway messages. Loaded by WorkersModule. */
@Module({ imports: [OrdersModule], providers: [WebhookProcessor] })
export class OrdersWorkerModule {}
