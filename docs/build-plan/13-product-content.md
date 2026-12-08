# Step 13: Product content: specs, SEO, images, care, gifts, barcodes

**Status:** ✅ Done (completed 2026-12-05; serial labels and the serial barcode routes move to step 14, gifts for pre-owned items to step 26, storefront SEO screens to step 32) · **Depends on:** 12, 09

## Goal
Everything attached to a product beyond prices: specification tables (including scraping them from a web page), SEO, long descriptions, images and videos, care plans, gift products, and barcode labels.

## What exists
- **Module** `src/modules/product-content/` (`prisma/schema/product-content.prisma`, migration `20261205051143_product_content`), importing `CatalogModule`: spec groups and product specs, `SeoMeta`, product images and videos, care plans and the plans each product offers, gift rules and their items.
- **Scraper** `scraping/spec-parser.ts` (cheerio; Laravel's three strategies; unit-tested against saved HTML) and `scraping/safe-fetch.ts` (address guard on every hop, 15 s, 5 MB; unit-tested). `PageFetcher` is a provider, so tests swap the network out.
- **Barcodes** `barcodes/ean13.ts` (check digit, in-store numbers with prefix 200), `BarcodesService` (assign, label data), `barcodes/label-sheet.ts` (60 x 40 mm thermal pages and A4 sheets of 24; Laravel's label: product, variant, MRP, bars, code), the `barcodes.labels` document kind and `POST /barcodes/labels/pdf` for a few labels at once.
- **Guards added to step 12:** a gifted variant can't be deleted (a `VariantUsageCheck`); an attribute value with gallery images or videos can't be removed; deleting a category or brand deletes its SEO rows; the nightly file cleanup knows gallery images.
- **Events:** content changes emit `catalog.product.changed` (SEO of categories and brands their own events).
- **Audit:** spec groups, SEO rows, care plans and gift rules have their own entries; specs, gallery and care plan changes are entries on the product; new barcodes are `ProductVariant` entries.
- **Seed:** care plans, spec groups with items, specification tables of two phones, care plans on the phones, a free charger with the Galaxy S24 (not in production). Demo roles: Store Manager gets specifications, SEO read, care plan and gift read, barcodes; Cashier gets care plan and gift read; Inventory Clerk gets barcodes.
- **Tests:** unit (`test/unit/modules/product-content/`: parser fixtures, address guard, EAN-13, label layout) and e2e (`test/product-content.e2e-spec.ts`, 33 tests).

## Decisions
- ⚠️ **Owner decision: labels are server PDFs** (asked 2026-12-05): `barcodes.labels` makes them in the background (up to 2000), `POST /barcodes/labels/pdf` at once (up to 100), and `POST /barcodes/labels` returns the label data as JSON for printing in the browser.
- **Variant barcodes live on the variant** (`ProductVariant.barcode`, step 12), not in a separate `BarcodeLabel` table: Laravel's `barcodes` table had no migration and its barcode routes work on `product_serials`. New numbers are in-store EAN-13 (GS1 prefix 200, never a maker's number). Labels use EAN-13 when the code is a valid one, else Code 128.
- **Serial labels move to step 14** with the serials: `barcode-generates`, `barcode-generated-pdf`, `product-print-barcodes`, `product-barcodes`, `DELETE product/barcodes/{barcode}`, the `Printed` history and the `barcodes.serials` document, which reuses `label-sheet.ts` (it already takes a QR code per label).
- **The scrape runs in the request**, not a BullMQ job: it is one page with a 15 s limit and the user waits for the preview, as in Laravel. The address guard (not an allow-list of sites) keeps it off the internal network: any public page can be read, as Laravel allowed.
- **SEO is the `SeoMeta` table now**, shaped for step 32: `storefrontId` "" is the shared row and an ONLINE branch's row overrides it field by field (Laravel's per-shop long descriptions fell back the same way). Laravel's SEO update also renamed the record and changed its slug; here the name and slug are edited on the record (`PATCH /products|categories|brands/:id`).
- **Care plans keep Laravel's meaning:** `percent` of the item's price, 1 to 100 (`cares.value`; the sale screen showed "Name (5%)"). The plan's `price`, `durationDays` and `terms` were not in Laravel; `description` covers the text.
- **Gift items:** a product (any variant) or one variant of it, as Laravel's nullable `product_variant_id` allowed; the same gift can't be listed twice. Status is set (`isActive`), not toggled. Laravel's delete check against order items comes with orders (the foreign key refuses, 409).
- **One primary image per colour** is kept by the server (the first, unless another is picked); Laravel left it to the screen.

