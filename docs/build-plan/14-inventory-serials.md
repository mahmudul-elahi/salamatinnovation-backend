# Step 14: Inventory and serials/IMEI

**Status:** ⬜ · **Depends on:** 12

## Goal
Know how many of each variant each branch holds, where every serial/IMEI unit is, and why every number changed. Also covers stock transfers between branches and damaged stock.

## Laravel code to read
- `stocks` (`tenant_id, product_id, product_variant_id, quantity`): one mutable row per shop and variant, changed with `increment`/`decrement` in sale, purchase, return, transfer and damage code
- `product_serials` (global: `serial_number, product_variant_id, product_id, status, max_retail_price, tenant_id, generated_by`) and `tenant_product_serials` (`tenant_id, product_serial_id, status`). Per-shop status values: **`purchase`** (in stock), **`sale_return`** (in stock again), `sale`, `purchase_return`, `transfer` (left this shop); global status `generated` = a pre-printed serial label not yet received
- `sale_product_temps` (`product_id, product_variant_id, serial_number, tenant_id`): serials parked during a sale
- `Pos/StockTransfer/StockTransferController.php`: `stock_transfers` (`from_tenant_id, to_tenant_id, reference_no, transfer_date, status draft|approved|cancelled, note, created_by, approved_by, cancelled_by`) + items **per serial** (`product_serial_id, quantity`); `approve` locks rows, checks each serial is in stock at the source (`purchase`/`sale_return`), sets the source row to `transfer`, upserts the destination row to `purchase`, and moves the stock count
- `Pos/DamageProduct/DamageProductController.php`: `damage_products` (`payment_method_id, tenant_id, reference_no, damage_date, status draft|approved|cancelled, note, created_by, approved_by, cancelled_by`) + items per serial; approve takes stock out
- `Pos/Stock/PurchasesStockController.php` (`purchase-stocks`), `pos/product-stock-calculations`, `landlord/product-serial-history`, `Filters/Pos/Product/ProductSerialFilter.php`
- Lookups: `selected/search-product-serial`, `selected/stock-transfer-search-serial`, `selected/product/variant-serial/{variantId}`, `selected/warehouses`
- `Console/Commands/Stock/RecalculateStock.php` (`stock:recalculate`: rebuild `stocks` from purchase − purchase return − sale + sale return ± transfers − damage)

## Laravel behaviour to match
1. **Stock list** per shop with purchase-based stock figures (`purchase-stocks`) and the calculation screen (`product-stock-calculations`).
2. **Transfers:** create a draft (pick serials from the source shop), approve (moves serials and stock in one transaction, row-locked), cancel (draft only), delete (draft only).
3. **Damages:** same draft → approve/cancel flow; approving removes the serials from stock.
4. **Serial history:** every movement of a serial across shops and documents.
5. **Generated serials:** labels printed before goods arrive (step 13) are recorded and become stock when received in a purchase.
6. **Recalculate stock** command for repair.

