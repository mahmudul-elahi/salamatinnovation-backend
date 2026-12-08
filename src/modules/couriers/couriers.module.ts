import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { PathaoCourier } from './adapters/pathao.js';
import { RedxCourier } from './adapters/redx.js';
import { SteadfastCourier } from './adapters/steadfast.js';
import { CourierImports } from './courier-imports.service.js';
import { CourierWebhooks } from './courier-webhooks.service.js';
import {
  CouriersController,
  CourierWebhooksController,
  ShipmentsController,
} from './couriers.controllers.js';
import { COURIER_QUEUE } from './couriers.queue.js';
import { FraudChecks } from './fraud-check.service.js';
import { Shipments } from './shipments.service.js';

/** Pathao, Steadfast and RedX: booking, tracking, webhooks, fraud checks. */
@Module({
  imports: [
    BullModule.registerQueue({ name: COURIER_QUEUE }),
    AccountingModule,
  ],
  controllers: [
    CouriersController,
    ShipmentsController,
    CourierWebhooksController,
  ],
  providers: [
    PathaoCourier,
    SteadfastCourier,
    RedxCourier,
    Shipments,
    CourierImports,
    CourierWebhooks,
    FraudChecks,
  ],
  exports: [Shipments, CourierImports, CourierWebhooks],
})
export class CouriersModule {}
