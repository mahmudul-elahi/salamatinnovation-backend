# Step 15: Accounting core: ledger, transactions, payments, advances

**Status:** ✅ Done (completed 2026-12-06; sales, purchases and expenses register their documents with `SettlementRegistry` in steps 16-19) · **Depends on:** 07, 11

## Goal
Record every payment in and out, know each customer's and supplier's balance, collect dues, pay suppliers, handle advances, print vouchers and ledgers, and list receivables and payables.

## What exists
- **Module** `src/modules/accounting/` (`prisma/schema/accounting.prisma`, migration `20261206080000_accounting_core`): `Account`, `JournalEntry` (`JV-000123`, document type `JOURNAL_ENTRY`), `JournalLine` (with the entry's branch and date, the contact, the payment method; CHECK: one side, positive), `Payment`, `PaymentAllocation`. Enums `AccountType`, `SystemAccount`, `PaymentKind`, `PaymentDirection`, `PaymentStatus`, and `DocPaymentStatus` for steps 16-19.
- **Ledger** `ledger/`: `chart.ts` (system accounts, an account per payment method and per director, made when needed under a lock), `posting-rules.ts` (payment lines, reversal, balance checks; pure), `allocation.ts` (Laravel's spreading of a payment; pure), `amount-in-words.ts`, `journal-sources.ts`, and `PostingService` (the only writer of entries).
- **Settlement** `settlement/settlement.registry.ts`: what a document kind registers so payments can pay it (`lockOpen`, `lock`, `setPaid`), and `paymentStatusFor`. Steps 16-19 register expenses, purchases, sales and returns.
- **API:** payments (collect, pay, void, list, one, voucher PDF), advances, contact ledger (JSON, PDF, Excel), contacts with balances, receivables and payables with ageing, transactions, chart of accounts with trial balance, account statements, journal (list, one, post, reverse); document kinds `payments.voucher`, `ledgers.contact`; lookup `ledger-contacts`; events `accounting.payment.posted|voided`.
- **Permissions:** `payments:read|receive|send|void`, `ledgers:read|export`, `accounting:read|write`. Audit entities `Payment`, `JournalEntry`.
- **Seed:** the chart of accounts (production too; the app also makes it on start-up). Demo roles: Store Manager collects, pays, voids and reads ledgers; Cashier collects; Accountant does all of it plus the accounts and manual entries.
- **Tests:** unit (`test/unit/modules/accounting/`: allocation copied from Laravel's rules, every posting rule, reversal, balance checks, amount in words, statuses) and e2e (`test/accounting.e2e-spec.ts`, 29 tests, with stand-in sales and purchases registered in the settlement registry).

## Decisions
- **Per branch, like Laravel's per tenant:** a contact's dues and unused advance are counted in the branch the payment is made in.
- **An advance without a payment method** (Laravel advance-credit/store had none and moved no money) is posted against *Opening balances* (`3900`). With a method the money is recorded as received or paid.
- **Void, not delete** (Laravel payment-history and ledger-reports delete): a reversing entry dated today, the advance it used given back (Laravel never restored it), the paid amounts recalculated. Voided payments stay in the payment list and in ledgers (the payment and its void). A payment whose new advance later payments used is refused (409) until those are voided, so an advance never goes below 0.
- **Numbers:** step 07's series, `CLT-` / `SLT-` for payments and `ADV-` / `SADV-` when none of the new money paid a document (Laravel's rule for `advance_received`). Laravel's supplier payments were numbered `PP-`, the purchase series; they no longer collide.
- **Who can be paid:** money in comes from customers, money out goes to suppliers or used-device sellers.
- **Ledger rows net each entry for the contact:** a payment that used an advance shows one credit of the new money, as in Laravel. Sales, purchases and returns appear when steps 17-19 post them.
- **Director-owned payment methods** post to the director's current account (equity). Laravel's automatic Income (step 16) is this line; no separate row is made.
- **Ageing:** payments clear the oldest dues first, so what is still owed is aged from the newest debits.
- **Manual journal entries** (⭐ new) bring opening dues and balances in; contact accounts need the contact; groups and closed accounts take no postings. Reversal is the only undo.
- **Payments need an `Idempotency-Key`**, as every route that moves money.
- **Amount in words** keeps Laravel's Indian grouping and wording ("… Taka And … Paisa Only"), without its bugs ("ZeroTaka", crores above 999).
- **Dropped:** `ReconcileLedgerTransactions` (balances come from the journal; nothing can go out of step) and `ledger_transactions` (allocations and entry lines replace it).

## Laravel code to read
- `ledgers` (`date, invoice_number, full_invoice_number, contact_id, tenant_id, payment_method_id, debit, credit, type, note`); `type` values: `payment_received`, `payment_sent`, `receivable`, `payable`, `advance_received`, `advance_sent`
- `transactions` (`date, invoice_number, full_invoice_number, model_type, model_id, amount, payment_method_id, tenant_id, note`): money linked to a sale, purchase, return, expense or income; joined to ledgers through `ledger_transactions`
- `advance_credits` (`tenant_id, contact_id, amount, note, date, type receivable|payable|used`), `Tenant/AdvanceCreditController.php`
- `Pos/Customer/CustomerPaymentController.php` (`landlord/customers-payment`, `landlord/payments`). Collecting a due **adds the contact's unused advance to the new payment, then pays due/partially-paid sales oldest first (by date, then id); any rest becomes an advance (`advance_received`)**. If the payment method belongs to a director, an `Income` row is also created for that director (step 16).
- `Pos/Purchase/PurchasePaymentController.php` (supplier side, `supplier-payment-send`), `Pos/Payment/PaymentHistoryController.php` (`payment-history`, `DELETE payment-history/{ledgerId}`: removes the ledger and its transactions, then **recalculates the paid/due status of every affected sale or purchase**; also `credit-vouchers/{ledger}`, `debit-vouchers/{ledger}`)
- `Pos/Report/CustomerReportController.php` (`pos/ledgers`, `customer-ledger-reports/{contactId}`, `DELETE ledger-reports/{ledgerId}`), `CustomerReportDownloadController`, `SupplierReportController@supplierLedgerDetail`, `SupplierReportDownloadController`, `Pos/Statement/DailyPayReceivableController.php` (`receivables`, `payables`), `StatementController@transaction` (`pos/transactions`)
- Views: `pdf/customer-ledger-invoice`, `pdf/supplier-ledger-invoice`, `pdf/transaction-statement`
- `Console/Commands/Ledger/ReconcileLedgerTransactions.php` (repairs ledgers with missing transactions)

## Laravel behaviour to match
1. **Collect a customer payment:** amount, date, payment method, note → applied to due sales oldest first, with any earlier advance used first → the rest becomes an advance → the sale statuses update (`due`, `partially_paid`, `paid`).
2. **Pay a supplier:** the same rules on due purchases.
3. **Advances** recorded directly (`advance-credit/store`, receivable or payable).
4. **Payment history:** list; delete a payment (undo), which recalculates the affected documents.
5. **Vouchers:** credit voucher (money received) and debit voucher (money paid) for any ledger row, printable.
6. **Ledgers:** per customer and per supplier, with opening balance, running balance and a PDF/Excel download; delete a ledger row.
7. **Receivables and payables:** who owes us and whom we owe, per shop.
8. **Transactions list** across all documents and payment methods.

## NestJS design
⭐ **Double-entry journal underneath, with Laravel-shaped screens on top.** Every money event is one `JournalEntry` whose debit and credit lines balance. Customer and supplier balances, payment-method balances, income, expense and director balances all come from the same lines, so the Laravel `ledger:reconcile` repair is never needed.
```prisma
model Account { id String @id @default(uuid())  code String @unique  name String  type AccountType /// ASSET, LIABILITY, EQUITY, INCOME, EXPENSE
  parentId String?  paymentMethodId String? @unique  directorId String?  isSystem Boolean @default(false)  isActive Boolean @default(true)  @@map("accounts") }
model JournalEntry { id String @id @default(uuid())  number String @unique  branchId String  date DateTime @db.Date  memo String?  sourceType String  sourceId String?  reversalOfId String? @unique  createdBy String  lines JournalLine[]  createdAt DateTime @default(now())  @@index([branchId, date])  @@index([sourceType, sourceId])  @@map("journal_entries") }
model JournalLine { id String @id @default(uuid())  entryId String  accountId String  contactId String?  debit Decimal @db.Decimal(15, 4) @default(0)  credit Decimal @db.Decimal(15, 4) @default(0)  @@index([accountId])  @@index([contactId])  @@map("journal_lines") }

/// A payment document the user sees: Laravel ledger rows of type payment_received/payment_sent/advance_*.
model Payment {
  id              String        @id @default(uuid())
  number          String        @unique   /// keep Laravel-style prefixes
  branchId        String
  direction       PaymentDirection /// IN (from customer), OUT (to supplier)
  contactId       String
  paymentMethodId String
  date            DateTime      @db.Date
  amount          Decimal       @db.Decimal(15, 4)
  advanceUsed     Decimal       @db.Decimal(15, 4) @default(0)
  advanceCreated  Decimal       @db.Decimal(15, 4) @default(0)
  note            String?
  status          PaymentStatusDoc @default(POSTED) /// POSTED, VOIDED
  journalEntryId  String
  allocations     PaymentAllocation[]
  idempotencyKey  String?       @unique
  createdBy       String
  createdAt       DateTime @default(now())
  @@map("payments")
}
model PaymentAllocation { paymentId String  documentType String /// SALE, PURCHASE, SALE_RETURN, PURCHASE_RETURN, EXPENSE
  documentId String  amount Decimal @db.Decimal(15, 4)  @@id([paymentId, documentType, documentId])  @@map("payment_allocations") }
```
- **System accounts** (seeded): one asset account per payment method, Receivables, Customer advances (liability), Payables, Supplier advances (asset), Inventory, Sales, Sales returns, COGS, Expense and income categories (child accounts, step 16), and one equity account per director (step 16).
- **Director-owned payment methods** (Laravel's director income rule): money received into a director's personal account is posted as Dr *Director current account* (equity), not Dr cash. The director then holds business money. The director balance in step 16 comes from this, which matches Laravel (deposits − withdrawals).
- `PostingService` holds every posting rule. Other modules call it and never write journal lines themselves.
- **Undo a payment** (Laravel delete) = `POST /api/payments/:id/void`: a reversal entry, allocations removed, document statuses recalculated. Nothing is hard-deleted. ⭐ This keeps the audit trail.
- `DocumentPaymentStatus` (`due`, `partially_paid`, `paid`) is recalculated from allocations each time a payment is posted or voided.

| Endpoint | Permission | Laravel |
|---|---|---|
| `POST /api/payments` `{ direction: IN, contactId, paymentMethodId, amount, date, note, allocate?: [...] }` (Idempotency-Key) | `payments:receive` | `landlord/customers-payment` |
| `POST /api/payments` `{ direction: OUT, … }` | `payments:send` | `landlord/supplier-payment-send` |
| `POST /api/advances` `{ contactId, type: RECEIVABLE\|PAYABLE, amount, date, note }` | `payments:receive` / `payments:send` | `advance-credit/store` |
| `GET /api/payments?direction=&contactId=&from=&to=` | `payments:read` | `landlord/payments`, `landlord/payment-history` |
| `POST /api/payments/:id/void` | `payments:void` | `DELETE payment-history/{ledgerId}`, `DELETE ledger-reports/{ledgerId}` |
| `GET /api/payments/:id/voucher` (PDF; credit voucher for IN, debit voucher for OUT) | `payments:read` | `credit-vouchers/{ledger}`, `debit-vouchers/{ledger}` |
| `GET /api/contacts/:id/ledger?from=&to=` (+ `?format=pdf\|xlsx`) | `ledgers:read` | `pos/ledgers`, `customer-ledger-reports/{id}`, `customer-ledger-reports-download/{id}`, `supplier-ledger-reports/{id}`, `supplier-ledger-reports-download/{id}` |
| `GET /api/receivables`, `GET /api/payables` (⭐ with 0-30/31-60/61-90/90+ day ageing) | `ledgers:read` | `pos/receivables`, `pos/payables` |
| `GET /api/transactions?paymentMethodId=&type=&from=&to=` | `ledgers:read` | `pos/transactions` |
| `GET /api/accounts`, `GET /api/accounts/:id/statement`, manual journal `POST /api/journal` | `accounting:read`, `accounting:write` | ⭐ new |
| Lookup `ledger-contacts/:contactId` | signed in | `selected/ledger-contacts/{contact}` |

## Tests
- Unit: allocation (advance used first, oldest due first, rest becomes an advance), copied from Laravel; every posting rule; void reverses every line.
- E2e: collect 1,500 for two due sales of 1,000 → first paid, second partial (500); void → both due again; trial balance stays 0; the ledger PDF opening + lines = closing.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] Payment numbers: the frontend numbers payments `PAY-3595`, continuing after the highest number of any payment. Laravel uses `PMT-` (and the sale/purchase prefixes for invoice payments). Keep Laravel's prefixes for migrated and new records (step 07); the frontend shows what the API returns. → `CLT-`, `SLT-`, `ADV-`, `SADV-` from the API.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (15)

- [x] `GET /api/admin/landlord/credit-vouchers/{ledger}` (PaymentHistoryController@creditVoucher) → `GET /api/payments/:id/voucher` (money received)
- [x] `POST /api/admin/landlord/customers-payment` (CustomerPaymentController@store) → `POST /api/payments` with `direction: IN`
- [x] `GET /api/admin/landlord/debit-vouchers/{ledger}` (PaymentHistoryController@debitVoucher) → `GET /api/payments/:id/voucher` (money paid)
- [x] `GET /api/admin/landlord/payment-history` (PaymentHistoryController@index) → `GET /api/payments`
- [x] `DELETE /api/admin/landlord/payment-history/{ledgerId}` (PaymentHistoryController@delete) → replaced by `POST /api/payments/:id/void`
- [x] `GET /api/admin/landlord/payments` (CustomerPaymentController@index) → `GET /api/payments?direction=IN`
- [x] `GET /api/admin/pos/customer-ledger-reports-download/{contactId}` (CustomerReportDownloadController@download) → `GET /api/contacts/:id/ledger/download?format=pdf|xlsx`
- [x] `GET /api/admin/pos/customer-ledger-reports/{contactId}` (CustomerReportController@ledgerReport) → `GET /api/contacts/:id/ledger`
- [x] `DELETE /api/admin/pos/ledger-reports/{ledgerId}` (CustomerReportController@delete) → replaced by `POST /api/payments/:id/void` and `POST /api/journal/:id/reverse`
- [x] `GET /api/admin/pos/ledgers` (CustomerReportController@index) → `GET /api/ledgers` (`balanceSide` for Laravel `balance_type`)
- [x] `GET /api/admin/pos/payables` (DailyPayReceivableController@payAble) → `GET /api/payables` (with ageing)
- [x] `GET /api/admin/pos/receivables` (DailyPayReceivableController@receivedAble) → `GET /api/receivables` (with ageing)
- [x] `GET /api/admin/pos/supplier-ledger-reports-download/{id}` (SupplierReportDownloadController@download) → `GET /api/contacts/:id/ledger/download`
- [x] `GET /api/admin/pos/supplier-ledger-reports/{id}` (SupplierReportController@supplierLedgerDetail) → `GET /api/contacts/:id/ledger`
- [x] `GET /api/admin/pos/transactions` (StatementController@transaction) → `GET /api/transactions`

### Tables (3)

- [x] `ledger_transactions` → dropped: payment allocations and entry lines replace it
- [x] `ledgers`: Pos/Ledger/Ledger → `payments` + `journal_entries` / `journal_lines`
- [x] `transactions`: Pos/Transaction/Transaction → `journal_lines` with a payment method (`GET /api/transactions`), `payment_allocations` to the documents

### Permissions (15)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `delete_payment_history` → `payments:delete` → replaced by `payments:void`
- [x] `download_customer_ledger_reports` → `ledgers:export` → `ledgers:export`
- [x] `receive_customer_payment` → `payments:receive` → `payments:receive`
- [x] `send_supplier_payment` → `payments:send` → `payments:send`
- [x] `view_credit_voucher` → `payments:read` → `payments:read`
- [x] `view_customer_ledger_reports` → `ledgers:read` → `ledgers:read`
- [x] `view_debit_voucher` → `payments:read` → `payments:read`
- [x] `view_expense_transactions` → `payments:read` → `payments:read` (the expense list itself in step 16)
- [x] `view_ledgers` → `ledgers:read` → `ledgers:read`
- [x] `view_payment_history` → `payments:read` → `payments:read`
- [x] `view_payments` → `payments:read` → `payments:read`
- [x] `view_purchase_return_transactions` → `payments:read` → `payments:read` (`GET /api/payments?documentType=`; screens in step 17)
- [x] `view_purchase_transactions` → `payments:read` → `payments:read` (`GET /api/payments?documentType=`; screens in step 17)
- [x] `view_sale_return_transactions` → `payments:read` → `payments:read` (`GET /api/payments?documentType=`; screens in step 19)
- [x] `view_sale_transactions` → `payments:read` → `payments:read` (`GET /api/payments?documentType=`; screens in step 18)

</details>
