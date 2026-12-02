# Step 15: Accounting core: ledger, transactions, payments, advances

**Status:** ⬜ · **Depends on:** 07, 11

## Goal
Record every payment in and out, know each customer's and supplier's balance, collect dues, pay suppliers, handle advances, print vouchers and ledgers, and list receivables and payables.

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

- [ ] Payment numbers: the frontend numbers payments `PAY-3595`, continuing after the highest number of any payment. Laravel uses `PMT-` (and the sale/purchase prefixes for invoice payments). Keep Laravel's prefixes for migrated and new records (step 07); the frontend shows what the API returns.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (15)

- [ ] `GET /api/admin/landlord/credit-vouchers/{ledger}` (PaymentHistoryController@creditVoucher)
- [ ] `POST /api/admin/landlord/customers-payment` (CustomerPaymentController@store)
- [ ] `GET /api/admin/landlord/debit-vouchers/{ledger}` (PaymentHistoryController@debitVoucher)
- [ ] `GET /api/admin/landlord/payment-history` (PaymentHistoryController@index)
- [ ] `DELETE /api/admin/landlord/payment-history/{ledgerId}` (PaymentHistoryController@delete)
- [ ] `GET /api/admin/landlord/payments` (CustomerPaymentController@index)
- [ ] `GET /api/admin/pos/customer-ledger-reports-download/{contactId}` (CustomerReportDownloadController@download)
- [ ] `GET /api/admin/pos/customer-ledger-reports/{contactId}` (CustomerReportController@ledgerReport)
- [ ] `DELETE /api/admin/pos/ledger-reports/{ledgerId}` (CustomerReportController@delete)
- [ ] `GET /api/admin/pos/ledgers` (CustomerReportController@index)
- [ ] `GET /api/admin/pos/payables` (DailyPayReceivableController@payAble)
- [ ] `GET /api/admin/pos/receivables` (DailyPayReceivableController@receivedAble)
- [ ] `GET /api/admin/pos/supplier-ledger-reports-download/{id}` (SupplierReportDownloadController@download)
- [ ] `GET /api/admin/pos/supplier-ledger-reports/{id}` (SupplierReportController@supplierLedgerDetail)
- [ ] `GET /api/admin/pos/transactions` (StatementController@transaction)

### Tables (3)

- [ ] `ledger_transactions`
- [ ] `ledgers`: Pos/Ledger/Ledger
- [ ] `transactions`: Pos/Transaction/Transaction

### Permissions (15)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `delete_payment_history` → `payments:delete`
- [ ] `download_customer_ledger_reports` → `ledgers:export`
- [ ] `receive_customer_payment` → `payments:receive`
- [ ] `send_supplier_payment` → `payments:send`
- [ ] `view_credit_voucher` → `payments:read`
- [ ] `view_customer_ledger_reports` → `ledgers:read`
- [ ] `view_debit_voucher` → `payments:read`
- [ ] `view_expense_transactions` → `payments:read`
- [ ] `view_ledgers` → `ledgers:read`
- [ ] `view_payment_history` → `payments:read`
- [ ] `view_payments` → `payments:read`
- [ ] `view_purchase_return_transactions` → `payments:read`
- [ ] `view_purchase_transactions` → `payments:read`
- [ ] `view_sale_return_transactions` → `payments:read`
- [ ] `view_sale_transactions` → `payments:read`

</details>
