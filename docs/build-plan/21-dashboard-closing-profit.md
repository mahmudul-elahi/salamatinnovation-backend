# Step 21: Dashboard, daily closing, profit and loss

**Status:** ✅ Done (2026-12-08) · **Depends on:** 20

## Goal
The owner's numbers: dashboard tiles and charts, the daily closing screen (what came in and went out today, closing balance per payment method), balance sheet per contact, and profit and loss (overall and per item).

## What exists
- `src/modules/dashboard/`: dashboard totals, charts and top lists; trading result and income statement.
- `src/modules/closing/`: day closings (count, lock, reopen, Z-report) and bank records. Tables `day_closings`, `day_closing_counts`, `bank_records`.
- `src/modules/accounting/ledger/closed-days.ts`: the closed-day check in `PostingService`, so no module needs its own.
- Reports `daily-closing`, `contact-balances`, `profit`, `profit-by-{invoice,product,brand,category,seller}`.
- See the README sections "Dashboard and profit" and "Closing the day and bank records".

## Decisions
- **Days are closed only when someone locks one** (the frontend has the flow). Locking a day also closes every day before it, because its balances rest on them.
- **Differences are not posted.** Staff write them off with an expense or income. ⚠️ Owner decision: post them automatically instead?
- **Bank records post to the journal**, otherwise the cash drawer would not match after a deposit.
- **No `daily_sales_summary` or `profit_loss_summaries` table:** the queries use the date indexes and are always right. Add one only if the dashboard gets slow on migrated data (step 30).
- **Trading result** keeps Laravel's formula, trade-ins counted twice included.
- Profit includes returns; Laravel's report listed sale lines only.

## Notes for later steps
- Step 26: coupons must lower the sale's `grandTotal`; `profit` then shares them over the lines by itself.
- Step 30: compare a migrated month's trading result and profit with Laravel; import before any day is locked.

## Laravel code to read
- `Pos/Dashboard/DashboardController.php` + `Services/Pos/Dashboard/DashboardService.php`: `statistics`, `purchases-and-sales/{range}`, `purchase-sale-and-return-overviews/{range}`, `payment-sent-and-received/{range}`, `top-sell-products`, `top-sell-customers`
- `Services/Pos/Report/ProfitLoss/ProfitLossService.php`: totals for sales, purchases, sale returns, purchase returns and payments by range, and **`calculateProfitLoss` = (sales + purchase returns) − (purchases + sale returns + expenses)**, status `profit`/`loss` (used by `profit-loss-statistic/{range}`)
- `Services/Pos/Report/ProfitLoss/ProfitLossSummaryService.php` + table `profit_loss_summaries` (one row per sale line: sale price, purchase cost, **coupon share allocated across lines**, profit), rebuilt by `profit-loss:rebuild [--full]`; used by `profit-loss-reports` and the profit-loss PDF (`GenerateProfitLossPdfJob`, view `pdf/profit-loss`)
- `Pos/ProfitLoss/ProfitLossController.php` (`index`, `statistic`, `todayIndex`, `generatePdf`, `generateTodayPdf`, `pdfStatus`, `pdfCleanup`)
- `Pos/Statement/DailyClosingController.php` (`daily-closings` with filters contact/seller/payment method/status and an opening-balance row + running balance; `daily-closing-balance` (+ download); `daily-closing-pdf-download`; view `pdf/reports/daily-closing-report`), `StatementController@index` (`closing-statements`), `DailyPayReceivableController@contactBalanceSheet` (`balance-sheets`)

