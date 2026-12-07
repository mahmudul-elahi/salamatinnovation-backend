# Step 16: Income, expense, investment, directors, cash transfers

**Status:** ✅ Done (completed 2026-12-07) · **Depends on:** 15

## Goal
Expenses and other income with categories, director (owner) deposits and withdrawals, director balances per shop with a profile PDF, and cash transfers between shops.

## What exists
- **Module** `src/modules/finance/` (`prisma/schema/finance.prisma`, migration `20261207090000_income_expense_directors`): `DirectorBranch`, `MoneyEntry` (one table for expenses `EXP-`, other income `INC-`, director deposits and withdrawals), `MoneyEntryPayment`, `MoneyEntryAttachment`, `CashTransfer`. Pure rules in `money-entry-rules.ts`.
- **Accounts:** new system accounts `EXPENSES_PAYABLE` (`2300`) and `BRANCH_TRANSFERS` (`1500`); every category is an account under `5900` or `4900`.
- **API:** `/api/expenses`, `/api/incomes`, `/api/deposits`, `/api/withdrawals` (with attachments), `/api/expense-categories`, `/api/income-categories` (with logo), `/api/directors`, `/api/cash-transfers`; document kinds `expenses.voucher`, `director.profile`; lookups `expense-categories`, `income-categories`, and `directors` with a `branchId` filter. The endpoint list is in the main README.
- **Permissions:** `expenses|expense_categories|incomes|income_categories|deposits|withdrawals:read|write|delete`, `directors:read|write|delete|export`, `cash_transfers:read|write|approve|cancel|delete`. Audit entities `MoneyEntry`, `MoneyCategory`, `CashTransfer`.
- **Seed:** `prisma/seeds/finance.seed.ts` (demo only): categories, a director linked to Gulshan, one entry of each kind plus a due bill, a draft cash transfer.
- **Tests:** unit `test/unit/modules/finance/`, e2e `test/finance.e2e-spec.ts` (15 tests, with parallel payments and approvals).

## Decisions
These replace the design further down where they differ.
- **Laravel `incomes` are director withdrawals and `investments` are director deposits.** They are `/api/withdrawals` and `/api/deposits`, the names the frontend uses. `/api/incomes` is real other income (⭐ new).
- **Laravel income and investment categories were only a director and a shop.** `director_branches` (`PUT /api/directors/:id/branches`) replaces both. The link gives no sign-in access; deposits and withdrawals need it.
- **Automatic deposits and withdrawals are not rows.** A director's lists, totals and PDF read the standing lines on their current account; `documentId` is null for automatic ones. They change only with their source document.
- **Deposits and withdrawals need a payment method,** and not one of the director's own. A withdrawal can't be left due, so Laravel `income-payment` is dropped for them.
- **Expenses:** with a payment method they are paid, without one due. Due with a supplier is owed on *Payables* and can also be settled by supplier payments; due without one is owed on *Expenses payable* and paid by `POST /api/expenses/:id/payments`. Due income needs a customer.
- **Edits that change money reverse and repost, and deletes reverse, on the entry's own date** (Laravel changed the row in place), so a day's totals stay right. Refused (409) while a due entry has payments. Step 21 must refuse this for closed days.
- **Categories** can be deleted only while never used; otherwise they are closed.
- **A cash transfer** posts one entry in each branch through *Branch transfers*, so each branch's books balance. Payment methods default to the branch's only cash method, and are required when there are several.
- **Directors** are created with the user account rules (invitation, no password). Deleting one is refused while their balance is not 0 or they own an active payment method. `DELETE /api/users/:id` does not check this.
- **Not built:** a director's profile photo.

## Frontend screens
- [ ] Deposit and withdrawal forms: add a payment method.
- [ ] Cash transfer form: add from and to payment methods (works without them only where a branch has one cash method).
- [ ] Director create form: drop the password; link branches instead of categories.

