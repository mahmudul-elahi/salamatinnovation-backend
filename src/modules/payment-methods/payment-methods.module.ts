import { Module } from '@nestjs/common';
import { PaymentMethodsController } from './payment-methods.controller.js';
import { PaymentMethodsLookup } from './payment-methods.lookup.js';
import { PaymentMethodsService } from './payment-methods.service.js';

/** Cash, bank accounts, mobile wallets…, each optionally a director's. */
@Module({
  controllers: [PaymentMethodsController],
  providers: [PaymentMethodsService, PaymentMethodsLookup],
  exports: [PaymentMethodsService],
})
export class PaymentMethodsModule {}