## Laravel code to read
- Specifications: `Pos/SpecificationGroup/SpecificationGroupController.php` (`specification_groups`: `name, parent_id`; two levels), `Pos/Product/ProductSpecificationController.php` (`product_specifications`: `product_id, parent_id, sub_id, details`), `Pos/Product/ProductSpecScrapeController.php` (`scrape` fetches a URL with a 15 s timeout and parses the spec table; `saveSpecs` stores it), lookups `selected/specifications`, `all-specifications`, `all-specifications/{id}`
- SEO: `Landlord/Ecommerce/SeoController.php` (`ecommerce/seo/{model}/{id}`, `PATCH seo/product|category|brand/{id}`), `Services/Seo/SeoService.php`, model `Seo` (`tenant_id, model_type, model_id, title, description, long_description, tags`), `LongDescription` (`tenant_id, description, model_type, model_id`: per-shop long descriptions)
- Images and videos: `ProductImage` (`product_id, attribute_value_id, image_path, alt_text, order, is_primary`: images per colour), `ProductVideo`
- Care: `Pos/Care/CareController.php` (`cares`: `name, value`), `Pos/Product/ProductCareController.php` (`products/{product}/care`, table `product_cares`: product ↔ care), lookup `selected/cares`
- Gifts: `GiftProduct/GiftProductController.php` (`gift_products`: `product_id | pre_owned_id, is_active`; `gift_product_variants`: `gift_product_id, product_id, product_variant_id, qty`), `gift-products-by-product/{id}`, `gift-products-by-pre-owned/{id}`, `PATCH gift-products/{id}/status`
- Barcodes: `Pos/Product/ProductBarcodeController.php`, model `Barcode` (`product_id, barcode_number, use_code, serial_number, number`), `barcode-generates`, `barcode-generated-pdf`, `barcode-single-pdf`, `barcode-multi-pdf`, `product-barcode-generate`, `product-barcodes`, `product-print-barcodes`, `DELETE product/barcodes/{barcode}`, view `pdf/product-barcodes.blade.php`. Pre-generated serials are stored as `product_serials` with `status = generated` and `generated_by` (step 14).

## Laravel behaviour to match
1. **Spec groups** two levels deep (group → sub-item). A product's specs are rows of (group, sub-item, details). They can be added, edited and deleted one by one, or **scraped** from a product page URL and saved in bulk.
2. **SEO** per product, category and brand: title, description, long description, tags. **Long descriptions** can differ per shop/online store.
3. **Images** belong to a colour value (gallery per colour); one is primary; alt text; order.
4. **Care plans:** named care packages with a value (price), attached to products; sold as lines in sales and orders (steps 18, 25).
5. **Gift products:** a product (or a pre-owned item) gives free gift variants with quantities; active/inactive.
6. **Barcodes:**
   - generate barcodes for variants;
   - generate serial barcodes in advance (in-house IMEI/serial labels);
   - print a single label, multi-label sheets, or generated serial sheets as PDF;
   - list and delete barcodes.

## NestJS design
```prisma
model SpecGroup { id String @id @default(uuid())  name String  parentId String?  sortOrder Int @default(0)  @@map("spec_groups") }
model ProductSpec { id String @id @default(uuid())  productId String  groupId String  itemId String?  details String  sortOrder Int @default(0)  @@map("product_specs") }
model Seo { id String @id @default(uuid())  entityType SeoEntity /// PRODUCT, CATEGORY, BRAND, PRE_OWNED, PAGE, BLOG_POST...
  entityId String  branchId String?  title String?  description String?  longDescription String?  tags String[]  ogImageFileId String?  @@unique([entityType, entityId, branchId])  @@map("seo") }
model ProductImage { id String @id @default(uuid())  productId String  attributeValueId String?  fileId String  altText String?  sortOrder Int @default(0)  isPrimary Boolean @default(false)  @@map("product_images") }
model ProductVideo { id String @id @default(uuid())  productId String  url String  title String?  sortOrder Int @default(0)  @@map("product_videos") }
model CarePlan { id String @id @default(uuid())  name String  price Decimal @db.Decimal(15, 4)  durationDays Int?  terms String?  isActive Boolean @default(true)  @@map("care_plans") }
model ProductCarePlan { productId String  carePlanId String  @@id([productId, carePlanId])  @@map("product_care_plans") }
model GiftRule { id String @id @default(uuid())  productId String?  preOwnedId String?  isActive Boolean @default(true)  items GiftRuleItem[]  @@map("gift_rules") }
model GiftRuleItem { giftRuleId String  variantId String  quantity Int  @@id([giftRuleId, variantId])  @@map("gift_rule_items") }
model BarcodeLabel { id String @id @default(uuid())  variantId String  code String @unique  symbology String /// CODE128, EAN13
  serial String?  createdBy String  createdAt DateTime @default(now())  @@map("barcode_labels") }
```
- Long descriptions per shop are `Seo.longDescription` with `branchId`.
- ⭐ Spec scraping runs in a BullMQ job with a URL allow-list (no requests to private IPs), a 15 s timeout, and HTML parsing with `cheerio`. The result is a preview the user confirms before saving.
- ⭐ Label sheets are `DocumentJob` kinds (`barcodes.labels`, `barcodes.serials`) with layouts for A4 sheets and thermal label printers.

