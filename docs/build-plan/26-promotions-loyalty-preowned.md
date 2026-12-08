# Step 26: Coupons, offers, loyalty (elite), EMI, pre-owned, sell-device requests

**Status:** ✅ Done (2026-12-08) · **Depends on:** 25

## What exists
- `src/modules/promotions/`: coupons, offers, elite tiers, points, EMI banks.
- `src/modules/pre-owned/`: used devices for sale, sell-device requests.
- `prisma/schema/promotions.prisma`, migration `20261214100000_promotions`. Coupons and used devices also in carts, orders and sales.
- Website routes in `src/modules/storefront/promotions.controllers.ts`.
- See the README sections "Promotions" and "Used devices". The design below is the original plan; where they differ, the code and this part are right.

## Decisions
Different from Laravel:
- **Customer levels are the elite tiers.** A coupon can need a tier (`minTierId`) instead of a list of customers or levels. Guests can't use such a coupon. On the website an account counts only points from its own orders; staff and the counter use all of the contact's points.
- **No expiry job.** Dates decide whether a coupon or offer works, so it stops on time even if a job fails.
- **No log of coupon uses.** Uses are counted from orders and sales, so a cancelled order gives its use back. Resuming it does not check the limits again.
- **No separate validate, apply or remove routes.** The quotes take `couponCode`.
- **Used devices match a coupon for everything or one naming them**, not one for their product, category or brand.
- **Points are taken back on returns.** Laravel kept them. As in Laravel, counter sales and phone orders earn none. Points can't be changed by hand or spent.
- **"Sold" is the serial's own status**, not a flag staff set. `isActive` hides a device.
- **Device SEO is per product**, as in Laravel. Conditions and storages are attribute values.
- **Photos of a device offered to us:** at most 10, of 5 MB each (Laravel 10 MB); at most 10 open requests per customer.

Not built here: the best public coupon on the product page and refurbished products (27).

## Goal
Promotions (coupons, timed offers), the elite loyalty programme, EMI bank options, the pre-owned (used device) catalogue, and customers' "sell my device" requests.

## Laravel code to read
- Coupons: `Coupon/CouponController.php`, models `Coupon/NewCoupon` (`new_coupons`: `code, type, discount_type, discount_value, start_date, end_date, usage_limit, min_purchase_amount, status, is_public`), `CouponProductScope`, `CouponCustomerScope`, `CouponProduct` (`coupon_product`), `CustomerLevel` (`name, min_points, max_points`), `CustomerCouponLog`; `Console/Commands/ExpireCouponsCommand.php` + `Jobs/ExpireCouponsJob.php` (daily 00:01); lookup `selected/customer-levels`
- Offers: `Ecommerce/Offer/{OfferController, OfferProductController}.php` (`offers`: `title, slug, description, banner, type, start_at, end_at, priority, is_active`; `offer_products`: `offer_id, product_id, product_variant_id, discount_type, discount_amount, special_price`). Offers feed the selling-price rule (step 12).
- Elite: `Ecommerce/Elite/EliteController.php` (`elites`: `status_name, tagline, logo, banner, benefits, point`), `Services/Elite/PointService.php` (points = Σ `purchase_point × quantity` of the order's lines, awarded when the order becomes **Complete (7)**; tier = highest elite whose `point` ≤ the customer's total), `point_transactions` (`contact_id, order_id, type, points, balance_after, note`), `contact_elite_histories` (`contact_id, elite_id, achieved_at`)
- EMI: `Ecommerce/Emi/EmiBankController.php` (`emi_banks`: `bank_name, gw_key, logo, is_active`; `emi_tenures`: `emi_bank_id, months, charge_rate, is_active`)
- Pre-owned: `Ecommerce/PreOwned/{PreOwnedProductController, PreOwnedCareController, PreOwnedProductSeoController}.php`, `Requests/PreOwned/PreOwnedRequest.php`, `Filters/Pos/PreOwned/PreOwnedFilter.php` (`pre_owneds`: `product_id, product_variant_id, price, booking_amount, purchase_point, is_sold, serial_number, battery_health, discount_type, discount_amount, box, charging_time, official_service_warranty, thumbnail_image, description`; plus `pre_owned_attributes`, `pre_owned_images`, `pre_owned_cares`, `pre_owned_product_seos`); `PATCH price`, `PATCH status`, care, SEO; lookup `selected/pre-owned-products`
- Sell-device requests: `Ecommerce/SellDeviceRequest/SellDeviceRequestController.php` (`sell_device_requests`: `contact_id, ad_title, category_id, brand_id, new_district_id, model, condition, ram, storage, color, is_exchange_possible, asking_price, is_negotiable, video_url, description, phone_number, status`; features, images)

