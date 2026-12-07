# Step 19: Sale returns, exchanges, warranty, product verification

**Status:** ✅ Done (completed 2026-12-07) · **Depends on:** 18

## Goal
Take goods back and refund or credit the customer; handle warranty requests from the storefront and in-store warranty claims by serial; review "is this product genuine" requests.

## What exists
- **Returns** in `src/modules/sales/` (`SaleReturn` `SR-`, `SaleReturnItem`, `SaleReturnSettlement` with refunds `SRT-`): `return-math.ts`, `SaleReturnsService`, `/api/sale-returns`, document kind `sale-returns.invoice`, lookup `sale-return-items`.
- **Module** `src/modules/after-sales/` (`prisma/schema/after-sales.prisma`): warranty policies, requests (`WR-`) and claims, product verifications. Migration for both: `20261210080000_returns_warranty`.
- **Permissions:** `sale_returns:read|write|delete|export`, `warranties:read|write|delete`, `product_verifications:read|write|delete`. The endpoint list is in the main README.
- **Shared changes:** `moveFaultyUnits()` (`inventory/ledger/faulty.ts`), stock reason `SALE_RETURN_UNDONE`, file purpose `SERVICE_ATTACHMENT`.
- **Seed:** `prisma/seeds/after-sales.seed.ts` (demo only; no attachment files).
- **Tests:** unit `test/unit/modules/sales/return-math.spec.ts`, e2e `test/sale-returns.e2e-spec.ts`.

## Decisions
These replace the design further down where they differ.
- **Where:** goods come back to the branch that sold them. One customer per return, several sales allowed.
- **Price:** the default is what was paid without the care plan, the most is what was paid with it. Returning a line in steps adds up exactly. The return's discount is money kept back.
- **No `refundMethod`:** a return credits the customer, then is refunded, deducted from sales still due, or left as credit. An exchange is a return deducted from the new sale.
- **Faulty goods** stay out of stock; their cost stays in cost of goods sold.
- **Editing** a quantity line takes the old quantity out of stock first, so it needs that stock to still be there.
- **Sold again:** a unit can be returned only on its newest sale, and a return can't be undone once its unit was sold again.
- **Claims:** one per sale of a unit (Laravel: one per serial ever). Units in stock or returned are refused. No claim number or event timeline; the audit log has the changes.
- **Requests** use the frontend's statuses; Laravel's `approved` is `RESOLVED`.
- **Product verification** keeps district and area; upazila and union are dropped (Laravel only showed the area).
- **Moved:** the storefront's public forms to step 25; taking loyalty points back to step 26.

## Laravel code to read
- `Services/Pos/SaleReturn/SaleReturnService.php` (`create`, `createItem`, `saleReturnTransaction`, `tenantProductSerialLog` (serial → `sale_return`, back in stock), `updateStock`, `updateSaleReturn`, `updateSaleReturnItems`, delete chain), `Pos/SaleReturn/*` controllers, `Requests/Pos/SaleReturn/SaleReturnRequest.php`; number prefix `SRT-`; view `pdf/sale-return-invoice`; lookup `selected/sale-return-search-product`
- Storefront warranty requests: `Pos/Warranty/WarrantyController.php`, model `Ecommerce/Warranty/Warranty` → table **`claims`** (`name, phone, message, attachments, others, status`), actions `PATCH warranties/{warranty}/{action}` with `approved` / `rejected`
- In-store warranty claims: `Pos/Warranty/WarrantyClaimController.php`, model `WarrantyClaim` → `warranty_claims` (`serial_number, product_id, product_variant_id, sale_id, reason, warranty_end_date, is_within_warranty, status`), actions `pending` / `approved` / `rejected`; `Requests/Pos/Warranty/WarrantyClaimRequest.php`
- Product verification: `Pos/verify/ProductVerifyController.php`, model `ProductVerify` → `product_verifies` (`name, phone, email, product_id, barcode_number, shope_name, invoice_attachment, postcode, address, status, district_id, upazila_id, union_id, area_id`), actions `approved` / `rejected`

## Laravel behaviour to match
1. **Sale return:** pick lines and serials from the customer's sales; serials go back in stock (`sale_return`); stock counts up; refund payments (`sale-return-payment/{id}`) or reduce what the customer owes; invoice and PDF; update and delete with full reversal; payments list (`sale-return-transactions`).
2. **Warranty requests** (from the storefront form): list, view, create (staff can also enter one), update, delete, approve/reject.
3. **Warranty claims:** by serial; the system works out the warranty end date from the sale and product warranty days, and whether the item is still covered; status pending → approved/rejected.
4. **Product verification requests:** list, view, create, update, delete, approve/reject.

