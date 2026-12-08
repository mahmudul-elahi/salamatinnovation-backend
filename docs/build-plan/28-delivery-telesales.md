# Step 28: Couriers, fraud check, delivery charges, telesales

**Status:** ✅ Done (2026-12-08) · **Depends on:** 18, 25

## What exists
- `src/modules/couriers/`: one adapter per courier (`adapters/`), `shipments.service.ts` (book, list, track, take over news), `courier-webhooks.service.ts`, `courier-imports.service.ts` (Pathao sync, Steadfast file), `fraud-check.service.ts`.
- `src/modules/delivery/` (charges per area), `src/modules/telesales/`, `src/infrastructure/sms/` (REVE SMS), phone codes in `src/modules/storefront/`.
- `prisma/schema/delivery.prisma`, migration `20261216100000_delivery_telesales`.
- See the README sections "Couriers and delivery" and "Telesales". The design below is the original plan; where they differ, the code and this part are right.

## Decisions
Different from Laravel or the plan:
- **A second booking is refused** while the sale has a parcel that is not cancelled or returned; `again: true` books anyway. Laravel booked again and forgot the first consignment.
- **Every parcel has a `state`** next to the courier's own words, so lists, fraud checks and the website treat the couriers alike.
- **Old news never undoes newer news.** A late message only joins the history.
- **A failed pick-up does not count against the customer** in fraud checks; Laravel counted it as cancelled.
- **Fraud checks** use the parcels known here and bdcourier.com (kept a day). The PHP package that signed in to the couriers' own merchant sites is dropped: bdcourier.com covers them.
- **The Pathao sync runs in the background**, since it can take hundreds of requests.
- **Whole taka** are collected: Pathao takes no decimals.
- **`telesale-customers` is the `contacts` lookup**, which gives name, phone and address.
- **Guests' phone codes** are enforced by the API when `guestPhoneCodeRequired` (orders settings) is on. In tekzo-api only the website's page asked for them. Off by default.
- **SMS limits:** one code a minute and five a day per number, Bangladeshi mobiles only, and a daily total (`dailyLimit`).
- **No circuit breaker:** calls stop after 20 seconds, and only an expired Pathao token is tried again. A repeated booking could send two riders.
- **New:** one charge for a whole district or thana.

Not built: booking the couriers' cash-on-delivery payouts in the accounts (optional in the plan). Record them as customer payments.

## Goal
Book deliveries with Pathao, Steadfast and RedX from a sale, track them (polling and webhooks), import and sync courier orders, check a phone number's courier history for fraud risk, manage delivery charges, and run telesales (outbound calls with results).

## Laravel code to read
- `Services/Courier/{PathaoService, SteadfastService, RedxService}.php` (token cached 1 h for Pathao; `getStores`, `getCities`, `getZones`, `getAreas`, `createOrder`, `getOrderInfo`, `trackingUrl`, `getOrdersPage`…), controllers `Pos/Courier/{PathaoController, SteadfastController, RedxController, CourierOrderController, BdCourierController}.php`, `Filters/Pos/Courier/CourierOrderFilter.php`
- `courier_orders` (`sale_id, created_by, provider, store_id, store_name, consignment_id, tracking_code, merchant_order_id, recipient_name, recipient_phone, recipient_alternative_phone, recipient_address, recipient_district, recipient_thana, recipient_email, recipient_city_id/_name, recipient_zone_id/_name, recipient_area_id/_name, item_type, delivery_type, item_quantity, item_weight, amount_to_collect, special_instruction, item_description, is_exchange, status, payment_status, delivery_fee, discount, raw_response, courier_created_at, courier_updated_at`)
- Webhooks `POST /api/webhooks/{pathao,steadfast,redx}` (update status, payment status and fee)
- Fraud: `Services/Courier/FraudCheckService.php` + `BdCourierApiService.php` + package `azmolla/fraud-checker-bd-courier-laravel`. For a phone: success/cancel/total per courier → **risk = safe if total 0; danger if cancel/total ≥ 0.5; warning if ≥ 0.2; else safe**. Cached in `fraud_check_records`. `bdcourier/check-fraud` (cached) and `check-fraud-api` (live).
- Delivery charges: `Landlord/Setting/DeliveryCharge/{DeliveryChargeSettingController (inside_dhaka_charge, outside_dhaka_charge), AreaShippingChargeController (charge per area)}.php`
- Telesales: `Pos/Telesale/{TelesaleController, TelesaleResultController}.php`, `Filters/Pos/Telesale/TelesaleFilter.php`; `telesales` (`date, contact_id, is_existing_customer, customer_name, customer_number, address, product_id, custom_product, media, note, telesale_result_id, salesman_id, created_by`), `telesale_results` (`name, color, sort_order, status`); `telesales/check-number` (is this number an existing customer?), `PATCH telesales/{id}/result`; lookups `selected/telesale-customers`, `selected/telesale-results`
- Permissions group `couriers` (22, one per screen and provider)