## Laravel behaviour to match
1. **Coupons:** CRUD, status toggle; percent/fixed; date window; usage limit; minimum purchase; public or private; limited to products and/or customers or customer levels; usage logged per customer; expired automatically each day.
2. **Offers:** CRUD with products/variants (discount or special price), priority, active window, banner.
3. **Elite tiers:** CRUD (name, tagline, logo, banner, benefits, points threshold); points earned on completed orders; tier history.
4. **EMI:** banks with tenures (months, charge rate), active flags.
5. **Pre-owned:** CRUD (device on a base product/variant with serial, battery health, box, charging time, warranty, price, booking amount, points, discount, images, attributes), change price, change status (sold/active), care plans, SEO.
6. **Sell-device requests:** list, view, update status, delete.

## NestJS design
```prisma
model Coupon { id String @id @default(uuid())  code String @unique  type String  discountType DiscountType  discountValue Decimal @db.Decimal(15, 4)  minPurchase Decimal? @db.Decimal(15, 4)  startsAt DateTime  endsAt DateTime  usageLimit Int?  perCustomerLimit Int? /// ⭐
  isPublic Boolean  channels String[] /// ⭐ POS, ONLINE
  status CouponStatus /// ACTIVE, INACTIVE, EXPIRED
  productScope CouponProductScope[]  customerScope CouponCustomerScope[]  @@map("coupons") }
model CouponProductScope { couponId String  productId String?  variantId String?  categoryId String?  @@id([couponId, productId, variantId, categoryId])  @@map("coupon_product_scopes") }
model CouponCustomerScope { couponId String  contactId String?  customerLevelId String?  @@map("coupon_customer_scopes") }
model CustomerLevel { id String @id @default(uuid())  name String  minPoints Int  maxPoints Int?  @@map("customer_levels") }
model CouponRedemption { id String @id @default(uuid())  couponId String  contactId String  saleId String?  orderId String?  amount Decimal @db.Decimal(15, 4)  createdAt DateTime @default(now())  @@map("coupon_redemptions") }
model Offer { id String @id @default(uuid())  title String  slug String @unique  description String?  bannerFileId String?  type String?  startsAt DateTime  endsAt DateTime  priority Int @default(0)  isActive Boolean @default(true)  items OfferItem[]  @@map("offers") }
model OfferItem { id String @id @default(uuid())  offerId String  productId String  variantId String?  discountType DiscountType?  discountAmount Decimal? @db.Decimal(15, 4)  specialPrice Decimal? @db.Decimal(15, 4)  @@map("offer_items") }
model EliteTier { id String @id @default(uuid())  name String  tagline String?  logoFileId String?  bannerFileId String?  benefits String?  minPoints Int  @@map("elite_tiers") }
model LoyaltyLedger { id String @id @default(uuid())  contactId String  points Int  balanceAfter Int  type String /// EARN, REVERSE, REDEEM, ADJUST
  orderId String?  saleId String?  note String?  createdAt DateTime @default(now())  @@unique([type, orderId])  @@map("loyalty_ledger") }
model ContactEliteHistory { id String @id @default(uuid())  contactId String  eliteTierId String  achievedAt DateTime  @@map("contact_elite_history") }
model EmiBank { id String @id @default(uuid())  name String  gatewayKey String?  logoFileId String?  isActive Boolean @default(true)  tenures EmiTenure[]  @@map("emi_banks") }
model EmiTenure { id String @id @default(uuid())  bankId String  months Int  chargeRate Decimal @db.Decimal(7, 4)  isActive Boolean @default(true)  @@map("emi_tenures") }
model PreOwned { id String @id @default(uuid())  productId String  variantId String  serial String @unique  price Decimal @db.Decimal(15, 4)  bookingAmount Decimal? @db.Decimal(15, 4)  purchasePoint Int @default(0)  discountType DiscountType?  discountAmount Decimal? @db.Decimal(15, 4)  batteryHealth String?  box String?  chargingTime String?  officialServiceWarranty String?  description String?  thumbnailFileId String?  isSold Boolean @default(false)  status String  attributes Json?  images PreOwnedImage[]  @@map("pre_owned") }
model SellDeviceRequest { id String @id @default(uuid())  contactId String?  title String  categoryId String?  brandId String?  districtId Int?  model String  condition String  ram String?  storage String?  color String?  isExchangePossible Boolean  askingPrice Decimal? @db.Decimal(15, 4)  isNegotiable Boolean  videoUrl String?  description String?  phone String  features String[]  imageFileIds String[]  status String  createdAt DateTime @default(now())  @@map("sell_device_requests") }
```
- `CouponService.validate(code, { channel, contactId, lines, subtotal })` is used by POS (step 18) and online orders (step 25): checks status, dates, limits, minimum, product and customer scopes; returns the discount and how it splits across lines.
- `LoyaltyService` copies `PointService`: on `order.completed`, earn Σ points × qty (once per order, enforced by the unique key); recalculate the tier and write history. ⭐ On `sale.returned` / order returned, reverse the points.
- Coupon and offer expiry: `@Cron('1 0 * * *')` + `@OnOneInstance` (Laravel `coupons:expire`).
- ⭐ A pre-owned device is also a `SerialUnit` (step 14), so its stock and sale go through the normal flows; `isSold` is set by the sale.
- Pre-owned care and SEO use step 13 (`CarePlan`, `Seo` with entity `PRE_OWNED`).

