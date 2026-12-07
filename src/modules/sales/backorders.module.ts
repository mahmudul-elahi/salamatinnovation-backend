import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { BackordersService } from './backorders.service.js';

/** On its own, because purchases complete back-orders and sales use purchases. */
@Module({
  imports: [AccountingModule, InventoryModule],
  providers: [BackordersService],
  exports: [BackordersService],
})
export class BackordersModule {}
