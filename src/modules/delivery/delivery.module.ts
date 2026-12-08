import { Module } from '@nestjs/common';
import { AreaCharges, AreaChargesController } from './area-charges.js';

/** Delivery charges per area; the standard ones are settings. */
@Module({ controllers: [AreaChargesController], providers: [AreaCharges] })
export class DeliveryModule {}
