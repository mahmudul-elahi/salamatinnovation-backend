# Step 17: Purchases and purchase returns

**Status:** ✅ Done (completed 2026-12-07) · **Depends on:** 14, 15

## Goal
Buy stock (with serials) from suppliers into a shop, pay for it now or later, send goods back, and see each purchase's payments.

## What exists
- **Module** `src/modules/purchases/` (`prisma/schema/purchases.prisma`, migration `20261208080000_purchases`): `Purchase` (`PP-`, unrecorded `UP-`), `PurchaseItem` (one row per serial unit, or a quantity), `PurchaseReturn` (`PR-`), `PurchaseReturnItem`, `PurchaseReturnSettlement` (refunds and deductions). Pure rules in `purchase-math.ts`.
- **API:** `/api/purchases`, `/api/unrecorded-purchases`, `/api/purchase-returns`; document kinds `purchases.invoice`, `purchase-returns.invoice`; lookups `purchase-variants`, `purchase-return-items`. The endpoint list is in the main README.
- **Permissions:** `purchases|purchase_returns:read|write|delete|export`. Audit entities `Purchase`, `PurchaseReturn`.
- **Shared changes:** stock reasons `PURCHASE_UNDONE` and `PURCHASE_RETURN_UNDONE`; `PaymentsService.prepare()`, `createIn()`, `announceCreated()` for a document that is paid as it is saved; `DocumentSequenceService.lock()`; contact timeline source `accounts`, read from the journal, so later steps' entries show up by themselves (add their effect to `EFFECTS`).
- **Seed:** `prisma/seeds/purchases.seed.ts` (demo only): a supplier, a due purchase, a return.
- **Tests:** unit `test/unit/modules/purchases/`, e2e `test/purchases.e2e-spec.ts` (13 tests, with parallel payments and returns and a 300-unit purchase).

## Decisions
These replace the design further down where they differ.
- **Landed cost:** discount, tax and shipping are spread over the lines by value and add up to the total exactly. Stock takes the landed cost; `unitPrice` stays what the invoice says.
- **Edits** (`PUT`) undo and redo only the lines that changed, and reverse and repost the journal entry on the purchase's own date. A line counts as changed when its landed cost changes, so new shipping or discount touches every line. Refused (409) when goods on a changed line were sold, moved or returned, when the total falls below what is paid, or when the supplier changes while it has payments.
- **Deleting** is refused while a purchase has payments (void them first) or goods that left. Laravel deleted the payments with it.
- **Locking old purchases** is done by the daily closing (step 21): a purchase on a locked day can't be changed.
- **Unrecorded purchases** post Dr Inventory / Cr the payment method, with no contact. The "cash supplier" was not used: a contact needs a real, unique phone. Only the note and where it was bought can be edited, and the goods can't go on a supplier return.
- **Returns** go to one supplier. A serial unit goes back from the branch that holds it, a quantity from the branch that bought it. What the supplier gives less than the goods cost goes to cost of goods sold.
- **Settling a return** is a separate action: `payments` (money back) or `deductions` (off what we owe in that branch, oldest purchase first). Returns are not in `SettlementRegistry`, because the supplier pays us on the payable side.
- **A serial keyed in on the wrong product** can be corrected by editing the purchase, unless its label was printed for the other product.
- **Moved to step 18:** back-ordered sales (`sale_product_temps`) and trade-in purchases, which need sales.
- **Known limit:** undoing a quantity line takes out what it cost, but never more than the stock's remaining value. If cheaper stock is all that is left, the stock value and the Inventory account can differ by the rest.

## Laravel code to read
- `Services/Pos/Purchase/PurchaseService.php`: `assignSupplerToTenant`, `create`, `createInvoiceBill`, `createItem`, **`processSaleProductTemps`**, **`recalculateProfitLossForFulfilledSales`**, `updateStock`, `tenantProductSerialLog`, `tenantNewPurchaseProductSerialLog`, `updatePurchase`, `updateItems`, `stockAndSerialNumberUpdate`, `itemsDelete`, `transactionsDelete`, `purchaseDelete`
- `Services/Pos/PurchaseReturn/PurchaseReturnService.php` (`checkPurchaseReturn`, `createInvoiceBill`, `createItem`, `updateStock`, `updatePurchaseReturnItem`, `stockDecrementAndStatusUpdate`, delete chain)
- Controllers: `Pos/Purchase/{PurchaseController, PurchasePaymentController, PurchaseTransactionController, PurchaseDownloadController}.php`, `Pos/PurchaseReturn/*`, `Requests/Pos/Purchase/PurchaseRequest.php`, `Filters/Pos/Purchase/PurchaseFilter.php`
- Fields: `purchases` (`supplier_id, contact_id, tenant_id, created_by, date, invoice_number, full_invoice_number "PP-000123", sub_total, discount_type, discount_amount, order_tax, shipping_cost, grand_total, status due|partially_paid|paid, note`), `purchase_items` (`product_id, product_variant_id, quantity, unit_price, serial_number, purchase_type` (`exchange` when created from a trade-in))
- Views: `pdf/purchase-invoice`, `pdf/purchase-return-invoice`
- Lookups: `selected/purchase-search-product`, `selected/purchase-return-search-product`