## Laravel behaviour to match
1. **Dashboard** for ranges (today, week, month, year, custom): totals and counts of sales, purchases, sale returns, purchase returns; payments received and sent; purchase vs sale chart; top products; top customers.
2. **Profit statistic** (cash-style formula above) for a range.
3. **Profit-loss report** per sale line from the summary table (with coupon allocation), totals, and an async PDF.
4. **Daily profit-loss** (today) + PDF.
5. **Daily closing:** all of today's documents and payments (sales, returns, purchases, expenses `EXP-`, deposits `INV-`, withdrawals `WTH-`) with an opening balance row, debit/credit and running balance; filters; closing balance per payment method; PDF and Excel.
6. **Closing statements** list and **balance sheets** (each contact's balance).

## NestJS design
- **Dashboard:** `GET /api/dashboard/:widget?range=&branchId=`, widgets `statistics`, `purchases-vs-sales`, `overview`, `payments`, `top-products`, `top-customers`. ⭐ Backed by a `daily_sales_summary` table (branch, day, variant, seller: qty, revenue, discount, cost, returns) updated from `sale.posted` / `sale.returned` events, so the dashboard stays fast on years of data.
- **Two profit figures, both kept:**
  - `GET /api/profit/statistic?range=` gives Laravel's dashboard formula exactly (cash-style; labelled "Trading result");
  - ⭐ `GET /api/profit/report` gives accrual profit per line: revenue − cost (`SaleItem.unitCost`, exact from step 14) − coupon share, grouped by sale, product, category, brand or seller. No rebuild command is needed; BACKORDER lines get their cost when purchased (step 17).
  - ⭐ `GET /api/profit/income-statement`: revenue, returns, COGS, gross profit, expenses by category, net profit, from the journal.
- **Daily closing** (1:1 screen): `GET /api/closing/daily?date=&branchId=&contactId=&sellerId=&paymentMethodId=&status=` returns the opening balance, rows and running balance. `GET /api/closing/daily/balances` gives the closing balance per payment method. Exports go through `DocumentJob`.
- ⭐ **Close the day** (optional, ⚠️ Owner decision): `POST /api/closing/daily` saves counted cash per method, posts any over/short, and locks that date against back-dated changes (`closing:reopen` to undo).
- **Balance sheets:** `GET /api/contacts/balances?role=` (from journal lines).

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET /api/dashboard/:widget` | `dashboard:read` (per-widget permissions from the `dashboards` group) | `pos/dashboard/*` |
| `GET /api/profit/statistic` | `profit:read` | `profit-loss-statistic/{range}` |
| `GET /api/profit/report`, export | `profit:read`, `profit:export` | `profit-loss-reports`, `profit-loss-pdf*` |
| `GET /api/profit/today`, export | `profit:read`, `profit:export` | `daily-closing-profit-loss`, `daily-closing-profit-loss-pdf` |
| `GET /api/closing/daily`, `/balances`, export | `closing:read`, `closing:export` | `daily-closings`, `daily-closing-balance*`, `daily-closing-pdf-download` |
| `GET /api/closing/statements` | `closing:read` | `closing-statements` |
| `GET /api/contacts/balances` | `ledgers:read` | `balance-sheets` |

### From step 16 (finance)
- Editing or deleting an expense, income, deposit or withdrawal reverses on **the entry's own date**. Once days can be closed, refuse both for a closed day (`MoneyEntriesService`), and refuse new entries and cash transfers dated on one.

### From step 17 (purchases)
- Purchases and returns also reverse on their own date when edited or deleted. Refuse that, and new ones dated on a closed day, in `PurchasesService` and `PurchaseReturnsService`. This is the lock on old purchases; correct those with a return.

### From step 18 (sales)
- Profit: `costTotal` is known once no line has a `pendingSerial`. Care, tax and shipping are in Sales revenue. Back-order costs have their own entry (`SaleCost`), dated when the goods came in.
- Sales also reverse on their own date; refuse closed days in `SalesService`, and for the entries back-orders post.

### From step 19 (returns, warranty)
- Profit: take off a return's `grandTotal` and add back its items' `cost`; a faulty return loses the whole cost. Returns also reverse on their own date; refuse closed days in `SaleReturnsService`.

### From step 20 (reports)
- Add profit and loss as a `ReportDefinition` (`src/modules/reports/definitions/`): the table, totals and files come with it. The frontend's report screen expects it there.
- `closing-statements` is `GET /api/statements/stock-levels`; `balances` with `from` and `to` gives a day's opening and closing per payment method.

## Tests
- Unit: Laravel's profit formula on fixtures; coupon allocation across lines (copy `ProfitLossSummaryService::allocateCoupon` cases, rounding included).
- E2e: daily closing opening + rows = closing; dashboard totals equal the reports for the same range.
- Parity: one migrated month matches Laravel's profit statistic and profit report totals.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] `/admin` dashboard is a placeholder (revenue, active users, pending orders). The endpoints are ready: `/api/dashboard/*`.
- [ ] **New** `accounting/daily-closing/daily-closing-balance`: count the cash drawer **by note** (1000, 500, 200, 100, 50, 20, 10, 5, 2, 1) and enter actual totals per tender (cash, bKash, card/POS); the day goes **open → submitted (prepared by) → locked (approved by)** with a note. Backend ready: `/api/day-closings/:date`; count per payment method instead of fixed cash, bKash and POS fields.
- [ ] **New** `accounting/daily-closing/daily-bank`: bank deposits, withdrawals and transfers per day with a reference number and **reconciliation status** (pending / reconciled). Backend ready: `/api/bank-records`; add a field for the other account (`otherMethodId`), required on a transfer.
- [ ] The other daily-closing tabs (sale, purchase, returns, expense, withdrawal, deposit, stock, profit-loss, balance sheet) are day lists of documents from steps 16–20.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (19)

- [x] `GET /api/admin/pos/balance-sheets` (DailyPayReceivableController@contactBalanceSheet): `GET /api/reports/contact-balances`
- [x] `GET /api/admin/pos/closing-statements` (StatementController@index): built in step 20, `GET /api/statements/stock-levels`
- [x] `GET /api/admin/pos/daily-closing-balance` (DailyClosingController@todayClosingBalance): `GET /api/day-closings/:date`, `GET /api/statements/daily-closing`
- [x] `GET /api/admin/pos/daily-closing-balance-download` (DailyClosingController@todayClosingBalanceDownload): document `statements`, report `daily-closing`
- [x] `GET /api/admin/pos/daily-closing-pdf-download` (DailyClosingController@downloadPdf): document `statements`, report `daily-closing`; Z-report
- [x] `GET /api/admin/pos/daily-closing-profit-loss` (ProfitLossController@todayIndex): `GET /api/statements/profit`
- [x] `POST /api/admin/pos/daily-closing-profit-loss-pdf` (ProfitLossController@generateTodayPdf): document `statements`, report `profit`
- [x] `GET /api/admin/pos/daily-closings` (DailyClosingController@index): `GET /api/statements/daily-closing`
- [x] `GET /api/admin/pos/dashboard/payment-sent-and-received/{range_type?}` (DashboardController@paymentSentAndReceived): `GET /api/dashboard/payments`
- [x] `GET /api/admin/pos/dashboard/purchase-sale-and-return-overviews/{range_type?}` (DashboardController@purchaseSaleAndReturnOverview): `GET /api/dashboard/trade`
- [x] `GET /api/admin/pos/dashboard/purchases-and-sales/{range_type?}` (DashboardController@purchasesAndSales): `GET /api/dashboard/trade`
- [x] `GET /api/admin/pos/dashboard/statistics` (DashboardController@statistic): `GET /api/dashboard/statistics`
- [x] `GET /api/admin/pos/dashboard/top-sell-customers` (DashboardController@topSellCustomer): `GET /api/dashboard/top-customers`
- [x] `GET /api/admin/pos/dashboard/top-sell-products` (DashboardController@topSellProduct): `GET /api/dashboard/top-products`
- [x] `POST /api/admin/pos/profit-loss-pdf` (ProfitLossController@generatePdf): document `reports`, report `profit`
- [x] `DELETE /api/admin/pos/profit-loss-pdf-cleanup/{token}` (ProfitLossController@pdfCleanup): replaced by the documents clean-up
- [x] `GET /api/admin/pos/profit-loss-pdf-status/{token}` (ProfitLossController@pdfStatus): replaced by `GET /api/documents/:id`
- [x] `GET /api/admin/pos/profit-loss-reports` (ProfitLossController@index): `GET /api/reports/profit`
- [x] `GET /api/admin/pos/profit-loss-statistic/{range_type?}` (ProfitLossController@statistic): `GET /api/profit/trading-result`

### Tables (1)

- [x] `profit_loss_summaries`: Pos/ProfitLoss/ProfitLossSummary: dropped, worked out from the sale lines

### Permissions (14)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `download_daily_closings` → `closing:export`
- [x] `generate_daily_closing_profit_loss_pdf` → `profit:export`
- [x] `generate_profit_loss_pdf` → `profit:export`
- [x] `view_balance_sheets` → `ledgers:read`
- [x] `view_daily_closing_balance` → `closing:read`
- [x] `view_daily_closing_profit_loss` → `profit:read`
- [x] `view_daily_closings` → `closing:read`
- [x] `view_dashboard_purchase_sale_and_return_overviews` → `dashboard:read`
- [x] `view_dashboard_purchases_and_sales_graph` → `dashboard:read`
- [x] `view_dashboard_sent_and_received_graph` → `dashboard:read`
- [x] `view_dashboard_statistics` → `dashboard:read`
- [x] `view_dashboard_top_sell_customer_graph` → `dashboard:read`
- [x] `view_dashboard_top_sell_products_graph` → `dashboard:read`
- [x] `view_profit_loss_reports` → `profit:read`

</details>
