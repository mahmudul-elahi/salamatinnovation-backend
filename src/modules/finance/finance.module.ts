import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { AccountsModule } from '../accounts/accounts.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { CashTransfersController } from './controllers/cash-transfers.controller.js';
import {
  ExpenseCategoriesController,
  IncomeCategoriesController,
} from './controllers/category.controllers.js';
import { DirectorsController } from './controllers/directors.controller.js';
import { MONEY_ENTRY_CONTROLLERS } from './controllers/money-entry.controllers.js';
import { DirectorProfileDocument } from './documents/director-profile.document.js';
import { ExpenseVoucherDocument } from './documents/expense-voucher.document.js';
import { FinanceLookups } from './finance.lookups.js';
import { CashTransfersService } from './services/cash-transfers.service.js';
import { DirectorsService } from './services/directors.service.js';
import { FinanceSupport } from './services/finance-support.js';
import { MoneyCategoriesService } from './services/money-categories.service.js';
import { MoneyEntriesService } from './services/money-entries.service.js';

/**
 * Finance (step 16): expenses, other income, director deposits and
 * withdrawals, directors' balances, and cash transfers between branches,
 * all posted through the accounting journal.
 */
@Module({
  imports: [AccountingModule, AccountsModule, ContactsModule],
  controllers: [
    ...MONEY_ENTRY_CONTROLLERS,
    ExpenseCategoriesController,
    IncomeCategoriesController,
    DirectorsController,
    CashTransfersController,
  ],
  providers: [
    FinanceSupport,
    MoneyEntriesService,
    MoneyCategoriesService,
    DirectorsService,
    CashTransfersService,
    FinanceLookups,
    ExpenseVoucherDocument,
    DirectorProfileDocument,
  ],
  exports: [FinanceSupport, MoneyEntriesService],
})
export class FinanceModule {}