| Endpoint | Permission | Laravel |
|---|---|---|
| `/api/coupons` CRUD, `PATCH /:id/status`, `POST /api/coupons/validate` | `coupons:*` | `ecommerce/coupons*`, `status-update/{coupon}` |
| `/api/customer-levels` CRUD; lookup `customer-levels` | `coupons:write` | `selected/customer-levels` |
| `/api/offers` CRUD, `/api/offers/:id/items` CRUD | `offers:*` | `ecommerce/offers*`, `ecommerce/offer-products*` |
| `/api/elite-tiers` CRUD; `GET /api/contacts/:id/loyalty` | `elites:*` | `ecommerce/elites*`, `online-contacts/{id}/elite-histories` |
| `/api/emi-banks` CRUD (with tenures) | `emi_banks:*` | `ecommerce/emi-banks*` |
| `/api/pre-owned` CRUD, `PATCH /:id/price`, `PATCH /:id/status`, `GET/PUT /:id/care-plans`, `GET/PATCH /api/seo/PRE_OWNED/:id` | `pre_owned:*` | `ecommerce/pre-owned-products*`, `pre-owned-product-seos*` |
| `/api/sell-device-requests` list/get/patch/delete | `sell_device_requests:*` | `ecommerce/sell-device-requests*` |
| Lookup `pre-owned` | signed in | `selected/pre-owned-products` |

### From step 25 (online orders)
- Build the storefront routes listed under step 26 in [coverage/storefront-api.md](coverage/storefront-api.md), in `src/modules/storefront/`.
- `Order.couponDiscount` exists and approval already spreads it over the lines; it is always 0 until coupons are built. Add pre-owned lines to carts and orders.
- Give points when an order completes. Contact tabs `loyalty-history` and `sell-requests` (`online_customers:read`).

### From step 18 (sales)
- Coupons come off in `saleTotals()` (`sale-math.ts`); add the coupon columns to `Sale`. Offers reach sale prices through `PricingService`. Gifts are `GIFT` lines at price 0; the cashier picks them, gift rules don't add them by themselves.

### From step 19 (returns, warranty)
- Take loyalty points back when a sale is returned, and give them again when the return is undone (`SaleReturnsService`). A coupon's share must lower what a line can be refunded (`return-math.ts`).

## Tests
- Unit: coupon validation matrix (dates, limit, minimum, scopes, channel); points and tier calculation copied from `PointService`.
- E2e: completing an order earns points once (twice → once); a coupon past its end date is expired by the job; a pre-owned device sold through POS is marked sold.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] Offers have a type (`Flash Sale`, `Campaign`, `Regular`) and an optional **offer price per variant** (`specialPrice`); the frontend shows discount amount and % against MRP.
- [x] EMI banks: per-bank tenure rates (`3 Months`… with charge %, enabled), gateway key, status.
- [x] Elite tiers: name, tagline, points needed, logo, banner, benefit list.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (42)