## Laravel code to read
- `Pos/Expense/{ExpenseController, ExpenseCategoryController}.php`: `expenses` (`date, title, expense_category_id, amount, payment_method_id, note, status paid|due, tenant_id, created_by`), `expense-payment/{expense}` (pay a due expense later, `PurchasePaymentController@expensePayment`), `expenses/{expense}/voucher`, `expense-transactions`, `Filters/Landlord/Expense/ExpenseFilter.php`
- `Pos/Income/{IncomeController, IncomeCategoryController}.php`: `incomes` (`title, date, amount, note, status, user_id = director, income_category_id, tenant_id, contact_id, ledger_id`), `income-payment/{income}`, `Requests/Landlord/Income*`
- `Pos/Investent/{InvestmentController, InvestmentCategoryController}.php`: `investments` (`title, date, investment_category_id, user_id = director, amount, note, contact_id, ledger_id, expense_id`)
- Categories: `income_categories` and `investment_categories` each belong to a **director** (`director_id`); lookups `selected/category-directors/{category}`, `selected/withdrawal/category-directors/{category}`, `selected/income-categories`, `selected/investment-categories`, `selected/expense-categories`, `selected/directors`
- `Pos/Director/DirectorController.php`: directors are users with `role = 'director'` linked to shops. `statistics`: deposit = SUM(investments), withdraw = SUM(incomes), balance = deposit − withdraw. Also `deposits`, `withdrawals`, `shop-balances` (the same per shop), `profile-pdf` and `shop-balances/{tenant}/profile-pdf` (async: `GenerateDirectorProfilePdfJob`, `director-profile-pdf-status/{token}`, `director-profile-pdf-cleanup/{token}`, view `pdf/director-profile`)
- `Pos/CashTransfer/CashTransferController.php`: `cash_transfers` (`from_tenant_id, to_tenant_id, amount, reference_no, transfer_date, status draft|approved|cancelled, note, created_by, approved_by, cancelled_by`); approve or cancel only while draft; delete
- Rules found in code: an expense paid from a **director-owned payment method** creates an `Investment` (a director deposit, linked by `expense_id`, removed again when the expense is deleted or changed). A sale or customer payment into a director-owned method creates an `Income` (a director withdrawal; steps 15 and 18). An exchange payout from a director's method creates an `Investment`.

## Laravel behaviour to match
1. **Expenses:** CRUD, paid now or due (paid later through `expense-payment`), voucher print, expense transactions list, categories CRUD.
2. **Incomes** ("withdrawals" in the director screens): CRUD, categories per director, `income-payment`.
3. **Investments** ("deposits"): CRUD, categories per director.
4. **Directors:** CRUD (user with director role and shops), statistics, deposits list, withdrawals list, per-shop balances, profile PDF overall and per shop (async).
5. **Cash transfers** between shops: draft → approve/cancel; delete.
6. The **automatic director deposits and withdrawals** described above.