## NestJS design
```prisma
model SaleReturn {
  id             String   @id @default(uuid())
  number         String   @unique  /// "SRT-…"
  branchId       String
  saleId         String?
  customerId     String
  date           DateTime
  reason         String?
  refundMethod   RefundMethod /// CASH (payment out), REDUCE_DUE, STORE_CREDIT (⭐ advance), EXCHANGE
  subTotal       Decimal  @db.Decimal(15, 4)
  grandTotal     Decimal  @db.Decimal(15, 4)
  refundedAmount Decimal  @db.Decimal(15, 4) @default(0)
  paymentStatus  DocPaymentStatus
  note           String?
  items          SaleReturnItem[]
  createdBy      String
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@map("sale_returns")
}
model SaleReturnItem { id String @id @default(uuid())  returnId String  saleItemId String?  variantId String  serial String?  quantity Decimal @db.Decimal(15, 4)  unitPrice Decimal @db.Decimal(15, 4)  condition ItemCondition @default(RESELLABLE) /// ⭐ RESELLABLE, FAULTY
  @@map("sale_return_items") }

model WarrantyRequest { id String @id @default(uuid())  name String  phone String  message String  attachmentFileIds String[]  extra Json?  status ReviewStatus /// PENDING, APPROVED, REJECTED
  decidedBy String?  createdAt DateTime @default(now())  updatedAt DateTime @updatedAt  @@map("warranty_requests") }   /// Laravel "claims"
model WarrantyClaim { id String @id @default(uuid())  number String @unique  branchId String?  serial String  variantId String  saleId String?  reason String  warrantyEndDate DateTime? @db.Date  isWithinWarranty Boolean  status ReviewStatus  events WarrantyClaimEvent[] /// ⭐ timeline of status changes
  createdBy String  createdAt DateTime @default(now())  updatedAt DateTime @updatedAt  @@map("warranty_claims") }
model ProductVerification { id String @id @default(uuid())  name String  phone String  email String?  productId String?  barcode String?  shopName String?  invoiceFileId String?  postcode String?  address String?  districtId Int?  upazilaId Int?  unionId Int?  areaId Int?  status ReviewStatus  createdAt DateTime @default(now())  updatedAt DateTime @updatedAt  @@map("product_verifications") }
```
- **Return create** (one transaction, Idempotency-Key): check quantities against the sale lines (⭐ can't return more than was sold; Laravel didn't check), refund at the price actually paid (coupon share included) → `InventoryService.receive()` at the original cost (FAULTY → serial `DAMAGED`, not back in sellable stock) → `PostingService.saleReturn()` → refund payment or reduce due → `sale.returned` event (loyalty points taken back, step 26).
- **Update and delete (1:1):** reverse and re-apply, as in step 18.
- ⭐ EXCHANGE refund method: the return and a new sale in one call, with the return value used as payment on the new sale.
- ⭐ Warranty end date is calculated from `SaleItem.warrantyUntil` (step 18), so `GET /api/warranty/check/:serial` answers immediately.
- ⭐ The public storefront forms (warranty request, product verification) post to `@Public()` endpoints with rate limits and captcha, if the storefront moves to this API (step 25).
- Product verification uses upazila and union ids; add `Upazila` and `Union` geo tables (from the live DB tables `upazilas`, `unions`, `divisions`) to step 11's geo seed.

| Endpoint | Permission | Laravel |
|---|---|---|
| `/api/sale-returns` list/create/get/update/delete | `sale_returns:*` | `pos/sale-returns*` |
| `POST /api/sale-returns/:id/payments`, `GET /api/sale-returns/payments` | `payments:send`, `sale_returns:read` | `sale-return-payment/{id}`, `sale-return-transactions` |
| `GET /api/sale-returns/:id/invoice` | `sale_returns:read` | `sale-return-invoice-data/{id}` |
| `GET /api/sales/:id/returnable` | `sale_returns:write` | `selected/sale-return-search-product` |
| `/api/warranty-requests` CRUD, `PATCH /:id/status` | `warranties:*` | `ecommerce/warranties*`, `warranties/{id}/{action}` |
| `/api/warranty-claims` list/create, `PATCH /:id/status`, `GET /api/warranty/check/:serial` | `warranty_claims:*` | `ecommerce/warranty-claims*` |
| `/api/product-verifications` CRUD, `PATCH /:id/status` | `product_verifications:*` | `ecommerce/product-verifies*` |

### From step 15 (accounting)
- Post every money event with `PostingService.post(tx, { branchId, date, sourceType, sourceId, reference, memo, userId, lines })` inside the document's transaction (add the source type and its label to `ledger/journal-sources.ts`); undo with `PostingService.reverse()`. Never write journal lines directly. System accounts by key: `{ system: SystemAccount.RECEIVABLES }`; a payment method's money: `PostingService.moneyAccount(tx, method)` (a director's method gives the director's account).
- Lines on receivables, payables and the advance accounts carry `contactId`; money lines carry `paymentMethodId`. Take `lockContact(tx, contactId, branchId)` first whenever the document moves a contact's money, so it queues behind payments.
- `DocPaymentStatus` (`DUE`, `PARTIALLY_PAID`, `PAID`) already exists; `paymentStatusFor(total, paid)` gives it.
- A refund in cash is a payment out to a customer; "reduce due" is a posting against `RECEIVABLES`; ⭐ store credit is a customer advance (`CUSTOMER_ADVANCES`), which the next payment uses first.
- Sale return posting: Dr `SALES_RETURNS` / Cr `RECEIVABLES` (contact); stock back: Dr `INVENTORY` / Cr `COST_OF_GOODS_SOLD`.