## NestJS design
⭐ An append-only movement table, with `StockLevel` as a cached total. Recalculating becomes a check that should always show no difference, instead of a repair tool.
```prisma
model StockLevel { branchId String  variantId String  quantity Decimal @db.Decimal(15, 4)  avgCost Decimal @db.Decimal(15, 4)  updatedAt DateTime @updatedAt  @@id([branchId, variantId])  @@map("stock_levels") }
model StockMovement {
  id           String      @id @default(uuid())
  branchId     String
  variantId    String
  quantity     Decimal     @db.Decimal(15, 4) /// + in, - out
  unitCost     Decimal     @db.Decimal(15, 4)
  reason       StockReason /// OPENING, PURCHASE, PURCHASE_RETURN, SALE, SALE_RETURN, EXCHANGE_IN, TRANSFER_OUT, TRANSFER_IN, DAMAGE, ADJUSTMENT
  sourceType   String
  sourceId     String
  sourceLineId String?
  createdBy    String
  createdAt    DateTime    @default(now())
  @@index([branchId, variantId, createdAt])
  @@index([sourceType, sourceId])
  @@map("stock_movements")
}
/// One physical unit. Laravel product_serials + tenant_product_serials in one row.
model SerialUnit {
  id         String       @id @default(uuid())
  serial     String       @unique
  variantId  String
  branchId   String?      /// where it is now
  status     SerialStatus /// GENERATED, IN_STOCK, SOLD, RETURNED_TO_SUPPLIER, TRANSFERRED_OUT (never final; replaced by the destination), DAMAGED
  unitCost   Decimal?     @db.Decimal(15, 4)
  mrp        Decimal?     @db.Decimal(15, 4) /// Laravel max_retail_price per serial
  generatedBy String?
  events     SerialEvent[]
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
  @@index([variantId, branchId, status])
  @@map("serial_units")
}
model SerialEvent { id String @id @default(uuid())  serialUnitId String  type String /// GENERATED, PURCHASED, SOLD, SALE_RETURNED, PURCHASE_RETURNED, TRANSFERRED, DAMAGED
  fromBranchId String?  toBranchId String?  sourceType String  sourceId String  createdBy String  createdAt DateTime @default(now())  @@index([serialUnitId])  @@map("serial_events") }

model StockTransfer { id String @id @default(uuid())  number String @unique  referenceNo String?  fromBranchId String  toBranchId String  date DateTime @db.Date  status ApprovalStatus /// DRAFT, APPROVED, CANCELLED
  note String?  items StockTransferItem[]  createdBy String  approvedBy String?  cancelledBy String?  createdAt DateTime @default(now())  updatedAt DateTime @updatedAt  @@map("stock_transfers") }
model StockTransferItem { id String @id @default(uuid())  transferId String  variantId String  serialUnitId String?  quantity Decimal @db.Decimal(15, 4)  @@map("stock_transfer_items") }
model StockAdjustment { id String @id @default(uuid())  number String @unique  referenceNo String?  branchId String  type AdjustmentType /// DAMAGE (Laravel damage_products), LOSS, FOUND, COUNT_CORRECTION, OPENING
  date DateTime @db.Date  status ApprovalStatus  paymentMethodId String? /// kept from Laravel damage_products
  note String?  items StockAdjustmentItem[]  createdBy String  approvedBy String?  cancelledBy String?  createdAt DateTime @default(now())  updatedAt DateTime @updatedAt  @@map("stock_adjustments") }
model StockAdjustmentItem { id String @id @default(uuid())  adjustmentId String  variantId String  serialUnitId String?  quantity Decimal @db.Decimal(15, 4)  @@map("stock_adjustment_items") }
```
**`InventoryService` is the only code that writes these tables:** `receive`, `issue`, `transfer`, `adjust`, `assertSerialsAvailable`, `generateSerials`. It row-locks `StockLevel` and `SerialUnit` (`SELECT … FOR UPDATE`) before taking stock out. Products with `tracking = SERIAL` must have one serial per unit. Negative stock is refused unless the branch setting `inventory.allowNegativeStock` is on. ⭐ It also keeps a weighted average cost per branch, so profit (step 21) is exact.

⭐ Non-serial products can also be transferred and damaged by quantity (Laravel only supported serials).
⚠️ Owner decision (optional): a two-stage transfer (send → receive at the destination, with an "in transit" status). Default is the Laravel behaviour (approve moves everything at once).

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET /api/stock?branchId=&search=&categoryId=&lowStock=` | `inventory:read` | `purchase-stocks`, `product-stock-calculations` |
| `GET /api/stock/movements?variantId=&from=&to=&reason=` | `inventory:read` | ⭐ new |
| `GET /api/serials?search=&status=&branchId=`, `GET /api/serials/:serial/history` | `inventory:read` | `product-serial-history` |
| `/api/stock-transfers` list/create/get/delete, `POST /:id/approve`, `POST /:id/cancel` | `stock_transfers:read`, `:write`, `:approve`, `:delete` | `landlord/stock-transfers*` |
| `/api/stock-adjustments?type=DAMAGE` list/create/get/delete, `POST /:id/approve`, `/cancel` | `stock_adjustments:*` | `landlord/damage-products*` |
| `POST /api/stock/verify` (levels vs sum of movements; report differences) | `inventory:admin` | `stock:recalculate` |
| Lookups `serials?variantId=&branchId=&status=IN_STOCK&search=`, `transfer-serials?fromBranchId=`, `warehouses` | signed in | `search-product-serial`, `stock-transfer-search-serial`, `product/variant-serial/{variantId}`, `warehouses` |

### Moved here from step 13 (serial barcodes)
Step 13 built variant barcodes and labels; the routes that work on serials come here:
- `barcode-generates` (list generated serials), `product-barcode-generate` for serials (pre-generate `GENERATED` serials, automatically or typed in), `product-barcodes` and `DELETE product/barcodes/{barcode}` (list and delete unreceived generated serials), `product-print-barcodes` and `barcode-generated-pdf` (print them, recording `Printed` with who and when).
- Document kind `barcodes.serials`: reuse `src/modules/product-content/barcodes/label-sheet.ts` (`labelSheet()` with `qrImage` per label: the QR links to `https://www.salamatinnovation.com/product/verify?serial_number=…`, as Laravel's serial label did) and the `label-60x40` / `a4-3x8` layouts. The caption is the serial number; Laravel's serial label also showed the warranty in months.
- Permissions: `barcodes:read` to print, `barcodes:write` to generate, add `barcodes:delete`; `view_product_serial_history` → the unit history above.