## Laravel behaviour to match
1. **Create a purchase:** supplier is attached to the shop if it isn't already; one line per serial (serial products) or quantity; discount (percent/fixed), tax, shipping; payments in the same request; serials go into stock with status `purchase`; stock counts go up.
2. **Generated serials** (step 13) are accepted and become `purchase`.
3. **Back-ordered sales:** if a purchased serial was already **sold in "product mode"** (`sale_product_temps`), the purchase must be in the same shop (otherwise an error naming that shop); the serial is marked `sale` instead of in stock; and the profit of those earlier sales is recalculated with the real cost.
4. **A serial already in stock** in another shop can't be purchased again (guard in `tenantProductSerialLog`).
5. **Update a purchase:** lines can be added, removed or changed; stock and serials are corrected; payments stay.
6. **Delete a purchase:** stock and serials reversed, payments and ledger removed.
7. **Payments:** `purchase-payment/{purchase}` (pay later), `purchases/{purchase}/transactions`, `purchase-transactions` list.
8. **Invoice data** (`purchase-invoice-data/{purchase}`) and PDF download.
9. **Purchase returns:** pick serials/quantities from purchases; stock goes down (serial → `purchase_return`); refund or reduce the payable; return payments; invoice; update and delete with the same corrections.

## NestJS design
```prisma
model Purchase {
  id            String   @id @default(uuid())
  number        String   @unique   /// "PP-000123" (see step 07 numbering decision)
  branchId      String
  supplierId    String
  supplierRef   String?  /// ⭐ supplier's own invoice number
  kind          PurchaseKind @default(NORMAL) /// NORMAL, EXCHANGE (trade-in from a customer, step 18)
  saleId        String?  /// set for EXCHANGE
  date          DateTime @db.Date
  subTotal      Decimal  @db.Decimal(15, 4)
  discountType  DiscountType?
  discountValue Decimal? @db.Decimal(15, 4)
  discountAmount Decimal @db.Decimal(15, 4) @default(0)
  taxAmount     Decimal  @db.Decimal(15, 4) @default(0)
  shippingCost  Decimal  @db.Decimal(15, 4) @default(0)
  grandTotal    Decimal  @db.Decimal(15, 4)
  paidAmount    Decimal  @db.Decimal(15, 4) @default(0)
  paymentStatus DocPaymentStatus /// DUE, PARTIALLY_PAID, PAID
  note          String?
  attachmentFileId String?
  items         PurchaseItem[]
  createdBy     String
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  @@index([branchId, date])
  @@map("purchases")
}
model PurchaseItem { id String @id @default(uuid())  purchaseId String  variantId String  quantity Decimal @db.Decimal(15, 4)  unitPrice Decimal @db.Decimal(15, 4)  landedUnitCost Decimal @db.Decimal(15, 4)  serials String[]  lineTotal Decimal @db.Decimal(15, 4)  returnedQty Decimal @db.Decimal(15, 4) @default(0)  @@map("purchase_items") }
model PurchaseReturn { id String @id @default(uuid())  number String @unique  branchId String  supplierId String  purchaseId String?  date DateTime @db.Date  subTotal Decimal @db.Decimal(15, 4)  grandTotal Decimal @db.Decimal(15, 4)  refundedAmount Decimal @db.Decimal(15, 4) @default(0)  paymentStatus DocPaymentStatus  note String?  items PurchaseReturnItem[]  createdBy String  createdAt DateTime @default(now())  updatedAt DateTime @updatedAt  @@map("purchase_returns") }
model PurchaseReturnItem { id String @id @default(uuid())  returnId String  purchaseItemId String?  variantId String  quantity Decimal @db.Decimal(15, 4)  unitPrice Decimal @db.Decimal(15, 4)  serials String[]  @@map("purchase_return_items") }
```
- **Create** (one transaction): number → `InventoryService.receive()` (serials, average cost) → resolve back-orders (pending "sell before purchase" sale lines from step 18 for these serials: mark sold, fix their cost and profit) → `PostingService.purchase()` (Dr Inventory / Cr Payable) → payments (step 15) → audit → `purchase.posted` event.
- **Update and delete (1:1 with Laravel):** implemented as *reverse the old posting, apply the new one* inside one transaction. Blocked if a serial from it has since been sold, transferred or returned (409 naming the serial).
- ⚠️ Owner decision (⭐ improvement): lock purchases after N days or after a daily closing (step 21), and correct older ones only through returns.
- ⭐ Landed cost: discount and shipping are spread across lines, so average cost and profit are right.

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET /api/purchases`, `GET /:id` | `purchases:read` | `pos/purchases`, `purchases/{id}` |
| `POST /api/purchases` (Idempotency-Key), `PUT /:id`, `DELETE /:id` | `purchases:write`, `purchases:delete` | `POST/PUT/DELETE pos/purchases` |
| `POST /api/purchases/:id/payments`, `GET /:id/payments` | `payments:send`, `purchases:read` | `purchase-payment/{purchase}`, `purchases/{purchase}/transactions` |
| `GET /api/purchases/payments` | `purchases:read` | `purchase-transactions` |
| `GET /api/purchases/:id/invoice` (JSON and `?format=pdf`) | `purchases:read` | `purchase-invoice-data/{purchase}`, `PurchaseDownloadController` |
| `/api/purchase-returns` same set + `/:id/payments`, `/:id/invoice`, `GET /api/purchase-returns/payments`, `DELETE /api/purchase-returns/:id/payments` | `purchase_returns:*` | `pos/purchase-returns*`, `purchase-return-payment`, `purchase-return-invoice-data`, `purchase-return-transactions*` |
| Lookups `purchase-variants?search=` (with last cost), `purchase-return-items?supplierId=&search=` | signed in | `selected/purchase-search-product`, `selected/purchase-return-search-product` |

### From step 14 (inventory)
- Post receipts with `InventoryLedger.post(tx, { type: 'PURCHASE', id, userId, details: { number } }, entries)` inside the purchase's transaction, then `announce()` after commit. Reason `PURCHASE` (in, with `unitCost`) and `PURCHASE_RETURN` (out, serial units by id).
- A serial on a purchase may be new, a `GENERATED` label (printed ahead with `POST /serials/generate`) or a unit `RETURNED_TO_SUPPLIER`; the ledger refuses anything else with a 409 naming it.
- Add the purchase numbers to `StockService.sourceNumbers()` so movements show them.

### From step 15 (accounting)
- Post every money event with `PostingService.post(tx, { branchId, date, sourceType, sourceId, reference, memo, userId, lines })` inside the document's transaction (add the source type and its label to `ledger/journal-sources.ts`); undo with `PostingService.reverse()`. Never write journal lines directly. System accounts by key: `{ system: SystemAccount.RECEIVABLES }`; a payment method's money: `PostingService.moneyAccount(tx, method)` (a director's method gives the director's account).
- Lines on receivables, payables and the advance accounts carry `contactId`; money lines carry `paymentMethodId`. Take `lockContact(tx, contactId, branchId)` first whenever the document moves a contact's money, so it queues behind payments.
- `DocPaymentStatus` (`DUE`, `PARTIALLY_PAID`, `PAID`) already exists; `paymentStatusFor(total, paid)` gives it.
- Register purchases (`PAYABLE`) and purchase returns with `SettlementRegistry` so supplier payments (`POST /api/payments` OUT) pay them oldest first; `lockOpen` returns `{ type, id, number, date, sequence: numberValue, total, paid }` locked `FOR UPDATE`. Payments made with the purchase are `PaymentsService` payments with `allocations` to it.
- Purchase posting: Dr `INVENTORY` / Cr `PAYABLES` (contact). Add the purchase numbers to the ledger rows' references (`reference`).

## Tests
- E2e: purchase with serials → in stock and payable up; buying a serial that is in stock elsewhere → 409; buying a back-ordered serial into the wrong shop → 400 naming the shop; into the right shop → the earlier sale's profit is recalculated; updating after one serial is sold → 409; return → stock and payable down.

## Frontend screens (checked 2026-12-02)
- [ ] Add quantity lines (products without serials), several payments at once, and the supplier's invoice number to the purchase form.
- [ ] Return form: pick lines from `lookups/purchase-return-items`; add "refund" and "deduct from what we owe" actions.
- [ ] Payments of a purchase are voided with `POST /api/payments/:id/void`, refunds and deductions with `POST /api/purchase-returns/:id/payments/:paymentId/void`.
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] API built: **New** `pos/purchases/unrecorded-purchase`: stock bought without a supplier invoice (a cash buy in the market). Reference `UP-000001`, bought from (free text), location, date, line items with serials (scanned, or typed and then given a barcode), payment method, and a **required note** saying why. Saving receives the units into stock and pays from the chosen method. Refuse a serial already in stock. ⚠️ Owner decision: post it as a purchase from a "cash supplier" contact so accounting stays whole (recommended).

- [ ] The frontend's purchases (and returns) are one scanned unit per line (quantity 1). Laravel also buys **non-serial items by quantity** (accessories); the frontend needs quantity lines before go-live, and the API supports both.
- [ ] Frontend rules to keep: totals worked in whole paisa (subtotal − discount + tax as a fixed amount + shipping); no discount type chosen means no discount; a serial may appear once per invoice and must not already be on another invoice; a purchase return is editable only while it still has a due, and after an edit the due moves by the change in total, never below 0 (confirm against Laravel's `PurchaseReturnService`).
- [ ] Number prefixes the frontend shows: `PP-` purchase (same as Laravel), `PR-` purchase return (same), `UP-` unrecorded purchase (new).

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (19)

- [x] `POST /api/admin/landlord/supplier-payment-send` (CustomerPaymentController@supplierPaymentSend) → covered by `POST /api/payments` (step 15)
- [x] `GET /api/admin/pos/purchase-invoice-data/{purchase}` (PurchaseDownloadController@invoiceData) → `GET /:id` has the data, `GET /:id/invoice` the PDF
- [x] `POST /api/admin/pos/purchase-payment/{purchase}` (PurchasePaymentController@payment)
- [x] `GET /api/admin/pos/purchase-return-invoice-data/{purchaseReturn}` (PurchaseReturnDownloadController@invoiceData) → `GET /:id` has the data, `GET /:id/invoice` the PDF
- [x] `POST /api/admin/pos/purchase-return-payment/{purchaseReturn}` (PurchasePaymentController@purchaseReturnPayment)
- [x] `GET /api/admin/pos/purchase-return-transactions` (TransactionController@purchaseReturnTransaction)
- [x] `DELETE /api/admin/pos/purchase-return-transactions/{purchaseReturn}` (PurchaseReturnController@transactionDelete) → replaced by voiding each refund or deduction
- [x] `GET /api/admin/pos/purchase-returns` (PurchaseReturnController@index)
- [x] `POST /api/admin/pos/purchase-returns` (PurchaseReturnController@store)
- [x] `DELETE /api/admin/pos/purchase-returns/{purchase_return}` (PurchaseReturnController@destroy)
- [x] `GET /api/admin/pos/purchase-returns/{purchase_return}` (PurchaseReturnController@show)
- [x] `PUT|PATCH /api/admin/pos/purchase-returns/{purchase_return}` (PurchaseReturnController@update)
- [x] `GET /api/admin/pos/purchase-transactions` (TransactionController@purchaseTransaction)
- [x] `GET /api/admin/pos/purchases` (PurchaseController@index)
- [x] `POST /api/admin/pos/purchases` (PurchaseController@store)
- [x] `DELETE /api/admin/pos/purchases/{purchase}` (PurchaseController@destroy)
- [x] `GET /api/admin/pos/purchases/{purchase}` (PurchaseController@show)
- [x] `PUT|PATCH /api/admin/pos/purchases/{purchase}` (PurchaseController@update)
- [x] `GET /api/admin/pos/purchases/{purchase}/transactions` (PurchaseTransactionController@index) → `payments` in `GET /api/purchases/:id`

### Tables (4)

- [x] `purchase_items`: Pos/Purchase/PurchaseItem
- [x] `purchase_return_items`: Pos/PurchaseReturn/PurchaseReturnItem
- [x] `purchase_returns`: Pos/PurchaseReturn/PurchaseReturn
- [x] `purchases`: Pos/Purchase/Purchase

### Permissions (10)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_purchase_returns` → `purchase_returns:write`
- [x] `create_purchases` → `purchases:write`
- [x] `delete_purchase_returns` → `purchase_returns:delete`
- [x] `delete_purchases` → `purchases:delete`
- [x] `download_purchase_details` → `purchases:export`
- [x] `download_purchase_return_details` → `purchase_returns:export`
- [x] `update_purchase_returns` → `purchase_returns:write`
- [x] `update_purchases` → `purchases:write`
- [x] `view_purchase_returns` → `purchase_returns:read`
- [x] `view_purchases` → `purchases:read`

</details>