## NestJS design
All of these post through `PostingService` (step 15); no separate money tables.
```prisma
/// Director = User.kind DIRECTOR (step 06), with an equity account per director.
model DirectorBranch { directorId String  branchId String  @@id([directorId, branchId])  @@map("director_branches") }

/// Expense, other income, director deposit, director withdrawal: one document table.
model MoneyEntry {
  id              String         @id @default(uuid())
  number          String         @unique
  branchId        String
  kind            MoneyEntryKind /// EXPENSE, INCOME, DIRECTOR_DEPOSIT, DIRECTOR_WITHDRAWAL
  categoryAccountId String       /// expense/income category = child account; deposit/withdrawal = director equity
  directorId      String?
  contactId       String?
  title           String
  date            DateTime       @db.Date
  amount          Decimal        @db.Decimal(15, 4)
  paidAmount      Decimal        @db.Decimal(15, 4) @default(0)
  paymentStatus   DocPaymentStatus /// PAID, PARTIALLY_PAID, DUE (Laravel status paid|due)
  paymentMethodId String?
  note            String?
  attachmentFileId String?
  autoSourceType  String?        /// set when created automatically (sale, payment, expense)
  autoSourceId    String?
  journalEntryId  String?
  createdBy       String
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@index([branchId, kind, date])
  @@map("money_entries")
}
model CashTransfer { id String @id @default(uuid())  number String @unique  referenceNo String?  fromBranchId String  toBranchId String  fromPaymentMethodId String?  toPaymentMethodId String?  amount Decimal @db.Decimal(15, 4)  date DateTime @db.Date  status ApprovalStatus  note String?  createdBy String  approvedBy String?  cancelledBy String?  journalEntryId String?  createdAt DateTime @default(now())  updatedAt DateTime @updatedAt  @@map("cash_transfers") }
```
- **Posting rules:**
  - expense paid → Dr Expense category / Cr payment method;
  - expense due → Cr Payables-other, paid later;
  - expense paid from a director-owned method → Dr Expense / Cr Director current account (Laravel's automatic deposit);
  - director deposit → Dr payment method / Cr Director;
  - director withdrawal → Dr Director / Cr payment method;
  - approving a cash transfer → Dr destination / Cr source (nothing is posted while it is a draft).
- **Director balance** = credits − debits on the director's equity account. This gives the same figures as Laravel's deposit − withdraw, overall and per branch.
- ⭐ Laravel let staff create Income/Investment rows by hand **and** created them automatically. Automatic entries are marked `autoSourceType` and can't be edited by hand; editing the source document updates them.
- ⭐ Cash transfers record the from/to payment methods (Laravel only had shops), so cash per method stays right.
- Director profile PDF = `DocumentJob` kind `director.profile` with `{ directorId, branchId? }`.

| Endpoint | Permission | Laravel |
|---|---|---|
| `/api/expenses` CRUD, `POST /:id/payments`, `GET /:id/voucher` | `expenses:*`, `payments:send` | `pos/expenses*`, `expense-payment/{expense}`, `expenses/{expense}/voucher` |
| `/api/expense-categories` CRUD | `expense_categories:*` | `pos/expense-categories*` |
| `GET /api/expenses/transactions` | `expenses:read` | `expense-transactions` |
| `/api/incomes` CRUD, `POST /:id/payments` | `incomes:*` | `pos/incomes*`, `income-payment/{income}` |
| `/api/income-categories` CRUD (with `directorId`) | `income_categories:*` | `pos/income-categories*` |
| `/api/investments` CRUD (director deposits) | `investments:*` | `pos/investments*` |
| `/api/investment-categories` CRUD (with `directorId`) | `investment_categories:*` | `pos/investment-categories*` |
| `/api/directors` CRUD | `directors:*` | `landlord/directors*` |
| `GET /api/directors/:id/{statistics,deposits,withdrawals,branch-balances}` | `directors:read` | `statistics`, `deposits`, `withdrawals`, `shop-balances` |
| `POST /api/documents` kind `director.profile` | `directors:read` | `profile-pdf`, `shop-balances/{tenant}/profile-pdf`, `director-profile-pdf-status`, `director-profile-pdf-cleanup` |
| `/api/cash-transfers` list/create/get/delete, `POST /:id/approve`, `/cancel` | `cash_transfers:*` | `landlord/cash-transfers*` |
| Lookups `directors`, `category-directors/:categoryId`, `income-categories`, `investment-categories`, `expense-categories` | signed in | `selected/*` rows below |

### From step 15 (accounting)
- Post every money event with `PostingService.post(tx, { branchId, date, sourceType, sourceId, reference, memo, userId, lines })` inside the document's transaction (add the source type and its label to `ledger/journal-sources.ts`); undo with `PostingService.reverse()`. Never write journal lines directly. System accounts by key: `{ system: SystemAccount.RECEIVABLES }`; a payment method's money: `PostingService.moneyAccount(tx, method)` (a director's method gives the director's account).
- Lines on receivables, payables and the advance accounts carry `contactId`; money lines carry `paymentMethodId`. Take `lockContact(tx, contactId, branchId)` first whenever the document moves a contact's money, so it queues behind payments.
- `DocPaymentStatus` (`DUE`, `PARTIALLY_PAID`, `PAID`) already exists; `paymentStatusFor(total, paid)` gives it.
- Register due expenses with `SettlementRegistry` (`side: 'PAYABLE'`, `lockOpen`, `lock`, `setPaid`) so `POST /api/payments` can pay them, or pay one through its own route that allocates to it.
- Category accounts go under the `EXPENSES` (`5900`) and `OTHER_INCOME` (`4900`) groups; directors' current accounts exist under `DIRECTORS` (`3100`) via `directorAccountId()` in `ledger/chart.ts`. A payment into a director's method already posts to the director's account (no Income row needed for it).

## Tests
- Unit: each posting rule; director balance = deposits − withdrawals against Laravel fixtures.
- E2e: expense from a director's bKash → director balance goes up; deleting the expense reverses it; cash transfer posts nothing until approved; director profile PDF job finishes.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (54)

- [x] `POST /api/admin/landlord/advance-credit/store` (AdvanceCreditController@store) → covered by `POST /api/advances` (step 15)
- [x] `GET /api/admin/landlord/cash-transfers` (CashTransferController@index)
- [x] `POST /api/admin/landlord/cash-transfers` (CashTransferController@store)
- [x] `DELETE /api/admin/landlord/cash-transfers/{cashTransfer}` (CashTransferController@destroy)
- [x] `GET /api/admin/landlord/cash-transfers/{cashTransfer}` (CashTransferController@show)
- [x] `POST /api/admin/landlord/cash-transfers/{cashTransfer}/approve` (CashTransferController@approve)
- [x] `POST /api/admin/landlord/cash-transfers/{cashTransfer}/cancel` (CashTransferController@cancel)
- [x] `DELETE /api/admin/landlord/director-profile-pdf-cleanup/{token}` (DirectorController@pdfCleanup) → replaced by document jobs (step 09)
- [x] `GET /api/admin/landlord/director-profile-pdf-status/{token}` (DirectorController@pdfStatus) → replaced by document jobs (step 09)
- [x] `GET /api/admin/landlord/directors` (DirectorController@index)
- [x] `POST /api/admin/landlord/directors` (DirectorController@store)
- [x] `DELETE /api/admin/landlord/directors/{director}` (DirectorController@destroy)
- [x] `GET /api/admin/landlord/directors/{director}` (DirectorController@show)
- [x] `PUT|PATCH /api/admin/landlord/directors/{director}` (DirectorController@update)
- [x] `GET /api/admin/landlord/directors/{director}/deposits` (DirectorController@deposit)
- [x] `POST /api/admin/landlord/directors/{director}/profile-pdf` (DirectorController@generatePdf) → replaced by document `director.profile`
- [x] `GET /api/admin/landlord/directors/{director}/shop-balances` (DirectorController@shopBalances) → `GET /api/directors/:id/branch-balances`
- [x] `POST /api/admin/landlord/directors/{director}/shop-balances/{tenant}/profile-pdf` (DirectorController@generateShopPdf) → replaced by document `director.profile`
- [x] `GET /api/admin/landlord/directors/{director}/statistics` (DirectorController@statistics)
- [x] `GET /api/admin/landlord/directors/{director}/withdrawals` (DirectorController@withdrawals)
- [x] `GET /api/admin/pos/expense-categories` (ExpenseCategoryController@index)
- [x] `POST /api/admin/pos/expense-categories` (ExpenseCategoryController@store)
- [x] `DELETE /api/admin/pos/expense-categories/{expense_category}` (ExpenseCategoryController@destroy)
- [x] `GET /api/admin/pos/expense-categories/{expense_category}` (ExpenseCategoryController@show)
- [x] `PUT|PATCH /api/admin/pos/expense-categories/{expense_category}` (ExpenseCategoryController@update)
- [x] `POST /api/admin/pos/expense-payment/{expense}` (PurchasePaymentController@expensePayment)
- [x] `GET /api/admin/pos/expense-transactions` (TransactionController@expenseTransaction)
- [x] `GET /api/admin/pos/expenses` (ExpenseController@index)
- [x] `POST /api/admin/pos/expenses` (ExpenseController@store)
- [x] `DELETE /api/admin/pos/expenses/{expense}` (ExpenseController@destroy)
- [x] `GET /api/admin/pos/expenses/{expense}` (ExpenseController@show)
- [x] `PUT|PATCH /api/admin/pos/expenses/{expense}` (ExpenseController@update)
- [x] `GET /api/admin/pos/expenses/{expense}/voucher` (ExpenseController@voucherData)
- [x] `GET /api/admin/pos/income-categories` (IncomeCategoryController@index) → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `POST /api/admin/pos/income-categories` (IncomeCategoryController@store) → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `DELETE /api/admin/pos/income-categories/{income_category}` (IncomeCategoryController@destroy) → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `GET /api/admin/pos/income-categories/{income_category}` (IncomeCategoryController@show) → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `PUT|PATCH /api/admin/pos/income-categories/{income_category}` (IncomeCategoryController@update) → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `POST /api/admin/pos/income-payment/{income}` (PurchasePaymentController@incomePayment) → dropped: a withdrawal is paid when recorded
- [x] `GET /api/admin/pos/incomes` (IncomeController@index) → `/api/withdrawals`
- [x] `POST /api/admin/pos/incomes` (IncomeController@store) → `/api/withdrawals`
- [x] `DELETE /api/admin/pos/incomes/{income}` (IncomeController@destroy) → `/api/withdrawals`
- [x] `GET /api/admin/pos/incomes/{income}` (IncomeController@show) → `/api/withdrawals`
- [x] `PUT|PATCH /api/admin/pos/incomes/{income}` (IncomeController@update) → `/api/withdrawals`
- [x] `GET /api/admin/pos/investment-categories` (InvestmentCategoryController@index) → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `POST /api/admin/pos/investment-categories` (InvestmentCategoryController@store) → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `DELETE /api/admin/pos/investment-categories/{investment_category}` (InvestmentCategoryController@destroy) → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `GET /api/admin/pos/investment-categories/{investment_category}` (InvestmentCategoryController@show) → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `PUT|PATCH /api/admin/pos/investment-categories/{investment_category}` (InvestmentCategoryController@update) → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `GET /api/admin/pos/investments` (InvestmentController@index) → `/api/deposits`
- [x] `POST /api/admin/pos/investments` (InvestmentController@store) → `/api/deposits`
- [x] `DELETE /api/admin/pos/investments/{investment}` (InvestmentController@destroy) → `/api/deposits`
- [x] `GET /api/admin/pos/investments/{investment}` (InvestmentController@show) → `/api/deposits`
- [x] `PUT|PATCH /api/admin/pos/investments/{investment}` (InvestmentController@update) → `/api/deposits`

### Tables (8)

- [x] `advance_credits`: Tenant/Balance/AdvanceCredit → covered by `POST /api/advances` (step 15)
- [x] `cash_transfers`: Pos/CashTransfer/CashTransfer
- [x] `expense_categories`: Pos/Expense/ExpenseCategory → accounts under `5900`
- [x] `expenses`: Pos/Expense/Expense → `money_entries`
- [x] `income_categories`: Pos/Income/IncomeCategory → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `incomes`: Pos/Income/Income → withdrawals in `money_entries`
- [x] `investment_categories`: Pos/Investment/InvestmentCategory → replaced by `director_branches` (`PUT /api/directors/:id/branches`)
- [x] `investments`: Pos/Investment/Investment → deposits in `money_entries`

### Permissions (36)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `approve_cash_transfers` → `cash_transfers:approve`
- [x] `cancel_cash_transfers` → `cash_transfers:cancel`
- [x] `create_cash_transfers` → `cash_transfers:write`
- [x] `create_directors` → `directors:write`
- [x] `create_expense_categories` → `expense_categories:write`
- [x] `create_expenses` → `expenses:write`
- [x] `create_income_categories` → `income_categories:write` → replaced by `directors:write` and `PUT /api/directors/:id/branches`
- [x] `create_income_payment` → `incomes:write` → dropped: a withdrawal is paid when recorded
- [x] `create_incomes` → `incomes:write` → `withdrawals:write`
- [x] `create_investment_categories` → `investment_categories:write` → replaced by `directors:write` and `PUT /api/directors/:id/branches`
- [x] `create_investments` → `investments:write` → `deposits:write`
- [x] `delete_cash_transfers` → `cash_transfers:delete`
- [x] `delete_expense_categories` → `expense_categories:delete`
- [x] `delete_expenses` → `expenses:delete`
- [x] `delete_income_categories` → `income_categories:delete` → replaced by `directors:write` and `PUT /api/directors/:id/branches`
- [x] `delete_incomes` → `incomes:delete` → `withdrawals:delete`
- [x] `delete_investment_categories` → `investment_categories:delete` → replaced by `directors:write` and `PUT /api/directors/:id/branches`
- [x] `delete_investments` → `investments:delete` → `deposits:delete`
- [x] `generate_director_profile_pdf` → `directors:export`
- [x] `generate_director_shop_profile_pdf` → `directors:export`
- [x] `update_directors` → `directors:write`
- [x] `update_expense_categories` → `expense_categories:write`
- [x] `update_expenses` → `expenses:write`
- [x] `update_income_categories` → `income_categories:write` → replaced by `directors:write` and `PUT /api/directors/:id/branches`
- [x] `update_incomes` → `incomes:write` → `withdrawals:write`
- [x] `update_investment_categories` → `investment_categories:write` → replaced by `directors:write` and `PUT /api/directors/:id/branches`
- [x] `update_investments` → `investments:write` → `deposits:write`
- [x] `view_cash_transfers` → `cash_transfers:read`
- [x] `view_directors` → `directors:read`
- [x] `view_expense_categories` → `expense_categories:read`
- [x] `view_expense_voucher` → `expenses:read`
- [x] `view_expenses` → `expenses:read`
- [x] `view_income_categories` → `income_categories:read` → replaced by `directors:read`
- [x] `view_incomes` → `incomes:read` → `withdrawals:read`
- [x] `view_investment_categories` → `investment_categories:read` → replaced by `directors:read`
- [x] `view_investments` → `investments:read` → `deposits:read`

</details>
