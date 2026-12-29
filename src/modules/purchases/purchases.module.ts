import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { BackordersModule } from '../sales/backorders.module.js';
import { PurchaseReturnsController } from './controllers/purchase-returns.controller.js';
import {
  PurchasesController,
  UnrecordedPurchasesController,
} from './controllers/purchases.controllers.js';
import { PurchaseInvoiceDocument } from './documents/purchase-invoice.document.js';
import { PurchaseReturnInvoiceDocument } from './documents/purchase-return-invoice.document.js';
import { PurchasesLookups } from './purchases.lookups.js';
import { PurchaseReturnsService } from './services/purchase-returns.service.js';
import { PurchaseSupport } from './services/purchase-support.js';
import { PurchasesService } from './services/purchases.service.js';

/**
 * Purchases (step 17): goods bought from suppliers or without an invoice,
 * and goods returned to suppliers, kept in step with stock and the journal.
 */
@Module({
  imports: [AccountingModule, InventoryModule, BackordersModule],
  controllers: [
    PurchasesController,
    UnrecordedPurchasesController,
    PurchaseReturnsController,
  ],
  providers: [
    PurchaseSupport,
    PurchasesService,
    PurchaseReturnsService,
    PurchasesLookups,
    PurchaseInvoiceDocument,
    PurchaseReturnInvoiceDocument,
  ],
  exports: [PurchasesService, PurchaseReturnsService, PurchaseSupport],
})
export class PurchasesModule {}
