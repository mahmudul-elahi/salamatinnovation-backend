# Step 25: Online orders, online payments, order confirmation

**Status:** ✅ Done (2026-12-08) · **Depends on:** 18

## What exists
- `src/modules/orders/`: orders, lines, statuses, approval into sales, payments and gateways (SSLCommerz, bKash), webhooks, order confirmations, carts and wishlists.
- `src/modules/storefront/`: the website's API: customer accounts and sign-in, addresses, cart, wishlist, checkout, guest orders, paying, tracking.
- Settings groups `orders` (gateways, sign-in, storefront address) and `delivery` (charges).
- See the README sections "Online orders" and "Storefront API". The design below is the original plan; where they differ, the code and this part are right.

## Decisions
**Storefront: option A** (owner, 2026-12-08). This API takes over the storefront endpoints and `tekzo-api` is retired. Its routes are planned in [coverage/storefront-api.md](coverage/storefront-api.md).

Different from Laravel:
- **An order belongs to no branch until it is approved**, so everyone with `orders:read` sees all orders. One order can be filled from several branches: one sale per branch.
- **Lines change only before approval.** Laravel also allowed it afterwards and left the sale as it was.
- **`changeamount` is replaced by payments.** At most the amount due can be received.
- **Approving needs a pending or confirmed order.** An approved order is cancelled by deleting its sales first, and returned through a sale return.
- **A confirmed order can set stock aside in a branch.** Counter sales, purchase returns and transfers then cannot take it, unless negative stock is allowed.
- **Gateway messages are never trusted.** Each one is saved once, then the gateway is asked what was paid.
- **Money before approval is only noted on the order.** It reaches the books when the order becomes a sale. So a cash advance in the drawer does not match that day's closing.
- **Money paid online after approval** shows on the order; staff book it on the sale (`/book`).
- **A refund is only noted.** No money is sent.
- **Confirmations take catalogue products only**, no free-text lines.
- **Guest checkout makes no account** and emails no password. Guests open their order with a secret link. An order moves into an account once that email address is confirmed.
- **Product verification search** shows only the product, status and date.

Not built here: loyalty and coupons (26), profile picture, reviews and the dashboard's devices (27), SMS codes, courier tracking and editing area delivery charges (28).

## Decide first: the storefront (decided: A)
The storefront API (`tekzo/tekzo-api`, Laravel, 136 routes) **creates** orders, carts, wishlists, reviews, coupon logs and points in the same MySQL database. `reviews`, `point_transactions`, `order_payment_histories`, carts and wishlists come from its migrations. `orders` has no migration in either app (legacy schema). See the "Created by" column in [coverage/data.md](coverage/data.md). Choose one before building this step, and write the choice here:
- **A (recommended):** this API takes over the storefront endpoints too (a separate `storefront` module with public and customer-auth routes), and `tekzo-api` is retired. Needs a second parity plan for tekzo-api's 136 routes.
- **B:** `tekzo-api` stays. It calls this API for stock, prices, coupons and order creation (service token), and stops writing to shared tables.
- **C (temporary):** both apps keep sharing one database during the switch. This is impossible with MySQL → PostgreSQL unless `tekzo-api` moves to PostgreSQL too. Avoid it.

## Laravel code to read
- `Ecommerce/Order/OrderController.php` (all of it), `Filters/Ecommerce/Order/OrderFilter.php`, `Observers/OrderObserver.php`, view `ecommerce/pdf/order_invoice`
- Fields:
  - `orders` (`contact_id, tenant_id, customer_id, shipping_address_id, payment_method, payment_type, transaction_id, payment_status, address, recipient_name, recipient_phone, area_id, new_district_id, total_booking_amount, sub_total, discount_total, payable_amount, due_amount, shipping_charge, coupon_code, discount_amount, grand_total, invoice_number, customer_note, custom_value, note, status, role`)
  - `order_lists` (`order_id, product_id, product_variant_id, pre_owned_id, product_price, final_price, discount_type, discount_value, discount_amount, discount_total, quantity, purchase_point, status, gift_product_id, gift_product_variant_id, product_care_id, pre_owned_care_id`)
  - `order_payment_histories`