| Endpoint | Permission | Laravel |
|---|---|---|
| `/api/spec-groups` CRUD (tree) | `specifications:*` | `landlord/specification-groups*` |
| `/api/products/:id/specs` CRUD, `PUT /api/products/:id/specs` (bulk save) | `specifications:write` | `products/{product}/specifications*`, `save-specs` |
| `POST /api/products/specs/scrape` `{ url }` → preview | `specifications:write` | `products/scrape-specs` |
| `GET/PUT /api/seo/:entityType/:entityId?branchId=` | `seo:read`, `seo:write` | `ecommerce/seo/{model}/{id}`, `seo/product|category|brand/{id}` |
| `/api/products/:id/images` (add, reorder, alt text, primary, delete), `/api/products/:id/videos` | `products:write` | part of product create/update |
| `/api/care-plans` CRUD; `GET/PUT /api/products/:id/care-plans` | `care_plans:*`, `products:write` | `pos/cares*`, `products/{product}/care` |
| `/api/gift-rules` CRUD, `PATCH /:id/status`, `GET /api/gift-rules?productId=\|preOwnedId=` | `gifts:*` | `ecommerce/gift-products*` |
| `POST /api/barcodes` (generate for variants), `GET /api/barcodes`, `DELETE /api/barcodes/:id` | `barcodes:write`, `barcodes:read`, `barcodes:delete` | `product-barcode-generate`, `product-barcodes`, `product/barcodes/{barcode}` |
| `POST /api/barcodes/serials` (pre-generate serials, step 14), `GET /api/barcodes/serials?status=generated` | `barcodes:write` | `barcode-generates`, `barcode-generated-pdf` |
| `POST /api/documents` kind `barcodes.labels` / `barcodes.serials` | `barcodes:read` | `barcode-single-pdf`, `barcode-multi-pdf`, `product-print-barcodes` |
| Lookups `spec-groups`, `spec-items/:groupId`, `care-plans` | signed in | `selected/specifications`, `all-specifications*`, `cares` |

## Tests
- Unit: scraper parser against saved HTML fixtures; EAN-13 check digit.
- E2e: scrape preview → save; SEO per branch overrides company SEO; gift rule returned for its product; label PDF job finishes.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] Product SEO moves to step 32 (one `SeoMeta` table per storefront for pages, products, categories and brands). → `SeoMeta` exists now (shared row plus one per storefront); step 32 adds pages, slugs and its screens.
- [x] `pos/barcodes/{create-barcode,generate-barcode,print-barcode}`: generate serials automatically or by hand, then print labels. **New** printing is recorded (status `Printed`, by whom, when) and shows in the unit's history (step 14). → Variant barcodes and labels here; serial generation, serial labels and the `Printed` history moved to step 14.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (38)

