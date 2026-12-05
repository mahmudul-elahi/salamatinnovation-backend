# Step 12: Catalog: categories, brands, attributes, products, variants, prices

**Status:** ✅ Done (completed 2026-12-05; images per colour, videos, specifications and SEO rows move to step 13, the serial check to step 14, offers to step 26) · **Depends on:** 08

## Goal
The catalog the POS sells and the storefront shows: nested categories, brands, attributes (colour, storage, RAM…), products with variants, and the four Laravel price types per variant.

## What exists
- **Module** `src/modules/catalog/` (`prisma/schema/catalog.prisma`, migration `20261205044640_catalog_products_prices`): categories (tree), brands, attributes and values, products, product attributes, variants, variant values, variant prices.
- **Selling price** `pricing/selling-price.ts` (pure, unit-tested with Laravel's cases) and `PricingService` (`forVariants`, `forVariant`, `useOfferSource` for step 26).
- **Variant delete guard** `VariantUsageRegistry`: modules that point at variants register a check (step 14 serials, step 18 sales); the foreign keys refuse a delete anyway.
- **Events** `catalog.product.changed`, `catalog.category.changed`, `catalog.brand.changed` (IDs only) for the storefront refresh and search documents (step 27; Laravel `revalidate()`).
- **Images:** category and brand logos and banners and the product thumbnail are public WebP files; the nightly file cleanup knows these columns.
- **Seed:** demo categories, brands, attributes and four products with variants, prices and EAN-13 barcodes (not in production). Demo roles: Store Manager gets catalog read and `products:write` (no prices, no publishing); Cashier and Inventory Clerk get `products:read`.

## Decisions
- ⚠️ **Owner decision: Laravel's price model** (asked 2026-12-05). The API keeps MRP, retail, dealer and B2B prices plus a percent or fixed discount; the frontend adds dealer and B2B price fields.
- **The selling price is based on the MRP**, as Laravel's code does (`VariantSellingPriceService` uses `max_retail_price`), not the retail price this plan first said. The frontend's "selling price" is therefore MRP less the discount: `salePrice` on `PUT /products/:id/variants` sets the fixed discount to MRP minus it, as Laravel's variant screen did. `retailPrice` is stored and shown but no rule uses it yet.
- **Customer types:** `price` in pricing answers is what a customer type pays: dealers and B2B buyers pay the dealer or B2B price where the variant has one, else the selling price. Laravel stored these prices but never picked them at the till; this is the rule the plan described.
- **Changing a price needs `prices:write`** on top of `products:write`; sending the same value back is not a change. A new product needs it too (its variants need an MRP). Showing a product online or taking it off needs `products:publish`.
- **A variant is its combination of values** (Laravel `signature_hash`): on edit, rows match existing variants by their values, so a variant keeps its ID, SKU, prices and history when other options change. Variants left out are **deleted**, or refused with the reason while they have history (Laravel `ensureVariantsDeletable`); Laravel's edit deactivated them instead, which the variants screen still does (`isActive: false`).
- **No stock on products or variants.** Laravel's `stock` columns were storefront caches; stock comes from step 14 only.
- **Products are soft-deleted** and can be restored; categories, brands and attributes are deleted only while unused (deleted products count), otherwise hidden with `isActive: false`.
- **Laravel `colors`** is replaced by colour attributes: `isColor` attributes whose values carry `colorHex` (lookup `colors`).
- **Lookups:** Laravel `selected/product-lists` is the same list as `selected/products`, so both are `products`; `selected/products-variant` and `selected/products/variant/attributes/{product}` are `variants?productId=` (each variant with its MRP and selling price).
- **`posOnly`** (new in the frontend) is a product flag; a POS-only product can never be online.
- **Not in this step:** gallery images per colour, videos, specifications and SEO rows (step 13); serial checks on variant delete (step 14 registers with `VariantUsageRegistry`); offers in the selling price (step 26 calls `useOfferSource`); the storefront refresh (step 27 listens to the catalog events); legacy `tax_id` and `sub_category_id` (step 30 checks the data).

## Laravel code to read
- `Pos/Category/CategoryController.php` (CRUD, `update-order` with nested `sub_categories`, `PATCH status`), `Pos/Brand/BrandController.php` (same + `selected/brands`), `Pos/Attribute/AttributeController.php`
- `Services/Product/ProductService.php` (`createProduct`, `variant`, `variantAttribute`, `colorAttributeValueImage`, `createProductVideos`, `syncVariants`, `ensureVariantsDeletable`, `revalidate*`), `Pos/Product/ProductController.php` (CRUD, `variant-show/{product}`, `variant-update`, flag endpoints), `Requests/Pos/Product/ProductRequest.php`, `Filters/Landlord/Product/ProductFilter.php`, `Filters/Pos/Product/ProductFilter.php`
- `Services/Pos/Product/VariantSellingPriceService.php`: **selling price rule shared with the storefront**
- `Observers/ProductObserver.php` → search index (step 27)
- Models and fields:
  - `Category`: `parent_id, name, logo, secondary_logo, banner, info_banner, title, status, slug, serial, tags, description, order`
  - `Brand`: `name, status, slug, tagline, android_app, ios_app, primary_logo, secondary_logo, info_banner, shop_banner, description, tags, title, order`
  - `Product`: `category_id, tax_id, sub_category_id, brand_id, added_by, product_name, product_code, a_status, numbering, slug, sku, stock, short_description, long_description, weight, dimensions, materials, other_info, purchase_point, product_image, thumbnail_image, booking_amount, status, is_ecommerce, headline, warranty_day, warranty_text, service_warranty, has_official_warranty, is_chinese, is_unofficial, is_refurbished, tag, description`
  - `ProductVariant`: `product_id, sku, stock, is_prebook, status`; `VariantPrice`: `dealer_price, retail_price, b2b_price, max_retail_price, discount_percent, discount_fixed`; `variant_attribute_values` (variant ↔ attribute values); `ProductAttribute` (product ↔ attribute); `VariantInventory` (`product_variant_id, stock`; storefront stock)
  - `Attribute`, `AttributeValue`, `colors` table (`selected/colors`)
- `ProductStatusEnum`: Inactive 0, Active 1, Pending 2, Rejected 3, Approved 4, Slider 5, Arrival 6, Coming 7, Featured 8

## Laravel behaviour to match
1. **Categories:** nested (parent/child); images (logo, secondary logo, banner, info banner); SEO title/tags/description; drag-and-drop order (`update-order` takes a tree); status toggle; `selected/categories` and `selected/nested-categories`.
2. **Brands:** images, app links (Android/iOS), tagline, order, status.
3. **Product create** (one request): product fields → SEO → thumbnail → attributes → variants (each with SKU, stock, the 4 prices, discount %/fixed, attribute values) → images per colour value → videos → specifications. The storefront page is refreshed afterwards (step 27).
4. **Flags**, each with its own endpoint and permission: status, warranty (days/text/official/service), e-commerce (shown online), Chinese, unofficial, refurbished.
5. **Variants screen:** `variant-show/{product}` and `variant-update` (bulk edit of SKUs, prices and pre-book flag).
6. **Variant delete guard:** a variant with serials (or other history) can't be deleted (`ensureVariantsDeletable`).
7. **Selling price** (`VariantSellingPriceService`): an active offer with a discount wins over the variant's own discount; a percent discount wins over a fixed one; the base is the MRP (`max_retail_price`).
8. **Points and booking:** `purchase_point` (loyalty points per unit, step 26) and `booking_amount` (pre-booking deposit, step 25) live on the product.

## NestJS design
```prisma
model Category { id String @id @default(uuid())  parentId String?  name String  slug String @unique  title String?  description String?  tags String[]  logoFileId String?  secondaryLogoFileId String?  bannerFileId String?  infoBannerFileId String?  sortOrder Int @default(0)  isActive Boolean @default(true)  @@map("categories") }
model Brand { id String @id @default(uuid())  name String @unique  slug String @unique  tagline String?  title String?  description String?  tags String[]  androidAppUrl String?  iosAppUrl String?  logoFileId String?  secondaryLogoFileId String?  infoBannerFileId String?  shopBannerFileId String?  sortOrder Int @default(0)  isActive Boolean @default(true)  @@map("brands") }
model Attribute { id String @id @default(uuid())  name String @unique  isColor Boolean @default(false)  values AttributeValue[]  @@map("attributes") }
model AttributeValue { id String @id @default(uuid())  attributeId String  value String  colorHex String?  sortOrder Int @default(0)  @@unique([attributeId, value])  @@map("attribute_values") }

model Product {
  id               String   @id @default(uuid())
  name             String
  slug             String   @unique
  code             String?  @unique
  sku              String?
  categoryId       String
  brandId          String?
  headline         String?
  shortDescription String?
  description      String?
  tags             String[]
  weight           String?
  dimensions       String?
  materials        String?
  otherInfo        String?
  tracking         TrackingMode @default(NONE)     /// ⭐ NONE or SERIAL (step 14)
  status           ProductStatus @default(ACTIVE)  /// INACTIVE, ACTIVE, PENDING, REJECTED, APPROVED
  displayFlags     ProductDisplayFlag[]             /// SLIDER, NEW_ARRIVAL, COMING_SOON, FEATURED (Laravel status 5-8)
  isOnline         Boolean  @default(false)  /// is_ecommerce
  isChinese        Boolean  @default(false)
  isUnofficial     Boolean  @default(false)
  isRefurbished    Boolean  @default(false)
  hasOfficialWarranty Boolean @default(false)
  warrantyDays     Int?
  warrantyText     String?
  serviceWarranty  String?
  purchasePoint    Int      @default(0)
  bookingAmount    Decimal? @db.Decimal(15, 4)
  thumbnailFileId  String?
  sortNumber       Int?     /// Laravel numbering
  variants         ProductVariant[]
  createdBy        String?
  deletedAt        DateTime?
  createdAt        DateTime @default(now())
  updatedAt        DateTime @updatedAt
  @@index([categoryId]) @@index([brandId]) @@index([status, isOnline])
  @@map("products")
}
model ProductVariant {
  id         String  @id @default(uuid())
  productId  String
  sku        String  @unique
  barcode    String? @unique
  name       String  /// generated from attribute values, e.g. "8/128GB Black"
  isPreorder Boolean @default(false) /// is_prebook
  isActive   Boolean @default(true)
  values     VariantAttributeValue[]
  price      VariantPrice?
  @@map("product_variants")
}
/// The four Laravel prices, kept 1:1.
model VariantPrice {
  variantId       String   @id
  retailPrice     Decimal? @db.Decimal(15, 4)
  dealerPrice     Decimal? @db.Decimal(15, 4)
  b2bPrice        Decimal? @db.Decimal(15, 4)
  maxRetailPrice  Decimal  @db.Decimal(15, 4)
  discountPercent Decimal? @db.Decimal(7, 4)
  discountFixed   Decimal? @db.Decimal(15, 4)
  updatedAt       DateTime @updatedAt
  @@map("variant_prices")
}
```
- ⭐ `PricingService.sellingPrice(variant, { customerType, at })` copies `VariantSellingPriceService` exactly, then picks the price column for the customer type (Dealer → dealer price, B2B → b2b price, otherwise retail; this is how POS picks prices in Laravel). Used by POS, online orders and the search document.
- ⭐ Price changes are recorded in the audit log, so "what was the price on date X" can be answered.
- Laravel `products.stock` and `product_variants.stock` / `variant_inventories.stock` are cached copies used by the storefront. In NestJS, stock comes only from step 14. The storefront gets stock from the search document or API (step 27).
- Tax (`tax_id`) and sub-category (`sub_category_id`) are legacy columns. Check data in step 30; drop them if unused.

| Endpoint | Permission | Laravel |
|---|---|---|
| `/api/categories` CRUD, `GET /api/categories/tree`, `PUT /api/categories/order` (tree), `PATCH /:id/status` | `categories:read`, `categories:write`, `categories:delete` | `landlord/categories*` |
| `/api/brands` CRUD, `PUT /api/brands/order`, `PATCH /:id/status` | `brands:*` | `landlord/brands*` |
| `/api/attributes` CRUD (with values) | `attributes:*` | `landlord/attributes*` |
| `/api/products` CRUD (`?search=&categoryId=&brandId=&status=&isOnline=&flags=`) | `products:read`, `products:write`, `products:delete` | `landlord/products*` |
| `PATCH /api/products/:id/flags` `{ status?, isOnline?, isChinese?, isUnofficial?, isRefurbished?, warranty? }` | `products:write` (+ `products:publish` for `isOnline`) | `product-status`, `product-ecommerce`, `product-chinese`, `product-unofficial`, `product-refurbished`, `product-warranty` |
| `GET /api/products/:id/variants`, `PUT /api/products/:id/variants` (bulk) | `products:write`; price fields also need `prices:write` | `products/variant-show/{product}`, `products/variant-update` |
| `GET /api/pricing/variants/:id?customerType=` | `products:read` | (used by POS) |
| Lookups `categories`, `nested-categories`, `brands`, `attributes`, `attribute-values?attributeId=`, `colors`, `products`, `product-lists`, `variants?productId=`, `variant-attributes/:variantId` | signed in | `selected/*` rows in the checklist |

## Tests
- Unit: `PricingService` table tests copying Laravel results for every discount combination and customer type.
- E2e: create a product with 6 variants and prices in one request; reorder the category tree; can't delete a variant with serials; a cashier can't change prices.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] **New** `ecommerce/products/pos-products`: `posOnly` products are sold only at the counter, never shown on the storefront, and need no images. → `posOnly` on the product (`GET /products?posOnly=true`).
- [x] Product fields the frontend edits: status `Coming Soon` / `Arrival`, pre-book per variant (`isPrebook`, never with `inStock`), booking money, videos, warranty days with a warranty text from the library (`warranty-care-text`), a care plan. → `displayFlags` COMING_SOON / NEW_ARRIVAL, variant `isPreorder`, `bookingAmount`, `warrantyDays` / `warrantyText`; `inStock` comes from stock (step 14); videos and care plans are step 13.
- [x] Price ranges for the storefront filter are in step 32. (The product list returns `sellingPrice.min/max`.)

