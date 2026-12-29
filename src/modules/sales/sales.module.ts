import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PromotionsModule } from '../promotions/promotions.module.js';
import { PurchasesModule } from '../purchases/purchases.module.js';
import { BackordersModule } from './backorders.module.js';
import { SaleInvoiceDocument } from './documents/sale-invoice.document.js';
import { SaleReturnInvoiceDocument } from './documents/sale-return-invoice.document.js';
import { SaleReturnsController } from './sale-returns.controller.js';
import { SalesController } from './sales.controller.js';
import { SalesLookups } from './sales.lookups.js';
import { SaleDrafts } from './services/sale-drafts.service.js';
import { SaleReturnsService } from './services/sale-returns.service.js';
import { SalesService } from './services/sales.service.js';

/**
 * Sales at the counter (step 18): stock, back-orders, gifts, trade-ins,
 * payments and invoices; and goods customers bring back (step 19).
 */
@Module({
  imports: [
    AccountingModule,
    InventoryModule,
    CatalogModule,
    PurchasesModule,
    BackordersModule,
    PromotionsModule,
  ],
  controllers: [SalesController, SaleReturnsController],
  providers: [
    SaleDrafts,
    SalesService,
    SalesLookups,
    SaleInvoiceDocument,
    SaleReturnsService,
    SaleReturnInvoiceDocument,
  ],
  exports: [SalesService, SaleReturnsService],
})
export class SalesModule {}
