import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { AccountingLookups } from './accounting.lookups.js';
import { ContactAccountsTimeline } from './contact-accounts.timeline.js';
import { AccountsController } from './controllers/accounts.controller.js';
import { LedgersController } from './controllers/ledgers.controller.js';
import { PaymentsController } from './controllers/payments.controller.js';
import { ContactLedgerDocument } from './documents/contact-ledger.document.js';
import { PaymentVoucherDocument } from './documents/payment-voucher.document.js';
import { PostingService } from './ledger/posting.service.js';
import { SettlementRegistry } from './settlement/settlement.registry.js';
import { AccountingSupport } from './services/accounting-support.js';
import { AccountsService } from './services/accounts.service.js';
import { JournalService } from './services/journal.service.js';
import { LedgersService } from './services/ledgers.service.js';
import { PaymentsService } from './services/payments.service.js';

/**
 * Accounting (step 15): a double-entry journal (`PostingService`) under
 * Laravel's money screens: payments and advances, vouchers, contact
 * ledgers, receivables and payables with ageing, transactions, the chart
 * of accounts and manual entries. Sales, purchases and expenses (steps
 * 16-19) post through `PostingService` and register their documents with
 * `SettlementRegistry` so payments can pay them.
 */
@Module({
  imports: [ContactsModule],
  controllers: [PaymentsController, LedgersController, AccountsController],
  providers: [
    PostingService,
    SettlementRegistry,
    AccountingSupport,
    AccountsService,
    PaymentsService,
    LedgersService,
    JournalService,
    AccountingLookups,
    ContactAccountsTimeline,
    PaymentVoucherDocument,
    ContactLedgerDocument,
  ],
  exports: [
    PostingService,
    SettlementRegistry,
    PaymentsService,
    AccountingSupport,
  ],
})
export class AccountingModule {}