- `StatusEnum` and the action map in `orderStatus`: `cancel`→3, `confirm`→13, `hold`→14, `resume`→2 (pending), `approved`→4, `processing`→5, `onway`→6, `complete`→7, `return`→9; `changeamount` sets payable = grand total and due = 0; **an order that is approved, processing, on the way or complete can't be cancelled or returned**
- `approveOrderWithSerials` (`orders/order-status/{order}/approved`): pick the shop and serials, then the order becomes a POS sale (`SaleService::orderCreateSale`, serial checks)
- Payments: `Ecommerce/SslCommerz/SslCommerzController.php` (`POST /api/ipn`), `Services/SSCommerz/SSLCommerzPaymentService.php` (`processCallback` validates and marks success/failure, `checkTransactionStatus`), `Library/SslCommerz/*`, `OnlinePaymentStatusEnum` (Pending 0 … Refunded 8), `orders/sslcommerz/check-status`
- Order confirmation (phone/social orders): `Pos/OrderConfirmation/{OrderConfirmationController, OrderConfirmationOptionController}.php`, `Filters/Pos/OrderConfirmation/*`. Fields: `order_confirmations` (`date, confirmation_date, order_id, contact_id, customer_name, mobile, address, source_media, order_type, order_person_id, advance_media_id, advance_amount, selling_price, shipping_charge, cod, note, delivery_status_id, invoice_no, delivery_by_id, track_url, delivery_note, created_by`), items (`product_id, product_variant_id, custom_product, quantity, unit_price`), options (`type advance_media|delivery_status|delivery_by|…, name, color, sort_order, status`). A new confirmation **creates a real Order** (COD, status Confirmed, no shop yet); `confirm` sets the confirmation date; `delivery` sets delivery status, courier, invoice no, tracking URL and note.
- Loyalty on completion: step 26.

## Laravel behaviour to match
1. Orders list with filters; detail; invoice data and PDF; update (address, recipient, notes, charges); delete.
2. Edit lines before fulfilment: add item, delete item, change a line's variant, change a gift item. Totals are recalculated (`shiftOrderTotals`), and care-plan charges are handled (`resolveOrderCareCharges`).
3. Status actions with the guard above; `changeamount`.
4. Receive an amount (≤ grand total) → payment history, payable and due.
5. Approve with serials → POS sale in the chosen shop.
6. SSLCommerz IPN and manual status re-check.
7. Pre-booking: `booking_amount` per product × qty = `total_booking_amount`, paid upfront.
8. Order confirmation CRUD + options CRUD + confirm + delivery update; creating one raises an order.

