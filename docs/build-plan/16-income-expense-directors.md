# Step 16: Income, expense, investment, directors, cash transfers

**Status:** ⬜ · **Depends on:** 15

## Goal
Expenses and other income with categories, director (owner) deposits and withdrawals, director balances per shop with a profile PDF, and cash transfers between shops.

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

- [ ] `POST /api/admin/landlord/advance-credit/store` (AdvanceCreditController@store)
- [ ] `GET /api/admin/landlord/cash-transfers` (CashTransferController@index)
- [ ] `POST /api/admin/landlord/cash-transfers` (CashTransferController@store)
- [ ] `DELETE /api/admin/landlord/cash-transfers/{cashTransfer}` (CashTransferController@destroy)
- [ ] `GET /api/admin/landlord/cash-transfers/{cashTransfer}` (CashTransferController@show)
- [ ] `POST /api/admin/landlord/cash-transfers/{cashTransfer}/approve` (CashTransferController@approve)
- [ ] `POST /api/admin/landlord/cash-transfers/{cashTransfer}/cancel` (CashTransferController@cancel)
- [ ] `DELETE /api/admin/landlord/director-profile-pdf-cleanup/{token}` (DirectorController@pdfCleanup)
- [ ] `GET /api/admin/landlord/director-profile-pdf-status/{token}` (DirectorController@pdfStatus)
- [ ] `GET /api/admin/landlord/directors` (DirectorController@index)
- [ ] `POST /api/admin/landlord/directors` (DirectorController@store)
- [ ] `DELETE /api/admin/landlord/directors/{director}` (DirectorController@destroy)
- [ ] `GET /api/admin/landlord/directors/{director}` (DirectorController@show)
- [ ] `PUT|PATCH /api/admin/landlord/directors/{director}` (DirectorController@update)
- [ ] `GET /api/admin/landlord/directors/{director}/deposits` (DirectorController@deposit)
- [ ] `POST /api/admin/landlord/directors/{director}/profile-pdf` (DirectorController@generatePdf)
- [ ] `GET /api/admin/landlord/directors/{director}/shop-balances` (DirectorController@shopBalances)
- [ ] `POST /api/admin/landlord/directors/{director}/shop-balances/{tenant}/profile-pdf` (DirectorController@generateShopPdf)
- [ ] `GET /api/admin/landlord/directors/{director}/statistics` (DirectorController@statistics)
- [ ] `GET /api/admin/landlord/directors/{director}/withdrawals` (DirectorController@withdrawals)
- [ ] `GET /api/admin/pos/expense-categories` (ExpenseCategoryController@index)
- [ ] `POST /api/admin/pos/expense-categories` (ExpenseCategoryController@store)
- [ ] `DELETE /api/admin/pos/expense-categories/{expense_category}` (ExpenseCategoryController@destroy)
- [ ] `GET /api/admin/pos/expense-categories/{expense_category}` (ExpenseCategoryController@show)
- [ ] `PUT|PATCH /api/admin/pos/expense-categories/{expense_category}` (ExpenseCategoryController@update)
- [ ] `POST /api/admin/pos/expense-payment/{expense}` (PurchasePaymentController@expensePayment)
- [ ] `GET /api/admin/pos/expense-transactions` (TransactionController@expenseTransaction)
- [ ] `GET /api/admin/pos/expenses` (ExpenseController@index)
- [ ] `POST /api/admin/pos/expenses` (ExpenseController@store)
- [ ] `DELETE /api/admin/pos/expenses/{expense}` (ExpenseController@destroy)
- [ ] `GET /api/admin/pos/expenses/{expense}` (ExpenseController@show)
- [ ] `PUT|PATCH /api/admin/pos/expenses/{expense}` (ExpenseController@update)
- [ ] `GET /api/admin/pos/expenses/{expense}/voucher` (ExpenseController@voucherData)
- [ ] `GET /api/admin/pos/income-categories` (IncomeCategoryController@index)
- [ ] `POST /api/admin/pos/income-categories` (IncomeCategoryController@store)
- [ ] `DELETE /api/admin/pos/income-categories/{income_category}` (IncomeCategoryController@destroy)
- [ ] `GET /api/admin/pos/income-categories/{income_category}` (IncomeCategoryController@show)
- [ ] `PUT|PATCH /api/admin/pos/income-categories/{income_category}` (IncomeCategoryController@update)
- [ ] `POST /api/admin/pos/income-payment/{income}` (PurchasePaymentController@incomePayment)
- [ ] `GET /api/admin/pos/incomes` (IncomeController@index)
- [ ] `POST /api/admin/pos/incomes` (IncomeController@store)
- [ ] `DELETE /api/admin/pos/incomes/{income}` (IncomeController@destroy)
- [ ] `GET /api/admin/pos/incomes/{income}` (IncomeController@show)
- [ ] `PUT|PATCH /api/admin/pos/incomes/{income}` (IncomeController@update)
- [ ] `GET /api/admin/pos/investment-categories` (InvestmentCategoryController@index)
- [ ] `POST /api/admin/pos/investment-categories` (InvestmentCategoryController@store)
- [ ] `DELETE /api/admin/pos/investment-categories/{investment_category}` (InvestmentCategoryController@destroy)
- [ ] `GET /api/admin/pos/investment-categories/{investment_category}` (InvestmentCategoryController@show)
- [ ] `PUT|PATCH /api/admin/pos/investment-categories/{investment_category}` (InvestmentCategoryController@update)
- [ ] `GET /api/admin/pos/investments` (InvestmentController@index)
- [ ] `POST /api/admin/pos/investments` (InvestmentController@store)
- [ ] `DELETE /api/admin/pos/investments/{investment}` (InvestmentController@destroy)
- [ ] `GET /api/admin/pos/investments/{investment}` (InvestmentController@show)
- [ ] `PUT|PATCH /api/admin/pos/investments/{investment}` (InvestmentController@update)

