# Step 20: Reports and statements

**Status:** ✅ Done (completed 2026-12-08; parity check of a real month in step 30) · **Depends on:** 19 (and 14–17)

## Goal
Every report and statement screen of the Laravel app, with the same filters and totals, plus PDF and Excel downloads.

## What exists
- **Module** `src/modules/reports/` (no tables): 18 `ReportDefinition`s in `definitions/`, run by `ReportsService`; `ReportDocuments` makes the files (kinds `reports` and `statements`). Endpoints and keys are in the main README.
- **Permissions:** `reports:read|export`, `statements:read|export`, each with the read permission of the records shown.
- **Tests:** unit `test/unit/modules/reports/`, e2e `test/reports.e2e-spec.ts` (opens every report with every sort column and filter, and compares the money reports with the accounts).

## Decisions
These replace the design further down where they differ.
- **Statements** are today's rows of a report, as on Laravel's screens. Laravel's expense statement PDF ignored that and printed every date.
- **One endpoint for files:** `POST /api/documents`; there is no `/reports/:key/export`. An all-branches PDF is allowed (Laravel asked for a warehouse first).
- **Sales:** items leave out trade-ins. A sale that ended below 0 (trade-in worth more) counts as money paid out.
- **Paid amounts** come from the document, so advances used and returns deducted count. Laravel added up its transactions.
- **Sales by product, brand, category** have dates and filters now, list only what was sold, and leave out trade-ins. Care plans are not in their totals.
- **`stock`** lists serial units by the purchase they last came in on, as Laravel. A unit counts in the branch it is in now, or was sold from. Goods without serials, and units that never had a purchase, are only in `stock-levels`.
- **`stock-levels`** (Laravel `closing-statements`) has a row per branch and variant, goods without serials included. Laravel's date filter on it meant "product last edited" and is dropped.
- **Suppliers' detail pages:** `purchases` and `purchase-returns` with `supplierId`; their payments are `GET /api/purchases/transactions` and `/api/purchase-returns/transactions`.
- **New:** `balances` (opening, in, out, closing per payment method), for the frontend's bank reports.

## Laravel code to read
- Report controllers `Pos/Report/*`: `SalesReportController`, `SaleReturnReportController`, `PurchaseReportController`, `PurchaseReturnReportController`, `StockReportController` (`index`, `saleByProduct`), `StockTransferReportController`, `DamageProductReportController`, `CashTransferReportController`, `ExpenseReportController` (async PDF), `DepositReportController`, `WithdrawalReportController`, `TransactionReportController`, `BrandSaleReportController`, `CategorySaleReportController`, `SupplierReportController` (`index`, `supplierDetails`, `supplierPurchases`, `supplierPurchaseReturns`, `purchaseTransactionBySupplier`, `purchaseReturnTransaction`), `CustomerReportController`
- Statement controllers `Pos/Statement/*`: `SaleStatementController`, `SaleReturnStatementController`, `PurchaseStatementController`, `PurchaseReturnStatementController`, `ExpenseStatementController` (`EXP-{id}`), `DepositStatementController` (`INV-{id}`), `WithdrawalStatementController` (`WTH-{id}`), `StatementController` (`transaction`, `transactionStatementPdf`), `StatementPDFController` (stock report and stock statement PDFs, async)
- `Services/Pos/Report/Stock/StockReportService.php`; filters `Filters/Pos/Report/*` (`SalesReportFilter`, `PurchaseReportFilter`, `StockReportFilter`, `StockTransferReportFilter`, `CashTransferReportFilter`, `DamageProductReportFilter`, `DepositReportFilter`, `IncomeFilter`, `SupplierReportFilter`, `ProfitLossFilter`, `ReportNameFilter`), `Helpers/Traits/DateRangeHelper.php`
- Jobs: `GenerateExpenseReportPdfJob`, `GenerateStockReportPdfJob`, `GenerateStockStatementPdfJob`
- Views: every `pdf/*-report` and `pdf/*-statement` template (list in step 09)