- [x] `GET /api/admin/ecommerce/coupons` (CouponController@index) → GET /api/coupons
- [x] `POST /api/admin/ecommerce/coupons` (CouponController@store) → POST /api/coupons
- [x] `PATCH /api/admin/ecommerce/coupons/status-update/{coupon}` (CouponController@statusUpdate) → PATCH /api/coupons/:id (isActive)
- [x] `DELETE /api/admin/ecommerce/coupons/{coupon}` (CouponController@destroy) → DELETE /api/coupons/:id
- [x] `GET /api/admin/ecommerce/coupons/{coupon}` (CouponController@show) → GET /api/coupons/:id
- [x] `PUT|PATCH /api/admin/ecommerce/coupons/{coupon}` (CouponController@update) → PATCH /api/coupons/:id
- [x] `GET /api/admin/ecommerce/elites` (EliteController@index) → GET /api/elite-tiers
- [x] `POST /api/admin/ecommerce/elites` (EliteController@store) → POST /api/elite-tiers
- [x] `DELETE /api/admin/ecommerce/elites/{elite}` (EliteController@destroy) → DELETE /api/elite-tiers/:id
- [x] `GET /api/admin/ecommerce/elites/{elite}` (EliteController@show) → GET /api/elite-tiers/:id
- [x] `PUT|PATCH /api/admin/ecommerce/elites/{elite}` (EliteController@update) → PATCH /api/elite-tiers/:id
- [x] `GET /api/admin/ecommerce/emi-banks` (EmiBankController@index) → GET /api/emi-banks
- [x] `POST /api/admin/ecommerce/emi-banks` (EmiBankController@store) → POST /api/emi-banks
- [x] `DELETE /api/admin/ecommerce/emi-banks/{emi_bank}` (EmiBankController@destroy) → DELETE /api/emi-banks/:id
- [x] `GET /api/admin/ecommerce/emi-banks/{emi_bank}` (EmiBankController@show) → GET /api/emi-banks/:id
- [x] `PUT|PATCH /api/admin/ecommerce/emi-banks/{emi_bank}` (EmiBankController@update) → PATCH /api/emi-banks/:id
- [x] `GET /api/admin/ecommerce/offer-products` (OfferProductController@index) → replaced by `items` in /api/offers
- [x] `POST /api/admin/ecommerce/offer-products` (OfferProductController@store) → replaced by `items` in /api/offers
- [x] `DELETE /api/admin/ecommerce/offer-products/{offer_product}` (OfferProductController@destroy) → replaced by `items` in /api/offers
- [x] `GET /api/admin/ecommerce/offer-products/{offer_product}` (OfferProductController@show) → replaced by `items` in /api/offers
- [x] `PUT|PATCH /api/admin/ecommerce/offer-products/{offer_product}` (OfferProductController@update) → replaced by `items` in /api/offers
- [x] `GET /api/admin/ecommerce/offers` (OfferController@index) → GET /api/offers
- [x] `POST /api/admin/ecommerce/offers` (OfferController@store) → POST /api/offers
- [x] `DELETE /api/admin/ecommerce/offers/{offer}` (OfferController@destroy) → DELETE /api/offers/:id
- [x] `GET /api/admin/ecommerce/offers/{offer}` (OfferController@show) → GET /api/offers/:id
- [x] `PUT|PATCH /api/admin/ecommerce/offers/{offer}` (OfferController@update) → PATCH /api/offers/:id
- [x] `GET /api/admin/ecommerce/pre-owned-product-seos` (PreOwnedProductSeoController@index) → GET /api/pre-owned, then /api/seo/pre-owned/:productId
- [x] `GET /api/admin/ecommerce/pre-owned-product-seos/{product}` (PreOwnedProductSeoController@show) → GET /api/seo/pre-owned/:productId
- [x] `PATCH /api/admin/ecommerce/pre-owned-product-seos/{product}` (PreOwnedProductSeoController@update) → PUT /api/seo/pre-owned/:productId
- [x] `GET /api/admin/ecommerce/pre-owned-products` (PreOwnedProductController@index) → GET /api/pre-owned
- [x] `POST /api/admin/ecommerce/pre-owned-products` (PreOwnedProductController@store) → POST /api/pre-owned
- [x] `GET /api/admin/ecommerce/pre-owned-products/{preOwned}/care` (PreOwnedCareController@index) → GET /api/pre-owned/:id
- [x] `POST /api/admin/ecommerce/pre-owned-products/{preOwned}/care` (PreOwnedCareController@store) → PATCH /api/pre-owned/:id (care plans)
- [x] `PATCH /api/admin/ecommerce/pre-owned-products/{preOwned}/price` (PreOwnedProductController@updatePrice) → PATCH /api/pre-owned/:id (price)
- [x] `PATCH /api/admin/ecommerce/pre-owned-products/{preOwned}/status` (PreOwnedProductController@statusUpdate) → PATCH /api/pre-owned/:id (isActive; sold follows the serial)
- [x] `DELETE /api/admin/ecommerce/pre-owned-products/{pre_owned_product}` (PreOwnedProductController@destroy) → DELETE /api/pre-owned/:id
- [x] `GET /api/admin/ecommerce/pre-owned-products/{pre_owned_product}` (PreOwnedProductController@show) → GET /api/pre-owned/:id
- [x] `PUT|PATCH /api/admin/ecommerce/pre-owned-products/{pre_owned_product}` (PreOwnedProductController@update) → PATCH /api/pre-owned/:id
- [x] `GET /api/admin/ecommerce/sell-device-requests` (SellDeviceRequestController@index) → GET /api/sell-device-requests
- [x] `DELETE /api/admin/ecommerce/sell-device-requests/{sellDeviceRequest}` (SellDeviceRequestController@destroy) → DELETE /api/sell-device-requests/:id
- [x] `GET /api/admin/ecommerce/sell-device-requests/{sellDeviceRequest}` (SellDeviceRequestController@show) → GET /api/sell-device-requests/:id
- [x] `PATCH /api/admin/ecommerce/sell-device-requests/{sellDeviceRequest}` (SellDeviceRequestController@update) → PATCH /api/sell-device-requests/:id

