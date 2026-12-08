# Step 18: Sales checkout (POS)

**Status:** ✅ Done (completed 2026-12-07; parity replay moved to step 30) · **Depends on:** 17, 16 · ⚠️ The most important step; it needs the most tests.

## Goal
The cashier scans items (barcode, SKU, serial), picks the customer and seller, adds care plans and gifts, takes trade-ins, applies discounts and coupons, takes one or more payments, and prints the invoice. Stock, serials, money, director entries and profit must all be right.

## What exists
- **Module** `src/modules/sales/` (`prisma/schema/sales.prisma`, migration `20261209080000_sales`): `Sale` (`PS-`) and `SaleItem` (one row per serial unit, or a quantity). Pure rules in `sale-math.ts`; `SaleDrafts` turns the request into lines, units and prices; `BackordersService` gives units sold ahead their goods when a purchase brings them in.
- **API:** `/api/sales`; document kind `sales.invoice` (A4 or 80 mm receipt, Code 128 of the number); lookups `pos-variants`, `pos-serials`. The endpoint list is in the main README.
- **Permissions:** `sales:read|write|delete|export`. Audit entity `Sale`.
- **Shared changes:** `PurchaseKind.EXCHANGE` (trade-ins) with `PurchasesService.saveTradeIns()`; stock reasons `SALE_UNDONE`, `TRADE_IN`, `TRADE_IN_UNDONE`; `lockStock()` for a transaction that posts stock more than once.
- **Seed:** `prisma/seeds/sales.seed.ts` (demo only): one due sale.
- **Tests:** unit `test/unit/modules/sales/`, e2e `test/sales.e2e-spec.ts` (15 tests).

## Decisions
These replace the design further down where they differ.
- **Totals** are worked out by the server. A fixed discount is off the whole line; a care plan costs its percentage of the discounted price. Care, tax, shipping and the extra charge all post to Sales revenue; there is no tax account yet.
- **Price** defaults to the customer's: dealer or B2B when an active partner has the contact's phone, else retail. The cashier may type another.
- **Trade-ins** are an `EXCHANGE` purchase from the customer, paid for by the goods sold. When they are worth more, the rest is due to the customer on that purchase and paid with an ordinary OUT payment. It shows under purchases but only changes with its sale. The customer becomes a "used seller".
- **Back-orders** are for serial products only. A serial in stock here becomes an ordinary line. ⚠️ One in stock at another branch is refused (409, transfer it first); Laravel kept it a back-order, but its purchase could then never arrive.
- **Back-order cost** posts when the goods come in, on the later of the purchase's and the sale's date.
- **Edits** (`PUT`) are Laravel's full edit. Only lines whose goods change move stock; the journal entry is reversed and reposted on the sale's own date. Refused (409) when a changed line was returned, when the total no longer covers the payments, or when the customer changes while it has payments.
- **Deleting** is refused while a sale has payments (void them first). Laravel deleted the payments with it.
- **Credit limit:** a sale that leaves more due is refused when the customer would owe more than their limit, all branches together, less advances.
- **Not built:** held carts, and discount, price or due limits per role (no Laravel equivalent); coupons (step 26); courier booking (built in step 28).

## Laravel code to read
- `Services/Pos/Sale/SaleService.php` (read all of it). Order in `SaleController@store`: `tenantProductSerialLog` → `create` → `createItem` → **`createPurchaseForProductItems`** (despite the name: trade-in lines become a purchase from the customer) → `saleTransaction` → `stockUpdate` → `profitLossRecalculate`
- `Pos/Sale/SaleController.php` (`index`, `store`, `show`, `update`, `updateSeller`, `destroy`), `SaleDownloadController`, `Requests/Pos/Sale/SaleRequest.php`, `Filters/Pos/Sale/SaleFilter.php`, `Filters/Pos/Transaction/TransactionSaleFilter.php`, test `tests/Feature/SaleCareTest.php`
- Fields: `sales` (`contact_id, customer_id, tenant_id, created_by, seller_id, address, recipient_name, recipient_phone, date, invoice_number, full_invoice_number "SLT-…", sub_total, order_tax, shipping_cost, grand_total, additional_charge_name, additional_charge, status due|partially_paid|paid, note, coupon_code, coupon_amount, payment_method_id`), `sale_items` (`product_id, product_variant_id, quantity, unit_price, discount_type, discount_amount, serial_number, sale_type, note`)
- Line types (`sale_type`): **regular** (from stock), **`exchange`** (trade-in from the customer: bought into stock through an automatic purchase), **`product`** (**sold before it was purchased**: serial parked in `sale_product_temps`, completed by a later purchase in step 17; if the serial is in fact in stock, it becomes regular, see `convertInStockProductItemsToRegular`)
- Payments (`saleTransaction`): for each payment > 0, a `Transaction` "SLT-n" and a `Ledger` row (credit `payment_received`; or debit `payment_sent` when the **grand total is negative**, i.e. the trade-in was worth more); for a **director-owned payment method**, an automatic `Income` (normal) or `Investment` (exchange payout); status `paid` when payments = |grand total|, else `partially_paid`
- Care plans per line (`SaleCareTest`), gifts, coupon (`coupon_code`, `coupon_amount`)
- Views: `pdf/sale-invoice`; lookups `selected/sale-search-product`, `selected/sellers`, `selected/search-product`, `selected/search-product-serial`