- [x] `GET /api/admin/ecommerce/gift-products` (GiftProductController@index) → `GET /api/gift-rules`
- [x] `POST /api/admin/ecommerce/gift-products` (GiftProductController@store) → `POST /api/gift-rules`
- [x] `GET /api/admin/ecommerce/gift-products-by-pre-owned/{preOwnedId}` (GiftProductController@getByPreOwned) → GET /api/pre-owned/:id (gifts; step 26)
- [x] `GET /api/admin/ecommerce/gift-products-by-product/{productId}` (GiftProductController@getByProduct) → `GET /api/gift-rules/by-product/:productId`
- [x] `PATCH /api/admin/ecommerce/gift-products/{giftProduct}/status` (GiftProductController@statusToggle) → `PATCH /api/gift-rules/:id/status` (sets `isActive`)
- [x] `DELETE /api/admin/ecommerce/gift-products/{gift_product}` (GiftProductController@destroy) → `DELETE /api/gift-rules/:id`
- [x] `GET /api/admin/ecommerce/gift-products/{gift_product}` (GiftProductController@show) → `GET /api/gift-rules/:id`
- [x] `PUT|PATCH /api/admin/ecommerce/gift-products/{gift_product}` (GiftProductController@update) → `PATCH /api/gift-rules/:id`
- [x] `POST /api/admin/landlord/barcode-generated-pdf` (ProductBarcodeController@barcodeGeneratedPdf) → moved to step 14 (serial labels, `barcodes.serials`)
- [x] `GET /api/admin/landlord/barcode-generates` (ProductBarcodeController@generatedBarcode) → moved to step 14 (generated serials)
- [x] `POST /api/admin/landlord/barcode-multi-pdf` (ProductBarcodeController@multiBarcodePdf) → document `barcodes.labels` (`POST /api/documents`)
- [x] `POST /api/admin/landlord/barcode-single-pdf` (ProductBarcodeController@barcodeSinglePdf) → `POST /api/barcodes/labels/pdf`
- [x] `PATCH /api/admin/landlord/ecommerce/seo/brand/{id}` (SeoController@brandSeoUpdate) → `PUT /api/seo/brand/:id` (name and slug on `PATCH /api/brands/:id`)
- [x] `PATCH /api/admin/landlord/ecommerce/seo/category/{id}` (SeoController@categorySeoUpdate) → `PUT /api/seo/category/:id` (name and slug on `PATCH /api/categories/:id`)
- [x] `PATCH /api/admin/landlord/ecommerce/seo/product/{id}` (SeoController@productSeoUpdate) → `PUT /api/seo/product/:id` (name and slug on `PATCH /api/products/:id`)
- [x] `GET /api/admin/landlord/ecommerce/seo/{model}/{id}` (SeoController@show) → `GET /api/seo/:entityType/:entityId`
- [x] `POST /api/admin/landlord/product-barcode-generate` (ProductBarcodeController@barcodeGenerate) → `POST /api/barcodes/variants` (variants); serial generation moved to step 14
- [x] `GET /api/admin/landlord/product-barcodes` (ProductBarcodeController@barcodeList) → moved to step 14 (serial barcodes); variant barcodes are on `GET /api/products/:id/variants`
- [x] `POST /api/admin/landlord/product-print-barcodes` (ProductBarcodeController@printBarcode) → labels: `POST /api/barcodes/labels[/pdf]`; recording prints moved to step 14
- [x] `DELETE /api/admin/landlord/product/barcodes/{barcode}` (ProductBarcodeController@destroy) → moved to step 14 (serial barcodes); a variant barcode is cleared on `PUT /api/products/:id/variants`
- [x] `POST /api/admin/landlord/products/scrape-specs` (ProductSpecScrapeController@scrape) → `POST /api/products/specs/scrape`
- [x] `GET /api/admin/landlord/products/{product}/care` (ProductCareController@index) → `GET /api/products/:id/care-plans`
- [x] `POST /api/admin/landlord/products/{product}/care` (ProductCareController@store) → `PUT /api/products/:id/care-plans`
- [x] `POST /api/admin/landlord/products/{product}/save-specs` (ProductSpecScrapeController@saveSpecs) → `PUT /api/products/:id/specs` with `append: true`
- [x] `GET /api/admin/landlord/products/{product}/specifications` (ProductSpecificationController@index) → `GET /api/products/:id/specs` (groups: `GET /api/lookups/spec-groups`, `spec-items`)
- [x] `POST /api/admin/landlord/products/{product}/specifications` (ProductSpecificationController@store) → `POST /api/products/:id/specs`
- [x] `DELETE /api/admin/landlord/products/{product}/specifications/{specification}` (ProductSpecificationController@destroy) → `DELETE /api/products/:id/specs/:specId`
- [x] `PUT /api/admin/landlord/products/{product}/specifications/{specification}` (ProductSpecificationController@update) → `PUT /api/products/:id/specs/:specId`
- [x] `GET /api/admin/landlord/specification-groups` (SpecificationGroupController@index) → `GET /api/spec-groups`
- [x] `POST /api/admin/landlord/specification-groups` (SpecificationGroupController@store) → `POST /api/spec-groups` (a group with its items)
- [x] `DELETE /api/admin/landlord/specification-groups/{specification_group}` (SpecificationGroupController@destroy) → `DELETE /api/spec-groups/:id` (409 while in use)
- [x] `GET /api/admin/landlord/specification-groups/{specification_group}` (SpecificationGroupController@show) → `GET /api/spec-groups/:id`
- [x] `PUT|PATCH /api/admin/landlord/specification-groups/{specification_group}` (SpecificationGroupController@update) → `PATCH /api/spec-groups/:id` (items replace the list, keeping IDs; moving an item to another group dropped: its product rows would point at the wrong group)
- [x] `GET /api/admin/pos/cares` (CareController@index) → `GET /api/care-plans`
- [x] `POST /api/admin/pos/cares` (CareController@store) → `POST /api/care-plans`
- [x] `DELETE /api/admin/pos/cares/{care}` (CareController@destroy) → `DELETE /api/care-plans/:id`
- [x] `GET /api/admin/pos/cares/{care}` (CareController@show) → `GET /api/care-plans/:id`
- [x] `PUT|PATCH /api/admin/pos/cares/{care}` (CareController@update) → `PATCH /api/care-plans/:id`

