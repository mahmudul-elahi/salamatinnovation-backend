# Step 20: Reports and statements

**Status:** ⬜ · **Depends on:** 19 (and 14–17)

## Goal
Every report and statement screen of the Laravel app, with the same filters and totals, plus PDF and Excel downloads.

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

- [ ] `GET /api/admin/pos/brand-sale-reports` (BrandSaleReportController@index)
- [ ] `POST /api/admin/pos/cash-transfer-report-pdf` (CashTransferReportController@pdf)
- [ ] `GET /api/admin/pos/cash-transfer-reports` (CashTransferReportController@index)
- [ ] `GET /api/admin/pos/category-sale-reports` (CategorySaleReportController@index)
- [ ] `POST /api/admin/pos/damage-product-report-pdf` (DamageProductReportController@pdf)
- [ ] `GET /api/admin/pos/damage-product-reports` (DamageProductReportController@index)
- [ ] `POST /api/admin/pos/deposit-report-pdf` (DepositReportController@depositReportPdf)
- [ ] `GET /api/admin/pos/deposit-reports` (DepositReportController@index)
- [ ] `POST /api/admin/pos/deposit-statement-pdf` (DepositStatementController@depositStatementPdf)
- [ ] `GET /api/admin/pos/deposit-statements` (DepositStatementController@index)
- [ ] `POST /api/admin/pos/expense-report-pdf` (ExpenseReportController@expenseReportPdf)
- [ ] `DELETE /api/admin/pos/expense-report-pdf-cleanup/{token}` (ExpenseReportController@expenseReportPdfCleanup)
- [ ] `GET /api/admin/pos/expense-report-pdf-status/{token}` (ExpenseReportController@expenseReportPdfStatus)
- [ ] `GET /api/admin/pos/expense-reports` (ExpenseReportController@index)
- [ ] `POST /api/admin/pos/expense-statement-pdf` (ExpenseStatementController@expenseStatementPdf)
- [ ] `GET /api/admin/pos/expense-statements` (ExpenseStatementController@index)
- [ ] `POST /api/admin/pos/purchase-report-pdf` (PurchaseReportController@purchaseReportPdf)
- [ ] `GET /api/admin/pos/purchase-reports` (PurchaseReportController@index)
- [ ] `POST /api/admin/pos/purchase-return-report-pdf` (PurchaseReturnReportController@purchaseReturnReportPdf)
- [ ] `GET /api/admin/pos/purchase-return-reports` (PurchaseReturnReportController@index)
- [ ] `POST /api/admin/pos/purchase-return-statement-pdf` (PurchaseReturnStatementController@purchaseReturnStatementPdf)
- [ ] `GET /api/admin/pos/purchase-return-statements` (PurchaseReturnStatementController@index)
- [ ] `POST /api/admin/pos/purchase-statement-pdf` (PurchaseStatementController@purchaseStatementPdf)
- [ ] `GET /api/admin/pos/purchase-statements` (PurchaseStatementController@index)
- [ ] `GET /api/admin/pos/sale-by-product-reports` (StockReportController@saleByProduct)
- [ ] `POST /api/admin/pos/sale-report-pdf` (SalesReportController@saleReportPdf)
- [ ] `GET /api/admin/pos/sale-reports` (SalesReportController@index)
- [ ] `POST /api/admin/pos/sale-return-report-pdf` (SaleReturnReportController@saleReturnReportPdf)
- [ ] `GET /api/admin/pos/sale-return-reports` (SaleReturnReportController@index)
- [ ] `POST /api/admin/pos/sale-return-statement-pdf` (SaleReturnStatementController@saleReturnStatementPdf)
- [ ] `GET /api/admin/pos/sale-return-statements` (SaleReturnStatementController@index)
- [ ] `POST /api/admin/pos/sale-statement-pdf` (SaleStatementController@saleStatementPdf)
- [ ] `GET /api/admin/pos/sale-statements` (SaleStatementController@index)
- [ ] `POST /api/admin/pos/stock-report-pdf` (StatementPDFController@stockReportPdf)
- [ ] `DELETE /api/admin/pos/stock-report-pdf-cleanup/{token}` (StatementPDFController@stockReportPdfCleanup)
- [ ] `GET /api/admin/pos/stock-report-pdf-status/{token}` (StatementPDFController@stockReportPdfStatus)
- [ ] `GET /api/admin/pos/stock-reports` (StockReportController@index)
- [ ] `POST /api/admin/pos/stock-statement-pdf` (StatementPDFController@stockStatementPdf)
- [ ] `DELETE /api/admin/pos/stock-statement-pdf-cleanup/{token}` (StatementPDFController@stockStatementPdfCleanup)
- [ ] `GET /api/admin/pos/stock-statement-pdf-status/{token}` (StatementPDFController@stockStatementPdfStatus)
- [ ] `POST /api/admin/pos/stock-transfer-report-pdf` (StockTransferReportController@pdf)
- [ ] `GET /api/admin/pos/stock-transfer-reports` (StockTransferReportController@index)
- [ ] `GET /api/admin/pos/supplier-purchase-reports/{id}` (SupplierReportController@supplierPurchases)
- [ ] `GET /api/admin/pos/supplier-purchase-return-reports/{id}` (SupplierReportController@supplierPurchaseReturns)
- [ ] `GET /api/admin/pos/supplier-purchase-return-transaction-reports/{id}` (SupplierReportController@purchaseReturnTransactionBySupplier)
- [ ] `GET /api/admin/pos/supplier-purchase-transaction-reports/{id}` (SupplierReportController@purchaseTransactionBySupplier)
- [ ] `GET /api/admin/pos/supplier-reports` (SupplierReportController@index)
- [ ] `GET /api/admin/pos/supplier-reports/{id}` (SupplierReportController@supplierDetails)
- [ ] `POST /api/admin/pos/transaction-report-pdf` (StatementController@transactionStatementPdf)
- [ ] `POST /api/admin/pos/withdrawal-report-pdf` (WithdrawalReportController@withdrawalReportPdf)
- [ ] `GET /api/admin/pos/withdrawal-reports` (WithdrawalReportController@index)
- [ ] `POST /api/admin/pos/withdrawal-statement-pdf` (WithdrawalStatementController@withdrawalStatementPdf)
- [ ] `GET /api/admin/pos/withdrawal-statements` (WithdrawalStatementController@index)