- [x] ⚠️ **Conflict.** The frontend's variant has only **MRP** and **selling price** (plus SKU, in stock, pre-book); its discount is worked out as MRP − selling price, and it removed the discount %/fixed inputs. Laravel, the storefront and this plan have **retail, dealer, B2B and MRP prices plus a percent or fixed discount**, and dealer/B2B customers pay their own price. Decide before building: recommended, keep the Laravel model in the API (the storefront depends on it) and have the frontend add dealer and B2B prices; the frontend's "selling price" maps to the retail price with no variant discount. → Decided: Laravel's model; the selling price is MRP less the discount (see Decisions), so the frontend's selling price maps to `salePrice`.
- [x] Variant rows: one per combination of option values (`128GB / Gold`); rows that already exist keep their SKU, prices and stock flag when options change; a colour attribute (named Color/Colour) carries an image per value; a variant priced above its MRP is refused. → Rows match by values; colour attributes are `isColor` (images per value in step 13); prices above the MRP are 400.

## Laravel tests to port (checked 2026-12-02)
_From `salamat-pos/tests`; copy each case as a NestJS test with the same expectation._

- [x] Selling price (`tests/Feature/Services/Pos/Product/VariantSellingPriceServiceTest.php`): applies the variant's fixed discount; a percent discount wins over a fixed one; an active offer wins over the variant's own discount; an expired offer is ignored; no discount → the regular price. → `test/unit/modules/catalog/pricing/selling-price.spec.ts`
- [x] Brands (`tests/Feature/Http/Controllers/Pos/Brand/BrandControllerTest.php`): Android and iOS app links are saved on create and on update. → `test/catalog.e2e-spec.ts`

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (32)