### From step 18 (sales)
- `SaleItem.returnedQty` is yours to raise; sale edits and deletes refuse lines above 0. `cost` is the whole line's cost; a back-order still waiting (`pendingSerial`) has none and can't be returned.
- A serial can be on several sales (sold, traded in, sold again): return only the newest, as `SalesService.assertNewest()` finds it. A returned line no longer counts there.
- `warrantyUntil` is on the line. Units that came in as a trade-in stay off supplier returns.
- Sales are in `SettlementRegistry` (`SALE`). Decide whether care charges are given back.

## Tests
- E2e: returning 1 of 2 → a second return of 2 is rejected; refund to cash posts a payment out; faulty return doesn't come back as sellable stock; deleting a return restores the sale; warranty check shows in/out of warranty correctly.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] `/api/warranty-policies` is a plain list; products and claims don't link to a policy (the warranty end date comes from the sale line). **New** `ecommerce/warranty-claim/config`: a list of warranty policies (title, duration text such as "1 Year", terms, status) that products and claims refer to.
- [x] Warranty requests carry a ticket number (`WR-…`) and statuses `Pending`, `Processing`, `Resolved`, `Rejected` with an admin note.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (23)

- [x] `GET /api/admin/ecommerce/product-verifies` (ProductVerifyController@index)
- [x] `POST /api/admin/ecommerce/product-verifies` (ProductVerifyController@store)
- [x] `PATCH /api/admin/ecommerce/product-verifies/{productVerify}/{action}` (ProductVerifyController@productVerifyStatus)
- [x] `DELETE /api/admin/ecommerce/product-verifies/{product_verify}` (ProductVerifyController@destroy)
- [x] `GET /api/admin/ecommerce/product-verifies/{product_verify}` (ProductVerifyController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/product-verifies/{product_verify}` (ProductVerifyController@update)
- [x] `GET /api/admin/ecommerce/warranties` (WarrantyController@index)
- [x] `POST /api/admin/ecommerce/warranties` (WarrantyController@store)
- [x] `DELETE /api/admin/ecommerce/warranties/{warranty}` (WarrantyController@destroy)
- [x] `GET /api/admin/ecommerce/warranties/{warranty}` (WarrantyController@show)
- [x] `PUT|PATCH /api/admin/ecommerce/warranties/{warranty}` (WarrantyController@update)
- [x] `PATCH /api/admin/ecommerce/warranties/{warranty}/{action}` (WarrantyController@warrantyStatus)
- [x] `GET /api/admin/ecommerce/warranty-claims` (WarrantyClaimController@index)
- [x] `POST /api/admin/ecommerce/warranty-claims` (WarrantyClaimController@store)
- [x] `PATCH /api/admin/ecommerce/warranty-claims/{warrantyClaim}/{action}` (WarrantyClaimController@warrantyClaimStatus)
- [x] `GET /api/admin/pos/sale-return-invoice-data/{saleReturn}` (SaleReturnDownloadController@invoiceData)
- [x] `POST /api/admin/pos/sale-return-payment/{saleReturn}` (PurchasePaymentController@saleReturnPayment)
- [x] `GET /api/admin/pos/sale-return-transactions` (TransactionController@saleReturnTransaction)
- [x] `GET /api/admin/pos/sale-returns` (SaleReturnController@index)
- [x] `POST /api/admin/pos/sale-returns` (SaleReturnController@store)
- [x] `DELETE /api/admin/pos/sale-returns/{sale_return}` (SaleReturnController@destroy)
- [x] `GET /api/admin/pos/sale-returns/{sale_return}` (SaleReturnController@show)
- [x] `PUT|PATCH /api/admin/pos/sale-returns/{sale_return}` (SaleReturnController@update)

### Tables (5)

- [x] `claims` (legacy (no migration)): Ecommerce/Warranty/Warranty
- [x] `product_verifies` (legacy (no migration)): Ecommerce/ProductVerify/ProductVerify
- [x] `sale_return_items`: Pos/SaleReturn/SaleReturnItem
- [x] `sale_returns`: Pos/SaleReturn/SaleReturn
- [x] `warranty_claims`: Ecommerce/Warranty/WarrantyClaim

### Permissions (14)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_sale_returns` → `sale_returns:write`
- [x] `create_warranty_claims` → `warranties:write`
- [x] `delete_sale_returns` → `sale_returns:delete`
- [x] `delete_warranties` → `warranties:delete`
- [x] `download_sale_return_details` → `sale_returns:export`
- [x] `status_update_product_verifies` → `product_verifications:write`
- [x] `status_update_warranties` → `warranties:write`
- [x] `status_update_warranty_claims` → `warranties:write`
- [x] `update_sale_returns` → `sale_returns:write`
- [x] `update_warranties` → `warranties:write`
- [x] `view_product_verifies` → `product_verifications:read`
- [x] `view_sale_returns` → `sale_returns:read`
- [x] `view_warranties` → `warranties:read`
- [x] `view_warranty_claims` → `warranties:read`

</details>