### Tables (22)

- [x] `contact_elite_histories` (storefront (tekzo-api)): Ecommerce/Elite/ContactEliteHistory → dropped: the tier follows the points
- [x] `coupon_customer_scopes`: Coupon/CouponCustomerScope → `coupons.minTierId`
- [x] `coupon_product` → `coupon_targets`
- [x] `coupon_product_scopes`: Coupon/CouponProductScope → `coupon_targets`
- [x] `coupon_products` (legacy (no migration), not in live DB): Coupon/CouponProduct → dropped: not in the live database
- [x] `customer_coupon_logs`: Coupon/CustomerCouponLog → replaced by `couponId` on orders and sales
- [x] `customer_levels`: Coupon/CustomerLevel → `elite_tiers`
- [x] `elites`: Ecommerce/Elite/Elite → `elite_tiers`
- [x] `emi_banks`: Ecommerce/Emi/EmiBank → `emi_banks`
- [x] `emi_tenures`: Ecommerce/Emi/EmiTenure → `emi_tenures`
- [x] `new_coupons`: Coupon/NewCoupon → `coupons`
- [x] `offer_products`: Ecommerce/Offer/OfferProduct → `offer_items`
- [x] `offers`: Ecommerce/Offer/Offer → `offers`
- [x] `point_transactions` (storefront (tekzo-api)): Ecommerce/Elite/PointTransaction → `loyalty_entries`
- [x] `pre_owned_attributes`: PreOwned/PreOwnedAttribute → `pre_owned_attributes`
- [x] `pre_owned_cares`: PreOwned/PreOwnedCare → `pre_owned_care_plans`
- [x] `pre_owned_images`: PreOwned/PreOwnedImage → `pre_owned_images`
- [x] `pre_owned_product_seos`: PreOwned/PreOwnedProductSeo → `seo_meta` (`PRE_OWNED`)
- [x] `pre_owneds`: PreOwned/PreOwned → `pre_owned`
- [x] `sell_device_request_features` (storefront (tekzo-api)): SellDeviceRequest/SellDeviceRequestFeature → `sell_requests.features`
- [x] `sell_device_request_images` (storefront (tekzo-api)): SellDeviceRequest/SellDeviceRequestImage → `sell_request_images`
- [x] `sell_device_requests` (storefront (tekzo-api)): SellDeviceRequest/SellDeviceRequest → `sell_requests`

### Permissions (25)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_coupons` → `coupons:write`
- [x] `create_elites` → `elites:write`
- [x] `create_emi_banks` → `emi_banks:write`
- [x] `create_offers` → `offers:write`
- [x] `create_pre_owned_products` → `pre_owned:write`
- [x] `delete_coupons` → `coupons:delete`
- [x] `delete_elites` → `elites:delete`
- [x] `delete_emi_banks` → `emi_banks:delete`
- [x] `delete_offers` → `offers:delete`
- [x] `delete_pre_owned_products` → `pre_owned:delete`
- [x] `delete_sell_device_requests` → `sell_device_requests:delete`
- [x] `status_update_coupons` → `coupons:write`
- [x] `update_coupons` → `coupons:write`
- [x] `update_elites` → `elites:write`
- [x] `update_emi_banks` → `emi_banks:write`
- [x] `update_offers` → `offers:write`
- [x] `update_pre_owned_products` → `pre_owned:write`
- [x] `update_sell_device_requests` → `sell_device_requests:write`
- [x] `update_status_pre_owned_products` → `pre_owned:write`
- [x] `view_coupons` → `coupons:read`
- [x] `view_elites` → `elites:read`
- [x] `view_emi_banks` → `emi_banks:read`
- [x] `view_offers` → `offers:read`
- [x] `view_pre_owned_products` → `pre_owned:read`
- [x] `view_sell_device_requests` → `sell_device_requests:read`

</details>