## NestJS design
```prisma
model Order {
  id             String   @id @default(uuid())
  number         String   @unique
  customerId     String
  branchId       String?  /// fulfilling shop, chosen at approval
  status         OrderStatus /// PENDING, CONFIRMED, HOLD, APPROVED, PROCESSING, ON_THE_WAY, COMPLETE, CANCELLED, REJECTED, RETURNED
  paymentMethod  String   /// COD, SSLCOMMERZ, ...
  paymentType    String?  /// FULL, BOOKING
  paymentStatus  OnlinePaymentStatus
  subTotal       Decimal  @db.Decimal(15, 4)
  discountTotal  Decimal  @db.Decimal(15, 4)
  couponCode     String?
  couponDiscount Decimal  @db.Decimal(15, 4) @default(0)
  shippingCharge Decimal  @db.Decimal(15, 4)
  bookingTotal   Decimal  @db.Decimal(15, 4) @default(0)
  grandTotal     Decimal  @db.Decimal(15, 4)
  payableAmount  Decimal  @db.Decimal(15, 4)
  paidAmount     Decimal  @db.Decimal(15, 4) @default(0)
  dueAmount      Decimal  @db.Decimal(15, 4)
  recipientName  String
  recipientPhone String
  address        String
  districtId     Int?
  areaId         Int?
  customerNote   String?
  note           String?
  customValue    Json?
  source         OrderSource @default(STOREFRONT) /// STOREFRONT, CONFIRMATION (phone/social), POS
  saleId         String?  @unique
  items          OrderItem[]
  history        OrderStatusHistory[]
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@index([status, createdAt])
  @@map("orders")
}
model OrderItem { id String @id @default(uuid())  orderId String  variantId String?  preOwnedId String?  quantity Int  unitPrice Decimal @db.Decimal(15, 4)  finalPrice Decimal @db.Decimal(15, 4)  discountType DiscountType?  discountValue Decimal? @db.Decimal(15, 4)  discountAmount Decimal @db.Decimal(15, 4) @default(0)  purchasePoint Int @default(0)  giftRuleId String?  giftVariantId String?  carePlanId String?  preOwnedCareId String?  @@map("order_items") }
model OrderPayment { id String @id @default(uuid())  orderId String  gateway String  tranId String? @unique  amount Decimal @db.Decimal(15, 4)  status OnlinePaymentStatus  raw Json?  receivedBy String?  createdAt DateTime @default(now())  @@map("order_payments") }
model OrderStatusHistory { id String @id @default(uuid())  orderId String  from OrderStatus?  to OrderStatus  note String?  by String?  at DateTime @default(now())  @@map("order_status_history") }
model WebhookEvent { id String @id @default(uuid())  provider String  externalId String  payload Json  receivedAt DateTime @default(now())  processedAt DateTime?  error String?  @@unique([provider, externalId])  @@map("webhook_events") }
model OrderConfirmation { /* fields as in Laravel, with items and orderId */ }
model OrderConfirmationOption { id String @id @default(uuid())  type String  name String  color String?  sortOrder Int @default(0)  isActive Boolean @default(true)  @@map("order_confirmation_options") }
```
- `OrderStateMachine`: the Laravel action → status table and guards in one place, with a history row for each change. ⭐ Releasing reserved stock on cancel (below).
- **Approve with serials** → `SalesService.create({ channel: ONLINE_ORDER, orderId, … })` (step 18), with order payments carried over as sale payments.
- ⭐ **Stock reservation:** a confirmed order reserves stock in the chosen branch (a `StockLevel.reserved` column, step 14), so online and POS don't sell the same unit.
- ⭐ **Webhooks are stored first and processed by a queue** (`WebhookEvent`), so they are idempotent and can be replayed. The gateway sits behind a `PaymentGateway` interface (SSLCommerz now; bKash/Nagad later).
- ⭐ Unpaid gateway orders are cancelled after N minutes (setting).

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET /api/orders`, `GET /:id`, `PATCH /:id`, `DELETE /:id` | `orders:read`, `orders:write`, `orders:delete` | `ecommerce/orders*` |
| `POST /api/orders/:id/items`, `DELETE /api/orders/:id/items/:itemId`, `PATCH /api/orders/:id/items/:itemId` (variant), `PATCH /api/orders/:id/gift-item` | `orders:write` | `add-item`, `items/{itemId}`, `update-item-variant`, `update-gift-item` |
| `POST /api/orders/:id/status` `{ action }` (cancel, confirm, hold, resume, approved, processing, onway, complete, return, changeamount) | `orders:status` | `orders/{order}/{action}` |
| `POST /api/orders/:id/approve` `{ branchId, serials }` | `orders:approve` + `sales:write` | `orders/order-status/{order}/approved` |
| `POST /api/orders/:id/payments` | `orders:receive_amount` | `orders/{order}/receive-amount` |
| `GET /api/orders/:id/invoice` | `orders:read` | `order-invoice-data/{order}` |
| `POST /api/webhooks/sslcommerz` (public), `GET /api/orders/:id/payment-status` | public / `orders:read` | `POST /api/ipn`, `orders/sslcommerz/check-status` |
| `/api/order-confirmations` CRUD, `PATCH /:id/confirm`, `PATCH /:id/delivery` | `order_confirmations:*` | `landlord/order-confirmations*` |
| `/api/order-confirmation-options` CRUD; lookup `order-confirmation-options?type=` | `order_confirmations:write` | `landlord/order-confirmation-options*`, `selected/order-confirmation-options` |

## Moved here from step 11
- The online customer's tabs: `GET /api/contacts/:id/{cart,wishlist,orders,reviews,loyalty-history,sell-requests}` (Laravel `online-contacts/{id}/cart`, `wishlist`, `orders`, `reviews`, `elite-histories`, `sell-device-requests`), read from wherever the storefront data lives (see "Decide first"), with a new `online_customers:read` permission. Online customers are contacts with `isOnline = true` (origin STOREFRONT); their saved addresses already exist (`/api/contacts/:id/addresses`).
- Register timeline sources for orders and order confirmations with `ContactTimelineRegistry` (see step 11).

### From step 18 (sales)
- Turn an order into a sale with `SalesService.create()`; add the order link to `Sale`.

### From step 19 (returns, warranty)
- Public storefront forms for warranty requests and product verifications (rate limit and captcha) go through the services in `src/modules/after-sales/`.

## Tests
- Unit: state machine (every action from every status, guard included); totals after add/remove/change line.
- E2e: confirmation → order; approve with serials → sale with payments; cancel after approval → 400; the same IPN twice → processed once; receive amount > grand total → 422.

## Laravel tests to port (checked 2026-12-02)
_From `salamat-pos/tests`; copy each case as a NestJS test with the same expectation._

- [x] Order confirmation (`tests/Feature/Http/Controllers/Pos/OrderConfirmation/OrderConfirmationControllerTest.php`): refuses an order without a delivery address (422); the raised order's due is the total minus the advance, even when COD is blank; a catalogue line is stored at its **regular price** with the agreed discount (discount per unit = regular − agreed price, regular = max(agreed, variant regular price)); no discount when the agreed price is not below the regular price; editing the confirmation carries the new totals and address to its order **while the order is still Confirmed**; once the order is approved (or anything past Confirmed) it is left alone.
- [x] Delivery address (`tests/Feature/Models/Ecommerce/Order/OrderTest.php`): when the order has no address of its own, use the saved shipping address it points to; once the order has its own copy, later changes to the saved address do not change it; the address joins the typed street with area, thana, district and postcode without repeating parts typed in the street (step 11's address rule). → every order here stores its own address, so only the import (step 30) reads the saved one; the joining rule is tested in step 11

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (26)

- [x] `GET /api/admin/ecommerce/order-invoice-data/{order}` (OrderController@orderInvoiceData) → GET /api/orders/:id, /:id/invoice (PDF)
- [x] `GET /api/admin/ecommerce/orders` (OrderController@index) → GET /api/orders
- [x] `POST /api/admin/ecommerce/orders/order-status/{order}/approved` (OrderController@approveOrderWithSerials) → POST /api/orders/:id/approve
- [x] `GET /api/admin/ecommerce/orders/sslcommerz/check-status` (OrderController@checkTransactionStatus) → POST /api/orders/:id/payments/check
- [x] `DELETE /api/admin/ecommerce/orders/{order}` (OrderController@destroy) → DELETE /api/orders/:id
- [x] `GET /api/admin/ecommerce/orders/{order}` (OrderController@edit) → GET /api/orders/:id
- [x] `PATCH /api/admin/ecommerce/orders/{order}` (OrderController@update) → PATCH /api/orders/:id
- [x] `POST /api/admin/ecommerce/orders/{order}/add-item` (OrderController@addItem) → POST /api/orders/:id/items
- [x] `DELETE /api/admin/ecommerce/orders/{order}/items/{itemId}` (OrderController@deleteItem) → DELETE /api/orders/:id/items/:itemId
- [x] `PATCH /api/admin/ecommerce/orders/{order}/receive-amount` (OrderController@receiveAmount) → POST /api/orders/:id/payments
- [x] `PATCH /api/admin/ecommerce/orders/{order}/update-gift-item` (OrderController@updateGiftItem) → PATCH /api/orders/:id/items/:itemId
- [x] `PATCH /api/admin/ecommerce/orders/{order}/update-item-variant` (OrderController@updateItemVariant) → PATCH /api/orders/:id/items/:itemId
- [x] `PATCH /api/admin/ecommerce/orders/{order}/{action}` (OrderController@orderStatus) → POST /api/orders/:id/status (`changeamount` replaced by payments)
- [x] `GET /api/admin/landlord/order-confirmation-options` (OrderConfirmationOptionController@index) → GET /api/order-confirmation-options
- [x] `POST /api/admin/landlord/order-confirmation-options` (OrderConfirmationOptionController@store) → POST /api/order-confirmation-options
- [x] `DELETE /api/admin/landlord/order-confirmation-options/{order_confirmation_option}` (OrderConfirmationOptionController@destroy) → DELETE /api/order-confirmation-options/:id
- [x] `GET /api/admin/landlord/order-confirmation-options/{order_confirmation_option}` (OrderConfirmationOptionController@show) → GET /api/order-confirmation-options (in the list)
- [x] `PUT|PATCH /api/admin/landlord/order-confirmation-options/{order_confirmation_option}` (OrderConfirmationOptionController@update) → PATCH /api/order-confirmation-options/:id
- [x] `GET /api/admin/landlord/order-confirmations` (OrderConfirmationController@index) → GET /api/order-confirmations
- [x] `POST /api/admin/landlord/order-confirmations` (OrderConfirmationController@store) → POST /api/order-confirmations
- [x] `PATCH /api/admin/landlord/order-confirmations/{orderConfirmation}/confirm` (OrderConfirmationController@confirm) → PATCH /api/order-confirmations/:id/confirm
- [x] `PATCH /api/admin/landlord/order-confirmations/{orderConfirmation}/delivery` (OrderConfirmationController@delivery) → PATCH /api/order-confirmations/:id/delivery
- [x] `DELETE /api/admin/landlord/order-confirmations/{order_confirmation}` (OrderConfirmationController@destroy) → DELETE /api/order-confirmations/:id
- [x] `GET /api/admin/landlord/order-confirmations/{order_confirmation}` (OrderConfirmationController@show) → GET /api/order-confirmations/:id
- [x] `PUT|PATCH /api/admin/landlord/order-confirmations/{order_confirmation}` (OrderConfirmationController@update) → PUT /api/order-confirmations/:id
- [x] `POST /api/ipn` (SslCommerzController@ipn) → POST /api/webhooks/sslcommerz

### Tables (6)

- [x] `order_confirmation_items`: Pos/OrderConfirmation/OrderConfirmationItem → `order_items` (a confirmation and its order share their lines)
- [x] `order_confirmation_options`: Pos/OrderConfirmation/OrderConfirmationOption
- [x] `order_confirmations`: Pos/OrderConfirmation/OrderConfirmation
- [x] `order_lists`: Ecommerce/Order/OrderList → `order_items`
- [x] `order_payment_histories` (storefront (tekzo-api)): Ecommerce/Order/OrderPaymentHistory → `order_payments`
- [x] `orders` (legacy (no migration)): Ecommerce/Order/Order

### Permissions (19)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `approved_order_status` → `orders:approve`
- [x] `create_order_confirmation_options` → `order_confirmations:write`
- [x] `create_order_confirmations` → `order_confirmations:write`
- [x] `create_order_items` → `orders:write`
- [x] `delete_order_confirmation_options` → `order_confirmations:delete`
- [x] `delete_order_confirmations` → `order_confirmations:delete`
- [x] `delete_order_items` → `orders:write`
- [x] `received_order_amount` → `orders:receive`
- [x] `status_orders_check_sslcommerz` → `orders:write`
- [x] `update_order_confirmation_deliveries` → `order_confirmations:write`
- [x] `update_order_confirmation_options` → `order_confirmations:write`
- [x] `update_order_confirmations` → `order_confirmations:write`
- [x] `update_order_gift_item_variant` → `orders:write`
- [x] `update_order_item_variant` → `orders:write`
- [x] `update_order_status` → `orders:status`
- [x] `view_order_confirmation_options` → `order_confirmations:read`
- [x] `view_order_confirmations` → `order_confirmations:read`
- [x] `view_order_details` → `orders:read`
- [x] `view_orders` → `orders:read`

</details>