## Laravel behaviour to match
1. **Create** as above, in one DB transaction, with row locks on invoice numbers.
2. **Serial checks:** a regular serial must be in stock in this shop (`purchase`/`sale_return`); a new serial can be created on the fly; a "product mode" serial must not exist yet.
3. **Exchange (trade-in):** the line's value lowers the total; its serial goes into stock through a purchase from the customer; a negative total means the shop pays the customer (`payment_sent`).
4. **Update** (`PUT pos/sales/{id}`): changes lines, restores stock and serials for removed lines, applies new ones, recalculates profit.
5. **Delete:** stock and serials back, items, payments and ledger removed, sale deleted.
6. **Pay later** (`sale-payment/{sale}`), payments list (`sale-transactions`), change seller (`sales/{id}/update-seller`), invoice data and PDF, recipient name/phone/address for delivery.
7. Book a courier from the sale (step 28: `POST /api/sales/:id/shipments`).

## NestJS design
```prisma
model Sale {
  id              String   @id @default(uuid())
  number          String   @unique  /// "SLT-…"
  branchId        String
  customerId      String
  sellerId        String
  channel         SaleChannel @default(POS) /// POS, ONLINE_ORDER (step 25)
  orderId         String?  @unique
  status          SaleStatus @default(POSTED) /// HELD, POSTED, VOID
  date            DateTime
  subTotal        Decimal  @db.Decimal(15, 4)
  lineDiscountTotal Decimal @db.Decimal(15, 4)
  couponId        String?
  couponCode      String?
  couponAmount    Decimal  @db.Decimal(15, 4) @default(0)
  tradeInTotal    Decimal  @db.Decimal(15, 4) @default(0)
  taxAmount       Decimal  @db.Decimal(15, 4) @default(0)
  shippingCost    Decimal  @db.Decimal(15, 4) @default(0)
  extraChargeName String?
  extraCharge     Decimal  @db.Decimal(15, 4) @default(0)
  grandTotal      Decimal  @db.Decimal(15, 4) /// negative when the trade-in is worth more
  paidAmount      Decimal  @db.Decimal(15, 4) @default(0)
  paymentStatus   DocPaymentStatus
  costTotal       Decimal  @db.Decimal(15, 4) @default(0)
  recipientName   String?
  recipientPhone  String?
  deliveryAddress String?
  note            String?
  idempotencyKey  String?  @unique
  items           SaleItem[]
  createdBy       String
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  @@index([branchId, date]) @@index([customerId]) @@index([sellerId])
  @@map("sales")
}
model SaleItem {
  id            String   @id @default(uuid())
  saleId        String
  kind          SaleItemKind /// STOCK (regular), BACKORDER (Laravel "product"), TRADE_IN (Laravel "exchange"), CARE_PLAN, GIFT
  variantId     String?
  carePlanId    String?
  forItemId     String?  /// care plan or gift belongs to this line
  serial        String?
  quantity      Decimal  @db.Decimal(15, 4)
  unitPrice     Decimal  @db.Decimal(15, 4)
  discountType  DiscountType?
  discountValue Decimal? @db.Decimal(15, 4)
  discountAmount Decimal @db.Decimal(15, 4) @default(0)
  couponShare   Decimal  @db.Decimal(15, 4) @default(0)
  unitCost      Decimal? @db.Decimal(15, 4) /// null for BACKORDER until purchased
  lineTotal     Decimal  @db.Decimal(15, 4)
  returnedQty   Decimal  @db.Decimal(15, 4) @default(0)
  warrantyUntil DateTime? @db.Date
  note          String?
  @@map("sale_items")
}
```
- `SaleCalculator` (a pure function, unit tested) works out every total from the request. ⭐ The server recalculates; the client's totals are only compared for a "prices changed" warning.
- **Create** (one transaction, Idempotency-Key): calculate → serial checks → number → `InventoryService.issue()` for STOCK and GIFT lines (records `unitCost`) → BACKORDER lines recorded as pending (no stock movement; step 17 completes them) → TRADE_IN lines create an EXCHANGE purchase (step 17) for the customer → `PostingService.sale()` (revenue, COGS, receivable, director rule for director-owned methods) → payments (step 15) → coupon usage (step 26) → audit → `sale.posted` event (profit summary, courier, loyalty).
- **Update and delete (1:1):** reverse the old sale's stock, journal and payments, then apply the new version, all in one transaction. Blocked if a line was returned (409).
- ⭐ Held sales (park a cart): `status = HELD`, nothing posted.
- ⭐ Limits from the role: maximum discount %, price override (`sales:override_price`), due allowed (`sales:allow_due`), credit limit (step 11).
- ⚠️ Owner decision (⭐ improvement): replace edit/delete of posted sales with "void" (same day) + returns, which gives a cleaner audit trail. Build Laravel's edit/delete first.