## Laravel behaviour to match
1. **Per provider:** location lookups (Pathao cities → zones → areas, stores; Steadfast districts → thanas; RedX areas, stores); create an order from a sale (`sales/{id}/pathao-order`, `steadfast-order`, `redx-order`) with recipient details from the sale; list orders; track by consignment id; Pathao sync (pull orders from the courier); Steadfast import (file).
2. **All courier orders** in one list (`courier-orders`) with filters.
3. **Webhooks** update status, payment status and delivery fee.
4. **Fraud check** by phone (cached or live) with the risk levels above.
5. **Delivery charges:** inside/outside Dhaka flat charges, and per-area charges.
6. **Telesales:** log a call (existing customer or new number, product or custom product, media, note, salesman), set a result, check a number, manage result types (name, colour, order).

## NestJS design
```prisma
model Shipment {
  id               String   @id @default(uuid())
  provider         CourierProvider /// PATHAO, STEADFAST, REDX
  saleId           String?
  orderId          String?
  branchId         String
  storeId          String?
  storeName        String?
  consignmentId    String?  @unique
  trackingCode     String?
  merchantOrderId  String?
  recipient        Json     /// name, phone, altPhone, email, address, district, thana, city/zone/area ids and names
  itemType         String?
  deliveryType     String?
  itemQuantity     Int?
  itemWeight       Decimal? @db.Decimal(10, 3)
  amountToCollect  Decimal  @db.Decimal(15, 4)
  specialInstruction String?
  itemDescription  String?
  isExchange       Boolean  @default(false)
  status           String
  paymentStatus    String?
  deliveryFee      Decimal? @db.Decimal(15, 4)
  discount         Decimal? @db.Decimal(15, 4)
  raw              Json?
  courierCreatedAt DateTime?
  courierUpdatedAt DateTime?
  events           ShipmentEvent[] /// ⭐ status history
  createdBy        String
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
  @@map("shipments")
}
model FraudCheck { phone String @id  result Json  riskLevel String  checkedAt DateTime  @@map("fraud_checks") }
model Telesale { id String @id @default(uuid())  date DateTime @db.Date  contactId String?  isExistingCustomer Boolean  customerName String?  customerPhone String  address String?  productId String?  customProduct String?  media String?  note String?  resultId String?  salesmanId String?  createdBy String  createdAt DateTime @default(now())  updatedAt DateTime @updatedAt  @@map("telesales") }
model TelesaleResult { id String @id @default(uuid())  name String  color String?  sortOrder Int @default(0)  isActive Boolean @default(true)  @@map("telesale_results") }
```
- ⭐ `CourierProvider` interface (`locations`, `createShipment`, `track`, `listRemote`, `parseWebhook`) with three adapters. Calls get timeouts, retries and a circuit breaker (`@nestjs/resilience`). Provider credentials are encrypted settings (step 07), and tokens are cached in Redis.
- Webhooks go through `WebhookEvent` (step 25): stored, then processed by a queue; the provider's signature/secret is checked.
- ⭐ Delivered COD shipments can record the courier's payout and fee (as an optional COD settlement that posts a payment in step 15).
- Delivery charge settings group `delivery`: `insideDhakaCharge`, `outsideDhakaCharge`; per-area charge on `Area.shippingCharge`.

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET /api/couriers/:provider/{cities,zones,areas,stores,districts,thanas}` | `couriers:read` | `pathao/*`, `steadfast/*`, `redx/*` lookups |
| `POST /api/sales/:id/shipments` `{ provider, … }` | `couriers:create` | `sales/{sale}/pathao-order`, `steadfast-order`, `redx-order` |
| `GET /api/shipments?provider=`, `GET /api/shipments/:id/track` | `couriers:read` | `courier-orders`, `pathao-orders`, `steadfast-orders`, `redx-orders`, `*/track/{id}` |
| `POST /api/couriers/pathao/sync`, `POST /api/couriers/steadfast/import` | `couriers:sync`, `couriers:import` | `pathao-orders/sync`, `steadfast-orders/import` |
| `POST /api/webhooks/couriers/:provider` | public (signature) | `webhooks/pathao`, `steadfast`, `redx` |
| `GET /api/fraud-check/:phone?live=true` | `couriers:fraud_check` | `bdcourier/check-fraud`, `check-fraud-api` |
| `GET/PATCH /api/settings/delivery`, `GET /api/areas/shipping-charges`, `PATCH /api/areas/:id/shipping-charge` | `settings:write` | `delivery-charge-settings`, `area-shipping-charges*` |
| `/api/telesales` CRUD, `PATCH /:id/result`, `GET /api/telesales/check-number?phone=` | `telesales:*` | `landlord/telesales*` |
| `/api/telesale-results` CRUD; lookups `telesale-results`, `telesale-customers` | `telesale_results:*` | `landlord/telesale-results*`, `selected/telesale-*` |

### From step 25 (online orders)
- Phone codes by SMS for customers and guests (routes under step 28 in [coverage/storefront-api.md](coverage/storefront-api.md)); `CustomerCodesService` makes and checks the codes.
- Orders already use `Area.shippingCharge` when set, else the `delivery` settings. Add the screens to edit it.
- Courier tracking on the customer's order.

### From step 18 (sales)
- Book a courier from a sale with its `recipientName`, `recipientPhone`, `address` and `dueAmount` (cash to collect). Sales have no courier field yet.

## Tests
- Unit: each adapter's request mapping and status mapping (saved real payloads); fraud risk thresholds.
- E2e (HTTP mocked): book Pathao from a sale → shipment saved; webhook "delivered" → status updated; the same webhook twice → processed once; check-number finds an existing customer.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (41)

- [x] `GET /api/admin/landlord/setting/area-shipping-charges` (AreaShippingChargeController@index) → GET /api/areas/shipping-charges
- [x] `PATCH /api/admin/landlord/setting/area-shipping-charges/{area}` (AreaShippingChargeController@update) → PATCH /api/areas/:id/shipping-charge
- [x] `GET /api/admin/landlord/setting/delivery-charge-settings` (DeliveryChargeSettingController@index) → GET /api/settings/delivery
- [x] `POST /api/admin/landlord/setting/delivery-charge-settings` (DeliveryChargeSettingController@update) → PATCH /api/settings/delivery
- [x] `GET /api/admin/landlord/telesale-results` (TelesaleResultController@index) → /api/telesale-results
- [x] `POST /api/admin/landlord/telesale-results` (TelesaleResultController@store) → /api/telesale-results
- [x] `DELETE /api/admin/landlord/telesale-results/{telesale_result}` (TelesaleResultController@destroy) → /api/telesale-results
- [x] `GET /api/admin/landlord/telesale-results/{telesale_result}` (TelesaleResultController@show) → /api/telesale-results
- [x] `PUT|PATCH /api/admin/landlord/telesale-results/{telesale_result}` (TelesaleResultController@update) → /api/telesale-results
- [x] `GET /api/admin/landlord/telesales` (TelesaleController@index) → /api/telesales
- [x] `POST /api/admin/landlord/telesales` (TelesaleController@store) → /api/telesales
- [x] `GET /api/admin/landlord/telesales/check-number` (TelesaleController@checkNumber) → GET /api/telesales/check-number
- [x] `DELETE /api/admin/landlord/telesales/{telesale}` (TelesaleController@destroy) → /api/telesales
- [x] `GET /api/admin/landlord/telesales/{telesale}` (TelesaleController@show) → /api/telesales
- [x] `PUT|PATCH /api/admin/landlord/telesales/{telesale}` (TelesaleController@update) → /api/telesales
- [x] `PATCH /api/admin/landlord/telesales/{telesale}/result` (TelesaleController@result) → PATCH /api/telesales/:id/result
- [x] `GET /api/admin/pos/bdcourier/check-fraud` (BdCourierController@checkFraud) → GET /api/fraud-check/:phone
- [x] `GET /api/admin/pos/bdcourier/check-fraud-api` (BdCourierController@checkFraudViaBdCourierApi) → GET /api/fraud-check/:phone?live=true
- [x] `GET /api/admin/pos/courier-orders` (CourierOrderController@index) → GET /api/shipments
- [x] `GET /api/admin/pos/pathao-orders` (PathaoController@index) → GET /api/shipments?provider=PATHAO
- [x] `POST /api/admin/pos/pathao-orders/sync` (PathaoController@syncOrders) → POST /api/couriers/pathao/sync
- [x] `GET /api/admin/pos/pathao/cities` (PathaoController@cities) → GET /api/couriers/pathao/cities
- [x] `GET /api/admin/pos/pathao/cities/{cityId}/zones` (PathaoController@zones) → GET /api/couriers/pathao/zones?parentId=
- [x] `GET /api/admin/pos/pathao/stores` (PathaoController@stores) → GET /api/couriers/pathao/stores
- [x] `GET /api/admin/pos/pathao/track/{consignmentId}` (PathaoController@track) → GET /api/shipments/:id/track
- [x] `GET /api/admin/pos/pathao/zones/{zoneId}/areas` (PathaoController@areas) → GET /api/couriers/pathao/areas?parentId=
- [x] `GET /api/admin/pos/redx-orders` (RedxController@index) → GET /api/shipments?provider=REDX
- [x] `GET /api/admin/pos/redx/areas` (RedxController@areas) → GET /api/couriers/redx/areas
- [x] `GET /api/admin/pos/redx/stores` (RedxController@stores) → GET /api/couriers/redx/stores
- [x] `GET /api/admin/pos/redx/track/{trackingId}` (RedxController@track) → GET /api/shipments/:id/track
- [x] `POST /api/admin/pos/sales/{sale}/pathao-order` (PathaoController@storeOrder) → POST /api/sales/:id/shipments
- [x] `POST /api/admin/pos/sales/{sale}/redx-order` (RedxController@storeOrder) → POST /api/sales/:id/shipments
- [x] `POST /api/admin/pos/sales/{sale}/steadfast-order` (SteadfastController@storeOrder) → POST /api/sales/:id/shipments
- [x] `GET /api/admin/pos/steadfast-orders` (SteadfastController@index) → GET /api/shipments?provider=STEADFAST
- [x] `POST /api/admin/pos/steadfast-orders/import` (SteadfastController@importOrders) → POST /api/couriers/steadfast/import
- [x] `GET /api/admin/pos/steadfast/districts` (SteadfastController@districts) → GET /api/couriers/steadfast/districts
- [x] `GET /api/admin/pos/steadfast/districts/{districtId}/thanas` (SteadfastController@thanas) → GET /api/couriers/steadfast/thanas?parentId=
- [x] `GET /api/admin/pos/steadfast/track/{consignmentId}` (SteadfastController@track) → GET /api/shipments/:id/track
- [x] `POST /api/webhooks/pathao` (PathaoController@webhook) → POST /api/webhooks/couriers/pathao
- [x] `POST /api/webhooks/redx` (RedxController@webhook) → POST /api/webhooks/couriers/redx
- [x] `POST /api/webhooks/steadfast` (SteadfastController@webhook) → POST /api/webhooks/couriers/steadfast

### Tables (4)

- [x] `courier_orders`: Pos/Courier/CourierOrder → `shipments`, `shipment_events`
- [x] `fraud_check_records`: Pos/Courier/FraudCheckRecord → `fraud_checks`
- [x] `telesale_results`: Pos/Telesale/TelesaleResult
- [x] `telesales`: Pos/Telesale/Telesale

### Permissions (34)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_pathao_order` → `couriers:write`
- [x] `create_redx_order` → `couriers:write`
- [x] `create_steadfast_order` → `couriers:write`
- [x] `create_telesale_results` → `telesale_results:write`
- [x] `create_telesales` → `telesales:write`
- [x] `delete_telesale_results` → `telesale_results:delete`
- [x] `delete_telesales` → `telesales:delete`
- [x] `import_steadfast_orders` → `couriers:import`
- [x] `sync_pathao_orders` → `couriers:sync`
- [x] `update_area_shipping_charges` → `delivery:write`
- [x] `update_delivery_charge_settings` → `delivery:write`
- [x] `update_telesale_results` → `telesale_results:write`
- [x] `update_telesales` → `telesales:write`
- [x] `view_area_shipping_charges` → `delivery:read`
- [x] `view_bdcourier_check_fraud` → `couriers:read`
- [x] `view_bdcourier_check_fraud_api` → `couriers:read`
- [x] `view_courier_orders` → `couriers:read`
- [x] `view_delivery_charge_settings` → `delivery:read`
- [x] `view_pathao_areas` → `couriers:read`
- [x] `view_pathao_cities` → `couriers:read`
- [x] `view_pathao_orders` → `couriers:read`
- [x] `view_pathao_stores` → `couriers:read`
- [x] `view_pathao_trackings` → `couriers:read`
- [x] `view_pathao_zones` → `couriers:read`
- [x] `view_redx_areas` → `couriers:read`
- [x] `view_redx_orders` → `couriers:read`
- [x] `view_redx_stores` → `couriers:read`
- [x] `view_redx_trackings` → `couriers:read`
- [x] `view_steadfast_districts` → `couriers:read`
- [x] `view_steadfast_orders` → `couriers:read`
- [x] `view_steadfast_thanas` → `couriers:read`
- [x] `view_steadfast_trackings` → `couriers:read`
- [x] `view_telesale_results` → `telesale_results:read`
- [x] `view_telesales` → `telesales:read`

</details>