### Tables (8)

- [ ] `advance_credits`: Tenant/Balance/AdvanceCredit
- [ ] `cash_transfers`: Pos/CashTransfer/CashTransfer
- [ ] `expense_categories`: Pos/Expense/ExpenseCategory
- [ ] `expenses`: Pos/Expense/Expense
- [ ] `income_categories`: Pos/Income/IncomeCategory
- [ ] `incomes`: Pos/Income/Income
- [ ] `investment_categories`: Pos/Investment/InvestmentCategory
- [ ] `investments`: Pos/Investment/Investment

### Permissions (36)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `approve_cash_transfers` → `cash_transfers:approve`
- [ ] `cancel_cash_transfers` → `cash_transfers:cancel`
- [ ] `create_cash_transfers` → `cash_transfers:write`
- [ ] `create_directors` → `directors:write`
- [ ] `create_expense_categories` → `expense_categories:write`
- [ ] `create_expenses` → `expenses:write`
- [ ] `create_income_categories` → `income_categories:write`
- [ ] `create_income_payment` → `incomes:write`
- [ ] `create_incomes` → `incomes:write`
- [ ] `create_investment_categories` → `investment_categories:write`
- [ ] `create_investments` → `investments:write`
- [ ] `delete_cash_transfers` → `cash_transfers:delete`
- [ ] `delete_expense_categories` → `expense_categories:delete`
- [ ] `delete_expenses` → `expenses:delete`
- [ ] `delete_income_categories` → `income_categories:delete`
- [ ] `delete_incomes` → `incomes:delete`
- [ ] `delete_investment_categories` → `investment_categories:delete`
- [ ] `delete_investments` → `investments:delete`
- [ ] `generate_director_profile_pdf` → `directors:export`
- [ ] `generate_director_shop_profile_pdf` → `directors:export`
- [ ] `update_directors` → `directors:write`
- [ ] `update_expense_categories` → `expense_categories:write`
- [ ] `update_expenses` → `expenses:write`
- [ ] `update_income_categories` → `income_categories:write`
- [ ] `update_incomes` → `incomes:write`
- [ ] `update_investment_categories` → `investment_categories:write`
- [ ] `update_investments` → `investments:write`
- [ ] `view_cash_transfers` → `cash_transfers:read`
- [ ] `view_directors` → `directors:read`
- [ ] `view_expense_categories` → `expense_categories:read`
- [ ] `view_expense_voucher` → `expenses:read`
- [ ] `view_expenses` → `expenses:read`
- [ ] `view_income_categories` → `income_categories:read`
- [ ] `view_incomes` → `incomes:read`
- [ ] `view_investment_categories` → `investment_categories:read`
- [ ] `view_investments` → `investments:read`

</details>
