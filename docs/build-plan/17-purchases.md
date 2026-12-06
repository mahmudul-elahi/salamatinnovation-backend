# Step 17: Purchases and purchase returns

**Status:** ⬜ · **Depends on:** 14, 15

## Goal
Buy stock (with serials) from suppliers into a shop, pay for it now or later, send goods back, and see each purchase's payments.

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
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] **New** `pos/purchases/unrecorded-purchase`: stock bought without a supplier invoice (a cash buy in the market). Reference `UP-000001`, bought from (free text), location, date, line items with serials (scanned, or typed and then given a barcode), payment method, and a **required note** saying why. Saving receives the units into stock and pays from the chosen method. Refuse a serial already in stock. ⚠️ Owner decision: post it as a purchase from a "cash supplier" contact so accounting stays whole (recommended).

- [ ] The frontend's purchases (and returns) are one scanned unit per line (quantity 1). Laravel also buys **non-serial items by quantity** (accessories); the frontend needs quantity lines before go-live, and the API supports both.
- [ ] Frontend rules to keep: totals worked in whole paisa (subtotal − discount + tax as a fixed amount + shipping); no discount type chosen means no discount; a serial may appear once per invoice and must not already be on another invoice; a purchase return is editable only while it still has a due, and after an edit the due moves by the change in total, never below 0 (confirm against Laravel's `PurchaseReturnService`).
- [ ] Number prefixes the frontend shows: `PP-` purchase (same as Laravel), `PR-` purchase return (same), `UP-` unrecorded purchase (new).

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (19)

- [ ] `POST /api/admin/landlord/supplier-payment-send` (CustomerPaymentController@supplierPaymentSend)
- [ ] `GET /api/admin/pos/purchase-invoice-data/{purchase}` (PurchaseDownloadController@invoiceData)
- [ ] `POST /api/admin/pos/purchase-payment/{purchase}` (PurchasePaymentController@payment)
- [ ] `GET /api/admin/pos/purchase-return-invoice-data/{purchaseReturn}` (PurchaseReturnDownloadController@invoiceData)
- [ ] `POST /api/admin/pos/purchase-return-payment/{purchaseReturn}` (PurchasePaymentController@purchaseReturnPayment)
- [ ] `GET /api/admin/pos/purchase-return-transactions` (TransactionController@purchaseReturnTransaction)
- [ ] `DELETE /api/admin/pos/purchase-return-transactions/{purchaseReturn}` (PurchaseReturnController@transactionDelete)
- [ ] `GET /api/admin/pos/purchase-returns` (PurchaseReturnController@index)
- [ ] `POST /api/admin/pos/purchase-returns` (PurchaseReturnController@store)
- [ ] `DELETE /api/admin/pos/purchase-returns/{purchase_return}` (PurchaseReturnController@destroy)
- [ ] `GET /api/admin/pos/purchase-returns/{purchase_return}` (PurchaseReturnController@show)
- [ ] `PUT|PATCH /api/admin/pos/purchase-returns/{purchase_return}` (PurchaseReturnController@update)
- [ ] `GET /api/admin/pos/purchase-transactions` (TransactionController@purchaseTransaction)
- [ ] `GET /api/admin/pos/purchases` (PurchaseController@index)
- [ ] `POST /api/admin/pos/purchases` (PurchaseController@store)
- [ ] `DELETE /api/admin/pos/purchases/{purchase}` (PurchaseController@destroy)
- [ ] `GET /api/admin/pos/purchases/{purchase}` (PurchaseController@show)
- [ ] `PUT|PATCH /api/admin/pos/purchases/{purchase}` (PurchaseController@update)
- [ ] `GET /api/admin/pos/purchases/{purchase}/transactions` (PurchaseTransactionController@index)

### Tables (4)

- [ ] `purchase_items`: Pos/Purchase/PurchaseItem
- [ ] `purchase_return_items`: Pos/PurchaseReturn/PurchaseReturnItem
- [ ] `purchase_returns`: Pos/PurchaseReturn/PurchaseReturn
- [ ] `purchases`: Pos/Purchase/Purchase

### Permissions (10)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `create_purchase_returns` → `purchase_returns:write`
- [ ] `create_purchases` → `purchases:write`
- [ ] `delete_purchase_returns` → `purchase_returns:delete`
- [ ] `delete_purchases` → `purchases:delete`
- [ ] `download_purchase_details` → `purchases:export`
- [ ] `download_purchase_return_details` → `purchase_returns:export`
- [ ] `update_purchase_returns` → `purchase_returns:write`
- [ ] `update_purchases` → `purchases:write`
- [ ] `view_purchase_returns` → `purchase_returns:read`
- [ ] `view_purchases` → `purchases:read`

</details>