- [x] `GET /api/admin/landlord/attributes` (AttributeController@index) → GET /api/attributes
- [x] `POST /api/admin/landlord/attributes` (AttributeController@store) → POST /api/attributes
- [x] `DELETE /api/admin/landlord/attributes/{attribute}` (AttributeController@destroy) → DELETE /api/attributes/:id
- [x] `GET /api/admin/landlord/attributes/{attribute}` (AttributeController@show) → GET /api/attributes/:id
- [x] `PUT|PATCH /api/admin/landlord/attributes/{attribute}` (AttributeController@update) → PATCH /api/attributes/:id
- [x] `GET /api/admin/landlord/brands` (BrandController@index) → GET /api/brands
- [x] `POST /api/admin/landlord/brands` (BrandController@store) → POST /api/brands
- [x] `POST /api/admin/landlord/brands/update-order` (BrandController@updateOrder) → PUT /api/brands/order
- [x] `DELETE /api/admin/landlord/brands/{brand}` (BrandController@destroy) → DELETE /api/brands/:id
- [x] `GET /api/admin/landlord/brands/{brand}` (BrandController@show) → GET /api/brands/:id
- [x] `PUT|PATCH /api/admin/landlord/brands/{brand}` (BrandController@update) → PATCH /api/brands/:id
- [x] `PATCH /api/admin/landlord/brands/{brand}/status` (BrandController@toggleStatus) → PATCH /api/brands/:id/status
- [x] `GET /api/admin/landlord/categories` (CategoryController@index) → GET /api/categories
- [x] `POST /api/admin/landlord/categories` (CategoryController@store) → POST /api/categories
- [x] `POST /api/admin/landlord/categories/update-order` (CategoryController@updateOrder) → PUT /api/categories/order
- [x] `DELETE /api/admin/landlord/categories/{category}` (CategoryController@destroy) → DELETE /api/categories/:id
- [x] `GET /api/admin/landlord/categories/{category}` (CategoryController@show) → GET /api/categories/:id
- [x] `PUT|PATCH /api/admin/landlord/categories/{category}` (CategoryController@update) → PATCH /api/categories/:id
- [x] `PATCH /api/admin/landlord/categories/{category}/status` (CategoryController@toggleStatus) → PATCH /api/categories/:id/status
- [x] `POST /api/admin/landlord/product-chinese/{product}` (ProductController@toggleChinese) → PATCH /api/products/:id/flags { isChinese }
- [x] `POST /api/admin/landlord/product-ecommerce/{product}` (ProductController@toggleEcommerce) → PATCH /api/products/:id/flags { isOnline } (products:publish)
- [x] `POST /api/admin/landlord/product-refurbished/{product}` (ProductController@toggleRefurbished) → PATCH /api/products/:id/flags { isRefurbished }
- [x] `POST /api/admin/landlord/product-status/{product}` (ProductController@status) → PATCH /api/products/:id/flags { status, displayFlags }
- [x] `POST /api/admin/landlord/product-unofficial/{product}` (ProductController@toggleUnofficial) → PATCH /api/products/:id/flags { isUnofficial }
- [x] `POST /api/admin/landlord/product-warranty/{product}` (ProductController@toggleOfficialWarranty) → PATCH /api/products/:id/flags { hasOfficialWarranty }
- [x] `GET /api/admin/landlord/products` (ProductController@index) → GET /api/products
- [x] `POST /api/admin/landlord/products` (ProductController@store) → POST /api/products
- [x] `GET /api/admin/landlord/products/variant-show/{product}` (ProductController@showVariant) → GET /api/products/:id/variants
- [x] `POST /api/admin/landlord/products/variant-update` (ProductController@updateVariant) → PUT /api/products/:id/variants
- [x] `DELETE /api/admin/landlord/products/{product}` (ProductController@destroy) → DELETE /api/products/:id
- [x] `GET /api/admin/landlord/products/{product}` (ProductController@show) → GET /api/products/:id
- [x] `PUT|PATCH /api/admin/landlord/products/{product}` (ProductController@update) → PATCH /api/products/:id

