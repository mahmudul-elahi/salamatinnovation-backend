import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PurchasesModule } from '../purchases/purchases.module.js';
import { BackordersModule } from './backorders.module.js';
import { SaleInvoiceDocument } from './documents/sale-invoice.document.js';
import { SalesController } from './sales.controller.js';
import { SalesLookups } from './sales.lookups.js';
import { SaleDrafts } from './services/sale-drafts.service.js';
import { SalesService } from './services/sales.service.js';

/**
 * Sales at the counter (step 18): stock, back-orders, gifts, trade-ins,
 * payments and invoices.
 */
@Module({
  imports: [
    AccountingModule,
    InventoryModule,
    CatalogModule,
    PurchasesModule,
    BackordersModule,
  ],
  controllers: [SalesController],
  providers: [SaleDrafts, SalesService, SalesLookups, SaleInvoiceDocument],
  exports: [SalesService],
})
export class SalesModule {}
