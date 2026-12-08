# Step 26: Coupons, offers, loyalty (elite), EMI, pre-owned, sell-device requests

**Status:** ⬜ · **Depends on:** 25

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

- [ ] Offers have a type (`Flash Sale`, `Campaign`, `Regular`) and an optional **offer price per variant** (`specialPrice`); the frontend shows discount amount and % against MRP.
- [ ] EMI banks: per-bank tenure rates (`3 Months`… with charge %, enabled), gateway key, status.
- [ ] Elite tiers: name, tagline, points needed, logo, banner, benefit list.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (42)

- [ ] `GET /api/admin/ecommerce/coupons` (CouponController@index)
- [ ] `POST /api/admin/ecommerce/coupons` (CouponController@store)
- [ ] `PATCH /api/admin/ecommerce/coupons/status-update/{coupon}` (CouponController@statusUpdate)
- [ ] `DELETE /api/admin/ecommerce/coupons/{coupon}` (CouponController@destroy)
- [ ] `GET /api/admin/ecommerce/coupons/{coupon}` (CouponController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/coupons/{coupon}` (CouponController@update)
- [ ] `GET /api/admin/ecommerce/elites` (EliteController@index)
- [ ] `POST /api/admin/ecommerce/elites` (EliteController@store)
- [ ] `DELETE /api/admin/ecommerce/elites/{elite}` (EliteController@destroy)
- [ ] `GET /api/admin/ecommerce/elites/{elite}` (EliteController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/elites/{elite}` (EliteController@update)
- [ ] `GET /api/admin/ecommerce/emi-banks` (EmiBankController@index)
- [ ] `POST /api/admin/ecommerce/emi-banks` (EmiBankController@store)
- [ ] `DELETE /api/admin/ecommerce/emi-banks/{emi_bank}` (EmiBankController@destroy)
- [ ] `GET /api/admin/ecommerce/emi-banks/{emi_bank}` (EmiBankController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/emi-banks/{emi_bank}` (EmiBankController@update)
- [ ] `GET /api/admin/ecommerce/offer-products` (OfferProductController@index)
- [ ] `POST /api/admin/ecommerce/offer-products` (OfferProductController@store)
- [ ] `DELETE /api/admin/ecommerce/offer-products/{offer_product}` (OfferProductController@destroy)
- [ ] `GET /api/admin/ecommerce/offer-products/{offer_product}` (OfferProductController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/offer-products/{offer_product}` (OfferProductController@update)
- [ ] `GET /api/admin/ecommerce/offers` (OfferController@index)
- [ ] `POST /api/admin/ecommerce/offers` (OfferController@store)
- [ ] `DELETE /api/admin/ecommerce/offers/{offer}` (OfferController@destroy)
- [ ] `GET /api/admin/ecommerce/offers/{offer}` (OfferController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/offers/{offer}` (OfferController@update)
- [ ] `GET /api/admin/ecommerce/pre-owned-product-seos` (PreOwnedProductSeoController@index)
- [ ] `GET /api/admin/ecommerce/pre-owned-product-seos/{product}` (PreOwnedProductSeoController@show)
- [ ] `PATCH /api/admin/ecommerce/pre-owned-product-seos/{product}` (PreOwnedProductSeoController@update)
- [ ] `GET /api/admin/ecommerce/pre-owned-products` (PreOwnedProductController@index)
- [ ] `POST /api/admin/ecommerce/pre-owned-products` (PreOwnedProductController@store)
- [ ] `GET /api/admin/ecommerce/pre-owned-products/{preOwned}/care` (PreOwnedCareController@index)
- [ ] `POST /api/admin/ecommerce/pre-owned-products/{preOwned}/care` (PreOwnedCareController@store)
- [ ] `PATCH /api/admin/ecommerce/pre-owned-products/{preOwned}/price` (PreOwnedProductController@updatePrice)
- [ ] `PATCH /api/admin/ecommerce/pre-owned-products/{preOwned}/status` (PreOwnedProductController@statusUpdate)
- [ ] `DELETE /api/admin/ecommerce/pre-owned-products/{pre_owned_product}` (PreOwnedProductController@destroy)
- [ ] `GET /api/admin/ecommerce/pre-owned-products/{pre_owned_product}` (PreOwnedProductController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/pre-owned-products/{pre_owned_product}` (PreOwnedProductController@update)
- [ ] `GET /api/admin/ecommerce/sell-device-requests` (SellDeviceRequestController@index)
- [ ] `DELETE /api/admin/ecommerce/sell-device-requests/{sellDeviceRequest}` (SellDeviceRequestController@destroy)
- [ ] `GET /api/admin/ecommerce/sell-device-requests/{sellDeviceRequest}` (SellDeviceRequestController@show)
- [ ] `PATCH /api/admin/ecommerce/sell-device-requests/{sellDeviceRequest}` (SellDeviceRequestController@update)

### Tables (22)

- [ ] `contact_elite_histories` (storefront (tekzo-api)): Ecommerce/Elite/ContactEliteHistory
- [ ] `coupon_customer_scopes`: Coupon/CouponCustomerScope
- [ ] `coupon_product`
- [ ] `coupon_product_scopes`: Coupon/CouponProductScope
- [ ] `coupon_products` (legacy (no migration), not in live DB): Coupon/CouponProduct
- [ ] `customer_coupon_logs`: Coupon/CustomerCouponLog
- [ ] `customer_levels`: Coupon/CustomerLevel
- [ ] `elites`: Ecommerce/Elite/Elite
- [ ] `emi_banks`: Ecommerce/Emi/EmiBank
- [ ] `emi_tenures`: Ecommerce/Emi/EmiTenure
- [ ] `new_coupons`: Coupon/NewCoupon
- [ ] `offer_products`: Ecommerce/Offer/OfferProduct
- [ ] `offers`: Ecommerce/Offer/Offer
- [ ] `point_transactions` (storefront (tekzo-api)): Ecommerce/Elite/PointTransaction
- [ ] `pre_owned_attributes`: PreOwned/PreOwnedAttribute
- [ ] `pre_owned_cares`: PreOwned/PreOwnedCare
- [ ] `pre_owned_images`: PreOwned/PreOwnedImage
- [ ] `pre_owned_product_seos`: PreOwned/PreOwnedProductSeo
- [ ] `pre_owneds`: PreOwned/PreOwned
- [ ] `sell_device_request_features` (storefront (tekzo-api)): SellDeviceRequest/SellDeviceRequestFeature
- [ ] `sell_device_request_images` (storefront (tekzo-api)): SellDeviceRequest/SellDeviceRequestImage
- [ ] `sell_device_requests` (storefront (tekzo-api)): SellDeviceRequest/SellDeviceRequest

### Permissions (25)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `create_coupons` → `coupons:write`
- [ ] `create_elites` → `elites:write`
- [ ] `create_emi_banks` → `emi_banks:write`
- [ ] `create_offers` → `offers:write`
- [ ] `create_pre_owned_products` → `pre_owned:write`
- [ ] `delete_coupons` → `coupons:delete`
- [ ] `delete_elites` → `elites:delete`
- [ ] `delete_emi_banks` → `emi_banks:delete`
- [ ] `delete_offers` → `offers:delete`
- [ ] `delete_pre_owned_products` → `pre_owned:delete`
- [ ] `delete_sell_device_requests` → `sell_device_requests:delete`
- [ ] `status_update_coupons` → `coupons:write`
- [ ] `update_coupons` → `coupons:write`
- [ ] `update_elites` → `elites:write`
- [ ] `update_emi_banks` → `emi_banks:write`
- [ ] `update_offers` → `offers:write`
- [ ] `update_pre_owned_products` → `pre_owned:write`
- [ ] `update_sell_device_requests` → `sell_device_requests:write`
- [ ] `update_status_pre_owned_products` → `pre_owned:write`
- [ ] `view_coupons` → `coupons:read`
- [ ] `view_elites` → `elites:read`
- [ ] `view_emi_banks` → `emi_banks:read`
- [ ] `view_offers` → `offers:read`
- [ ] `view_pre_owned_products` → `pre_owned:read`
- [ ] `view_sell_device_requests` → `sell_device_requests:read`

</details>