## Report catalog (1:1)
| Key | Laravel | Filters |
|---|---|---|
| `sales` | `sale-reports` (+ pdf) | date range, shop, customer, seller, payment method, status |
| `sales-by-product` | `sale-by-product-reports` | date, shop, category, brand, product |
| `sales-by-brand`, `sales-by-category` | `brand-sale-reports`, `category-sale-reports` | date, shop |
| `sale-returns` | `sale-return-reports` (+ pdf) | date, shop, customer |
| `purchases`, `purchase-returns` | `purchase-reports`, `purchase-return-reports` (+ pdf) | date, shop, supplier, status |
| `stock` | `stock-reports` (+ async pdf) | shop, category, brand, product, stock status |
| `stock-transfers` | `stock-transfer-reports` (+ pdf) | date, from/to shop, status |
| `damages` | `damage-product-reports` (+ pdf) | date, shop, status |
| `cash-transfers` | `cash-transfer-reports` (+ pdf) | date, from/to shop, status |
| `expenses` | `expense-reports` (+ async pdf) | date, shop, category, status |
| `deposits`, `withdrawals` | `deposit-reports`, `withdrawal-reports` (+ pdf) | date, shop, director, category |
| `transactions` | `transaction-report-pdf`, `pos/transactions` | date, shop, payment method, type |
| `suppliers` | `supplier-reports`, `supplier-reports/{id}`, `supplier-purchase-reports/{id}`, `supplier-purchase-return-reports/{id}`, `supplier-purchase-transaction-reports/{id}`, `supplier-purchase-return-transaction-reports/{id}` | supplier, date |
| Statements: `statement.sales`, `.sale-returns`, `.purchases`, `.purchase-returns`, `.expenses`, `.deposits`, `.withdrawals`, `.stock` | `*-statements` (+ `*-statement-pdf`, stock async) | date range, shop; statements show document-level rows with running totals |

## NestJS design
- ⭐ **One report framework** (`src/modules/reports/`). Each report is a class:
  - `key`, `permission`, a Zod `params` schema (filters);
  - `columns` (with types for Excel/PDF);
  - `rows(params, scope)` as an async iterator (streams large reports);
  - `totals(params, scope)`.
  The same class serves JSON (paginated), Excel and PDF (through `DocumentJob`, step 09).