## Tests
- Unit: average cost maths; serial count rules.
- E2e: approving a transfer moves serials and counts; approving twice → 400; a serial sold meanwhile → 400 with its number; two parallel issues of the last unit → one 409; `stock/verify` shows no difference after 200 random operations.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] **New** `pos/barcodes/barcode-history`: one row per event of a unit (`Generated`, `Printed`, `Received` with supplier and cost, `Transferred` from/to with **handed over by** and **received by** employees, `Sold` with customer and price), filterable by date, type, location, product, and a merged journey per unit.
- [ ] **New** Editing a unit's MRP or location is logged field by field (old value, new value, who, when).
- [ ] `inventory/operations/{stock-transfers,damage-products}`: draft → approve/cancel as planned; references `ST-000353`, `DMG-000002`.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (15)

- [ ] `GET /api/admin/landlord/damage-products` (DamageProductController@index)
- [ ] `POST /api/admin/landlord/damage-products` (DamageProductController@store)
- [ ] `DELETE /api/admin/landlord/damage-products/{damageProduct}` (DamageProductController@destroy)
- [ ] `GET /api/admin/landlord/damage-products/{damageProduct}` (DamageProductController@show)
- [ ] `POST /api/admin/landlord/damage-products/{damageProduct}/approve` (DamageProductController@approve)
- [ ] `POST /api/admin/landlord/damage-products/{damageProduct}/cancel` (DamageProductController@cancel)
- [ ] `GET /api/admin/landlord/product-serial-history` (ProductBarcodeController@productSerialHistory)
- [ ] `GET /api/admin/landlord/stock-transfers` (StockTransferController@index)
- [ ] `POST /api/admin/landlord/stock-transfers` (StockTransferController@store)
- [ ] `DELETE /api/admin/landlord/stock-transfers/{stockTransfer}` (StockTransferController@destroy)
- [ ] `GET /api/admin/landlord/stock-transfers/{stockTransfer}` (StockTransferController@show)
- [ ] `POST /api/admin/landlord/stock-transfers/{stockTransfer}/approve` (StockTransferController@approve)
- [ ] `POST /api/admin/landlord/stock-transfers/{stockTransfer}/cancel` (StockTransferController@cancel)
- [ ] `GET /api/admin/pos/product-stock-calculations` (PurchasesStockController@stockCalculation)
- [ ] `GET /api/admin/pos/purchase-stocks` (PurchasesStockController@purchaseStock)

### Tables (8)

- [ ] `damage_product_items`: Pos/DamageProduct/DamageProductItem
- [ ] `damage_products`: Pos/DamageProduct/DamageProduct
- [ ] `product_serials`: Pos/Product/ProductSerial
- [ ] `sale_product_temps`: Pos/Sale/SaleProductTemp
- [ ] `stock_transfer_items`: Pos/StockTransfer/StockTransferItem
- [ ] `stock_transfers`: Pos/StockTransfer/StockTransfer
- [ ] `stocks`: Pos/Stock/Stock
- [ ] `tenant_product_serials`: Pos/Product/TenantProductSerial

### Permissions (10)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `approve_damage_products` → `stock_adjustments:approve`
- [ ] `approve_stock_transfers` → `stock_transfers:approve`
- [ ] `cancel_damage_products` → `stock_adjustments:cancel`
- [ ] `cancel_stock_transfers` → `stock_transfers:cancel`
- [ ] `create_damage_products` → `stock_adjustments:write`
- [ ] `create_stock_transfers` → `stock_transfers:write`
- [ ] `delete_damage_products` → `stock_adjustments:delete`
- [ ] `delete_stock_transfers` → `stock_transfers:delete`
- [ ] `view_damage_products` → `stock_adjustments:read`
- [ ] `view_stock_transfers` → `stock_transfers:read`

</details>