### Tables (11)

- [x] `barcodes` (legacy (no migration)): Pos/Product/Barcode → `product_variants.barcode` (step 12); serial barcodes in step 14
- [x] `cares`: Pos/Care/Care → `care_plans`
- [x] `gift_product_variants`: Product/GiftProductVariant → `gift_rule_items`
- [x] `gift_products`: Product/GiftProduct → `gift_rules`, `pre_owned_gifts` (step 26)
- [x] `long_descriptions`: Pos/Description/LongDescription → `seo_meta.longDescription` per storefront
- [x] `product_cares`: Pos/Product/ProductCare → `product_care_plans`
- [x] `product_images` (legacy (no migration)): Pos/Product/ProductImage → `product_images`
- [x] `product_specifications`: Pos/ProductSpecification/ProductSpecification → `product_specs`
- [x] `product_videos`: Pos/Product/ProductVideo → `product_videos`
- [x] `seo`: Pos/Seo/Seo → `seo_meta`
- [x] `specification_groups`: Pos/SpecificationGroup/SpecificationGroup → `spec_groups`

### Permissions (32)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_cares` → `care_plans:write`
- [x] `create_gift_products` → `gifts:write`
- [x] `create_pre_owned_products_care` → `care_plans:write` (pre-owned in step 26)
- [x] `create_product_specifications` → `specifications:write`
- [x] `create_products_care` → `products:write`
- [x] `create_scrape_product_specifications` → `specifications:write`
- [x] `create_specification_groups` → `specifications:write`
- [x] `delete_cares` → `care_plans:delete`
- [x] `delete_gift_products` → `gifts:delete`
- [x] `delete_product_barcodes` → moved to step 14 (serial barcodes)
- [x] `delete_product_specifications` → `specifications:delete`
- [x] `delete_specification_groups` → `specifications:delete`
- [x] `product_barcode_generate` → `barcodes:write`
- [x] `product_print_barcodes` → `barcodes:read`
- [x] `scrape_product_specifications` → `specifications:write`
- [x] `update_brand_seo` → `seo:write`
- [x] `update_cares` → `care_plans:write`
- [x] `update_category_seo` → `seo:write`
- [x] `update_gift_products` → `gifts:write`
- [x] `update_product_seo` → `seo:write`
- [x] `update_product_specifications` → `specifications:write`
- [x] `update_specification_groups` → `specifications:write`
- [x] `view_barcode_generates` → moved to step 14 (generated serials)
- [x] `view_cares` → `care_plans:read`
- [x] `view_gift_products` → `gifts:read`
- [x] `view_pre_owned_products_care` → `care_plans:read` (pre-owned in step 26)
- [x] `view_product_barcodes` → `barcodes:read`
- [x] `view_product_serial_history` → moved to step 14
- [x] `view_product_specifications` → `specifications:read`
- [x] `view_products_care` → `products:read`
- [x] `view_seo` → `seo:read`
- [x] `view_specification_groups` → `specifications:read`

</details>
