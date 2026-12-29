import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { AdjustmentsController } from './controllers/adjustments.controller.js';
import { SerialsController } from './controllers/serials.controller.js';
import { StockController } from './controllers/stock.controller.js';
import { TransfersController } from './controllers/transfers.controller.js';
import { InventoryLookups } from './inventory.lookups.js';
import { InventoryLedger } from './ledger/inventory-ledger.service.js';
import { SerialLabelsDocument } from './serial-labels.document.js';
import { AdjustmentsService } from './services/adjustments.service.js';
import { InventoryUsage } from './services/inventory-usage.js';
import { SerialParties } from './services/serial-parties.js';
import { SerialsService } from './services/serials.service.js';
import { StockSupport } from './services/stock-support.js';
import { StockService } from './services/stock.service.js';
import { TransfersService } from './services/transfers.service.js';

/**
 * Stock (step 14): counts and their movements per branch and variant,
 * serial/IMEI units and their history, transfers between branches, and
 * adjustments (damage, loss, found goods, count corrections, opening
 * stock). Purchases and sales post through `InventoryLedger`.
 */
@Module({
  imports: [CatalogModule],
  controllers: [
    StockController,
    SerialsController,
    TransfersController,
    AdjustmentsController,
  ],
  providers: [
    InventoryLedger,
    StockSupport,
    StockService,
    SerialParties,
    SerialsService,
    TransfersService,
    AdjustmentsService,
    InventoryUsage,
    InventoryLookups,
    SerialLabelsDocument,
  ],
  exports: [InventoryLedger, SerialsService, StockSupport],
})
export class InventoryModule {}