| Endpoint | Permission | Laravel |
|---|---|---|
| `POST /api/sales/quote` (calculate only) | `sales:write` | (client-side in Laravel) |
| `POST /api/sales` (Idempotency-Key; `hold: true` to park) | `sales:write` | `POST pos/sales` |
| `GET /api/sales`, `GET /:id` | `sales:read` | `pos/sales`, `sales/{sale}` |
| `PUT /api/sales/:id`, `DELETE /api/sales/:id` | `sales:write`, `sales:delete` | `PUT/DELETE pos/sales/{sale}` |
| `PATCH /api/sales/:id/seller` | `sales:change_seller` | `sales/{sale}/update-seller` |
| `POST /api/sales/:id/payments` | `payments:receive` | `sale-payment/{sale}` |
| `GET /api/sales/payments` | `sales:read` | `sale-transactions` |
| `GET /api/sales/:id/invoice` (JSON, `?format=pdf`, `?size=a4\|80mm`) | `sales:read` | `sale-invoice-data/{sale}`, `SaleDownloadController` |
| `GET /api/sales/held`, `POST /api/sales/:id/post` | `sales:write` | ⭐ new |
| Lookups `pos-variants?search=` (barcode/SKU/name with branch stock and price for the customer type), `pos-serials?search=`, `sellers` | signed in | `selected/sale-search-product`, `search-product`, `search-product-serial`, `sellers`, `products-variant`, `{id}/products/variants` |

### From step 14 (inventory)
- Post sales and returns with `InventoryLedger.post()` in the sale's transaction: `SALE` (out; serial units by id) and `SALE_RETURN` (in; the unit must be `SOLD`; `unitCost` null keeps its own cost). The ledger returns each line's cost for profit. Call `announce()` after commit.
- `sale_product_temps` (serials sold before they were bought) was left for this step; with `allowNegativeStock` off the ledger refuses such a sale, so it needs its own parked-serial table.
- Add sale numbers to `StockService.sourceNumbers()`.

### From step 15 (accounting)
- Post every money event with `PostingService.post(tx, { branchId, date, sourceType, sourceId, reference, memo, userId, lines })` inside the document's transaction (add the source type and its label to `ledger/journal-sources.ts`); undo with `PostingService.reverse()`. Never write journal lines directly. System accounts by key: `{ system: SystemAccount.RECEIVABLES }`; a payment method's money: `PostingService.moneyAccount(tx, method)` (a director's method gives the director's account).
- Lines on receivables, payables and the advance accounts carry `contactId`; money lines carry `paymentMethodId`. Take `lockContact(tx, contactId, branchId)` first whenever the document moves a contact's money, so it queues behind payments.
- `DocPaymentStatus` (`DUE`, `PARTIALLY_PAID`, `PAID`) already exists; `paymentStatusFor(total, paid)` gives it.
- Register sales (`RECEIVABLE`) with `SettlementRegistry` so due collection (`POST /api/payments` IN) pays them oldest first, the customer's unused advance first. Payments taken at the counter are allocations to the sale.
- Sale posting: Dr `RECEIVABLES` (contact) / Cr `SALES`; cost: Dr `COST_OF_GOODS_SOLD` / Cr `INVENTORY`.

