import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { PurchasesModule } from '../purchases/purchases.module.js';
import { SalesModule } from '../sales/sales.module.js';
import { CorrectionTargets } from './correction-targets.service.js';
import { PaymentCorrectionsController } from './payment-corrections.controller.js';
import { PaymentCorrectionsService } from './payment-corrections.service.js';

/** Putting payments right from the daily closing, on locked days with approval. */
@Module({
  imports: [AccountingModule, FinanceModule, PurchasesModule, SalesModule],
  controllers: [PaymentCorrectionsController],
  providers: [CorrectionTargets, PaymentCorrectionsService],
})
export class PaymentCorrectionsModule {}