- Reports read the step 14 and 15 ledgers (stock movements and journal lines) plus the document tables. Stock and money reports therefore always agree.
- Date ranges use the branch time zone (`common/date-range.ts`, a port of `DateRangeHelper`: today, yesterday, this week, last week, this month, last month, this year, custom).
- Branch scope applies to every report; `branches:access_all` users can pick "all branches".
- Statement numbers keep Laravel's display prefixes (`EXP-`, `INV-`, `WTH-`) so printed statements look the same.

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET /api/reports` (catalog of keys, filters, formats the user may use) | signed in | — |
| `GET /api/reports/:key?…filters&page=` | the report's permission (see [permissions](coverage/permissions.md): `reports`, `report_downloads`, `closing_statements` groups) | every `*-reports` / `*-statements` GET |
| `POST /api/reports/:key/export` `{ format: pdf\|xlsx, params }` → document job | the report's export permission | every `*-pdf`, `*-pdf-status`, `*-pdf-cleanup` |

### From step 14 (inventory)
- The money columns of Laravel `purchase-stocks` (deposits, expenses, profit) belong here; `GET /api/stock` and `/stock/summary` give counts, cost value and MRP value.
- Costs: `stock_movements.value` is the change of stock value (sum = `stock_levels.value`); the cost of goods sold is what `InventoryLedger.post()` returns per line, to be stored on sale lines in step 18.

### From step 16 (finance)
- Expense and income reports: `money_entries` where `deletedAt` is null, or the category accounts under `5900` / `4900`. *Branch transfers* (`1500`) is 0 across all branches together.

### From step 17 (purchases)
- Purchase reports: `purchases` and `purchase_returns` where `deletedAt` is null. `landedCost` is the line's cost with its share of discount, tax and shipping; unrecorded purchases have no supplier.
- Compare stock value with the Inventory account: stock adjustments and transfers don't post to the journal, and undoing a quantity purchase can leave a small difference (step 17, Known limit).

### From step 18 (sales)
- Sale reports: `sales` where `deletedAt` is null. `subTotal` is after line discounts and before care, tax, shipping and extra charge; leave out `TRADE_IN` lines, which are also `EXCHANGE` purchases. `grandTotal` and the trade-in: turnover is `grandTotal + tradeInTotal`.

### From step 19 (returns, warranty)
- Sale returns: `sale_returns` where `deletedAt` is null; `SaleReturnItem.cost` is what went back into stock (0 for faulty goods). `SaleReturnSettlement` rows with a `saleId` are deductions, not money.

## Tests
- Unit: each report's query on a small fixture set, with expected totals.
- Parity: for one real migrated month (step 30), sales, purchases, stock, expense, deposit and withdrawal reports match Laravel's totals per shop.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (53)

- [x] `GET /api/admin/pos/brand-sale-reports` (BrandSaleReportController@index)
- [x] `POST /api/admin/pos/cash-transfer-report-pdf` (CashTransferReportController@pdf)
- [x] `GET /api/admin/pos/cash-transfer-reports` (CashTransferReportController@index)
- [x] `GET /api/admin/pos/category-sale-reports` (CategorySaleReportController@index)
- [x] `POST /api/admin/pos/damage-product-report-pdf` (DamageProductReportController@pdf)
- [x] `GET /api/admin/pos/damage-product-reports` (DamageProductReportController@index)
- [x] `POST /api/admin/pos/deposit-report-pdf` (DepositReportController@depositReportPdf)
- [x] `GET /api/admin/pos/deposit-reports` (DepositReportController@index)
- [x] `POST /api/admin/pos/deposit-statement-pdf` (DepositStatementController@depositStatementPdf)
- [x] `GET /api/admin/pos/deposit-statements` (DepositStatementController@index)
- [x] `POST /api/admin/pos/expense-report-pdf` (ExpenseReportController@expenseReportPdf)
- [x] `DELETE /api/admin/pos/expense-report-pdf-cleanup/{token}` (ExpenseReportController@expenseReportPdfCleanup)
- [x] `GET /api/admin/pos/expense-report-pdf-status/{token}` (ExpenseReportController@expenseReportPdfStatus)
- [x] `GET /api/admin/pos/expense-reports` (ExpenseReportController@index)
- [x] `POST /api/admin/pos/expense-statement-pdf` (ExpenseStatementController@expenseStatementPdf)
- [x] `GET /api/admin/pos/expense-statements` (ExpenseStatementController@index)
- [x] `POST /api/admin/pos/purchase-report-pdf` (PurchaseReportController@purchaseReportPdf)
- [x] `GET /api/admin/pos/purchase-reports` (PurchaseReportController@index)
- [x] `POST /api/admin/pos/purchase-return-report-pdf` (PurchaseReturnReportController@purchaseReturnReportPdf)
- [x] `GET /api/admin/pos/purchase-return-reports` (PurchaseReturnReportController@index)
- [x] `POST /api/admin/pos/purchase-return-statement-pdf` (PurchaseReturnStatementController@purchaseReturnStatementPdf)
- [x] `GET /api/admin/pos/purchase-return-statements` (PurchaseReturnStatementController@index)
- [x] `POST /api/admin/pos/purchase-statement-pdf` (PurchaseStatementController@purchaseStatementPdf)
- [x] `GET /api/admin/pos/purchase-statements` (PurchaseStatementController@index)
- [x] `GET /api/admin/pos/sale-by-product-reports` (StockReportController@saleByProduct)
- [x] `POST /api/admin/pos/sale-report-pdf` (SalesReportController@saleReportPdf)
- [x] `GET /api/admin/pos/sale-reports` (SalesReportController@index)
- [x] `POST /api/admin/pos/sale-return-report-pdf` (SaleReturnReportController@saleReturnReportPdf)
- [x] `GET /api/admin/pos/sale-return-reports` (SaleReturnReportController@index)
- [x] `POST /api/admin/pos/sale-return-statement-pdf` (SaleReturnStatementController@saleReturnStatementPdf)
- [x] `GET /api/admin/pos/sale-return-statements` (SaleReturnStatementController@index)
- [x] `POST /api/admin/pos/sale-statement-pdf` (SaleStatementController@saleStatementPdf)
- [x] `GET /api/admin/pos/sale-statements` (SaleStatementController@index)
- [x] `POST /api/admin/pos/stock-report-pdf` (StatementPDFController@stockReportPdf)
- [x] `DELETE /api/admin/pos/stock-report-pdf-cleanup/{token}` (StatementPDFController@stockReportPdfCleanup)
- [x] `GET /api/admin/pos/stock-report-pdf-status/{token}` (StatementPDFController@stockReportPdfStatus)
- [x] `GET /api/admin/pos/stock-reports` (StockReportController@index)
- [x] `POST /api/admin/pos/stock-statement-pdf` (StatementPDFController@stockStatementPdf)
- [x] `DELETE /api/admin/pos/stock-statement-pdf-cleanup/{token}` (StatementPDFController@stockStatementPdfCleanup)
- [x] `GET /api/admin/pos/stock-statement-pdf-status/{token}` (StatementPDFController@stockStatementPdfStatus)
- [x] `POST /api/admin/pos/stock-transfer-report-pdf` (StockTransferReportController@pdf)
- [x] `GET /api/admin/pos/stock-transfer-reports` (StockTransferReportController@index)
- [x] `GET /api/admin/pos/supplier-purchase-reports/{id}` (SupplierReportController@supplierPurchases)
- [x] `GET /api/admin/pos/supplier-purchase-return-reports/{id}` (SupplierReportController@supplierPurchaseReturns)
- [x] `GET /api/admin/pos/supplier-purchase-return-transaction-reports/{id}` (SupplierReportController@purchaseReturnTransactionBySupplier)
- [x] `GET /api/admin/pos/supplier-purchase-transaction-reports/{id}` (SupplierReportController@purchaseTransactionBySupplier)
- [x] `GET /api/admin/pos/supplier-reports` (SupplierReportController@index)
- [x] `GET /api/admin/pos/supplier-reports/{id}` (SupplierReportController@supplierDetails)
- [x] `POST /api/admin/pos/transaction-report-pdf` (StatementController@transactionStatementPdf)
- [x] `POST /api/admin/pos/withdrawal-report-pdf` (WithdrawalReportController@withdrawalReportPdf)
- [x] `GET /api/admin/pos/withdrawal-reports` (WithdrawalReportController@index)
- [x] `POST /api/admin/pos/withdrawal-statement-pdf` (WithdrawalStatementController@withdrawalStatementPdf)
- [x] `GET /api/admin/pos/withdrawal-statements` (WithdrawalStatementController@index)

### Permissions (40)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `download_deposit_report_pdf` → `reports:export`
- [x] `download_expense_report_pdf` → `reports:export`
- [x] `download_purchase_report_pdf` → `reports:export`
- [x] `download_purchase_return_report_pdf` → `reports:export`
- [x] `download_sale_report_pdf` → `reports:export`
- [x] `download_sale_return_report_pdf` → `reports:export`
- [x] `download_stock_report_pdf` → `reports:export`
- [x] `download_transaction_report_pdf` → `reports:export`
- [x] `download_withdrawal_report_pdf` → `reports:export`
- [x] `generate_deposit_statement_pdf` → `statements:export`
- [x] `generate_expense_statement_pdf` → `statements:export`
- [x] `generate_purchase_return_statement_pdf` → `statements:export`
- [x] `generate_purchase_statement_pdf` → `statements:export`
- [x] `generate_sale_return_statement_pdf` → `statements:export`
- [x] `generate_sale_statement_pdf` → `statements:export`
- [x] `generate_stock_statement_pdf` → `statements:export`
- [x] `generate_withdrawal_statement_pdf` → `statements:export`
- [x] `pdf_cash_transfer_reports` → `reports:export`
- [x] `pdf_damage_product_reports` → `reports:export`
- [x] `pdf_stock_transfer_reports` → `reports:export`
- [x] `view_cash_transfer_reports` → `reports:read`
- [x] `view_damage_product_reports` → `reports:read`
- [x] `view_deposit_reports` → `reports:read`
- [x] `view_deposit_statements` → `statements:read`
- [x] `view_expense_reports` → `reports:read`
- [x] `view_expense_statements` → `statements:read`
- [x] `view_purchase_reports` → `reports:read`
- [x] `view_purchase_return_reports` → `reports:read`
- [x] `view_purchase_return_statements` → `statements:read`
- [x] `view_purchase_statements` → `statements:read`
- [x] `view_sale_reports` → `reports:read`
- [x] `view_sale_return_reports` → `reports:read`
- [x] `view_sale_return_statements` → `statements:read`
- [x] `view_sale_statements` → `statements:read`
- [x] `view_stock_reports` → `reports:read`
- [x] `view_stock_statements` → `statements:read`
- [x] `view_stock_transfer_reports` → `reports:read`
- [x] `view_transaction_reports` → `reports:read`
- [x] `view_withdrawal_reports` → `reports:read`
- [x] `view_withdrawal_statements` → `statements:read`

</details>