### Tables (11)

- [x] `attribute_values` (legacy (no migration)): Pos/Product/AttributeValue, Attribute/AttributeValue → attribute_values
- [x] `attributes` (legacy (no migration)): Pos/Product/Attribute, Attribute/Attribute → attributes
- [x] `brands`: Landlord/Brand/Brand → brands
- [x] `categories`: Landlord/Category/Category → categories
- [x] `colors` (legacy (no migration)) → replaced by colour attributes (`isColor`, `attribute_values.colorHex`)
- [x] `product_attributes` (legacy (no migration)): Pos/Product/ProductAttribute → product_attributes
- [x] `product_variants`: Pos/Product/ProductVariant → product_variants
- [x] `products`: Pos/Product/Product → products
- [x] `variant_attribute_values` (legacy (no migration)) → variant_attribute_values
- [x] `variant_inventories` (legacy (no migration)): Pos/Product/VariantInventory → dropped: storefront stock cache; stock comes from step 14
- [x] `variant_prices` (legacy (no migration)): Pos/Product/VariantPrice → variant_prices

### Permissions (23)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_attributes` → `attributes:write`
- [x] `create_brands` → `brands:write`
- [x] `create_categories` → `categories:write`
- [x] `create_products` → `products:write`
- [x] `delete_attributes` → `attributes:delete`
- [x] `delete_brands` → `brands:delete`
- [x] `delete_categories` → `categories:delete`
- [x] `delete_products` → `products:delete`
- [x] `update_attributes` → `attributes:write`
- [x] `update_brands` → `brands:write`
- [x] `update_categories` → `categories:write`
- [x] `update_product_chinese` → `products:write`
- [x] `update_product_ecommerce` → `products:write`
- [x] `update_product_refurbished` → `products:write`
- [x] `update_product_status` → `products:write`
- [x] `update_product_unofficial` → `products:write`
- [x] `update_product_warranty` → `products:write`
- [x] `update_products` → `products:write`
- [x] `update_products_variant` → `products:write`
- [x] `view_attributes` → `attributes:read`
- [x] `view_brands` → `brands:read`
- [x] `view_categories` → `categories:read`
- [x] `view_products` → `products:read`

</details>