### From step 17 (purchases)
- **Back-ordered sales are yours to build:** when a purchase brings in a serial already sold before it was bought, the purchase must be in the sale's branch (else an error naming it), the unit goes straight to sold, and the sale's cost and profit are worked out again. Hook in after `PurchasesService.receive()`. The ledger refuses a `SOLD` serial on a purchase today.
- **Trade-in purchases:** add `EXCHANGE` to `PurchaseKind`. Buying back a unit we sold makes two purchase lines for one serial; `purchase-return-items` and `PurchaseReturnsService.draft()` must then offer only the newest.
- To take payment with the sale, use `PaymentsService.prepare()` before the transaction, `sequences.lock(tx, PAYMENT_SERIES.IN)` before any number is drawn, `createIn()` inside, and `announceCreated()` after commit.
- Add the sale's effects to `EFFECTS` in `accounting/contact-accounts.timeline.ts`; the timeline reads the journal.

## Tests
- **Unit:** `SaleCalculator` table tests copied from Laravel cases (percent/fixed line discount, coupon split, care plan, trade-in with a negative total, shipping, extra charge, multiple payments).
- **E2e:**
  - a sale with serial, care plan and two payments to a director-owned bKash → stock, serials, journal and director balance are right;
  - a BACKORDER line, then the purchase completes it with cost;
  - a trade-in creates a purchase from the customer;
  - update and delete restore everything (trial balance back to start);
  - the same Idempotency-Key twice → one sale;
  - two cashiers selling the last serial at once → one 409.
- **Parity:** replay 50 real Laravel sales (anonymised) and compare totals, payment status and profit.

## Done when
- [x] p95 create time under 300 ms with 10 lines (about 45 ms on a development machine, small database).
- [ ] The parity replay passes. Moved to step 30: it needs real Laravel sales.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] API built, screens still to add (coupons: step 26, courier: step 28). ⚠️ **The frontend's Add Sale is a subset of Laravel's checkout.** A line is one scanned serial at a sale price; the sale has tax %, shipping, one named additional charge, seller, courier and payments. It has no **trade-ins** (Laravel `exchange`), no **sold-before-purchased** lines (Laravel `product`, this plan's BACKORDER), no **care plans**, **gifts** or **coupons**, no **non-serial quantity** lines, and no **dealer/B2B price** by customer type. The API builds the full Laravel checkout; the frontend must add these screens before go-live, or the owner drops a feature explicitly.
- [x] Laravel's full edit is built; the owner may still choose to lock items. Edit Sale in the frontend changes only seller, address and payments; customer, items and prices stay as sold. Laravel's update re-diffs items. ⚠️ Owner decision: keep Laravel's full edit, or lock items after the sale (simpler ledger and returns; recommended).
- [x] Invoice numbers: `PS-003268` for the sale (Laravel's `Sale` model and the frontend agree) and `CLT-` for its customer payments, from `DocumentSequenceService.next(tx, 'SALE')` (step 07). Store `value` and `number` on the sale.

## Laravel tests to port (checked 2026-12-02)
_From `salamat-pos/tests`; copy each case as a NestJS test with the same expectation._

- [x] Ported, except that a serial in another shop's stock is refused (see Decisions). Sale lines (`tests/Feature/Services/Pos/Sale/SaleServiceTest.php`): a "product" (backorder) line whose serial is in stock in this shop becomes a regular sale and marks the serial sold without a backorder; it stays a backorder when the serial is only in **another** shop's stock; an exchange line is never converted, even when its serial is in stock; a product sale of a serial not in stock creates a backorder.
- [x] Care on sales (`tests/Feature/SaleCareTest.php`, already referenced above): keep its cases.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (9)

- [x] `GET /api/admin/pos/sale-invoice-data/{sale}` (SaleDownloadController@invoiceData) → `GET /:id` has the data, `GET /:id/invoice` the PDF
- [x] `POST /api/admin/pos/sale-payment/{sale}` (PurchasePaymentController@salePayment)
- [x] `GET /api/admin/pos/sale-transactions` (TransactionController@saleTransaction)
- [x] `GET /api/admin/pos/sales` (SaleController@index)
- [x] `POST /api/admin/pos/sales` (SaleController@store)
- [x] `DELETE /api/admin/pos/sales/{sale}` (SaleController@destroy)
- [x] `GET /api/admin/pos/sales/{sale}` (SaleController@show)
- [x] `PUT|PATCH /api/admin/pos/sales/{sale}` (SaleController@update)
- [x] `PATCH /api/admin/pos/sales/{sale}/update-seller` (SaleController@updateSeller)

### Tables (2)

- [x] `sale_items`: Pos/Sale/SaleItem
- [x] `sales`: Pos/Sale/Sale

### Permissions (6)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_sales` → `sales:write`
- [x] `delete_sales` → `sales:delete`
- [x] `download_sale_details` → `sales:export`
- [x] `update_sales` → `sales:write`
- [x] `update_seller_sales` → `sales:write`
- [x] `view_sales` → `sales:read`

</details>