### Permissions (40)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `download_deposit_report_pdf` → `reports:export`
- [ ] `download_expense_report_pdf` → `reports:export`
- [ ] `download_purchase_report_pdf` → `reports:export`
- [ ] `download_purchase_return_report_pdf` → `reports:export`
- [ ] `download_sale_report_pdf` → `reports:export`
- [ ] `download_sale_return_report_pdf` → `reports:export`
- [ ] `download_stock_report_pdf` → `reports:export`
- [ ] `download_transaction_report_pdf` → `reports:export`
- [ ] `download_withdrawal_report_pdf` → `reports:export`
- [ ] `generate_deposit_statement_pdf` → `statements:export`
- [ ] `generate_expense_statement_pdf` → `statements:export`
- [ ] `generate_purchase_return_statement_pdf` → `statements:export`
- [ ] `generate_purchase_statement_pdf` → `statements:export`
- [ ] `generate_sale_return_statement_pdf` → `statements:export`
- [ ] `generate_sale_statement_pdf` → `statements:export`
- [ ] `generate_stock_statement_pdf` → `statements:export`
- [ ] `generate_withdrawal_statement_pdf` → `statements:export`
- [ ] `pdf_cash_transfer_reports` → `reports:export`
- [ ] `pdf_damage_product_reports` → `reports:export`
- [ ] `pdf_stock_transfer_reports` → `reports:export`
- [ ] `view_cash_transfer_reports` → `reports:read`
- [ ] `view_damage_product_reports` → `reports:read`
- [ ] `view_deposit_reports` → `reports:read`
- [ ] `view_deposit_statements` → `statements:read`
- [ ] `view_expense_reports` → `reports:read`
- [ ] `view_expense_statements` → `statements:read`
- [ ] `view_purchase_reports` → `reports:read`
- [ ] `view_purchase_return_reports` → `reports:read`
- [ ] `view_purchase_return_statements` → `statements:read`
- [ ] `view_purchase_statements` → `statements:read`
- [ ] `view_sale_reports` → `reports:read`
- [ ] `view_sale_return_reports` → `reports:read`
- [ ] `view_sale_return_statements` → `statements:read`
- [ ] `view_sale_statements` → `statements:read`
- [ ] `view_stock_reports` → `reports:read`
- [ ] `view_stock_statements` → `statements:read`
- [ ] `view_stock_transfer_reports` → `reports:read`
- [ ] `view_transaction_reports` → `reports:read`
- [ ] `view_withdrawal_reports` → `reports:read`
- [ ] `view_withdrawal_statements` → `statements:read`

</details>
