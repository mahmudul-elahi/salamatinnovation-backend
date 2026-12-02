# Step 13: Product content: specs, SEO, images, care, gifts, barcodes

**Status:** ⬜ · **Depends on:** 12, 09

## Goal
Everything attached to a product beyond prices: specification tables (including scraping them from a web page), SEO, long descriptions, images and videos, care plans, gift products, and barcode labels.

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

- [ ] Product SEO moves to step 32 (one `SeoMeta` table per storefront for pages, products, categories and brands).
- [ ] `pos/barcodes/{create-barcode,generate-barcode,print-barcode}`: generate serials automatically or by hand, then print labels. **New** printing is recorded (status `Printed`, by whom, when) and shows in the unit's history (step 14).

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (38)

- [ ] `GET /api/admin/ecommerce/gift-products` (GiftProductController@index)
- [ ] `POST /api/admin/ecommerce/gift-products` (GiftProductController@store)
- [ ] `GET /api/admin/ecommerce/gift-products-by-pre-owned/{preOwnedId}` (GiftProductController@getByPreOwned)
- [ ] `GET /api/admin/ecommerce/gift-products-by-product/{productId}` (GiftProductController@getByProduct)
- [ ] `PATCH /api/admin/ecommerce/gift-products/{giftProduct}/status` (GiftProductController@statusToggle)
- [ ] `DELETE /api/admin/ecommerce/gift-products/{gift_product}` (GiftProductController@destroy)
- [ ] `GET /api/admin/ecommerce/gift-products/{gift_product}` (GiftProductController@show)
- [ ] `PUT|PATCH /api/admin/ecommerce/gift-products/{gift_product}` (GiftProductController@update)
- [ ] `POST /api/admin/landlord/barcode-generated-pdf` (ProductBarcodeController@barcodeGeneratedPdf)
- [ ] `GET /api/admin/landlord/barcode-generates` (ProductBarcodeController@generatedBarcode)
- [ ] `POST /api/admin/landlord/barcode-multi-pdf` (ProductBarcodeController@multiBarcodePdf)
- [ ] `POST /api/admin/landlord/barcode-single-pdf` (ProductBarcodeController@barcodeSinglePdf)
- [ ] `PATCH /api/admin/landlord/ecommerce/seo/brand/{id}` (SeoController@brandSeoUpdate)
- [ ] `PATCH /api/admin/landlord/ecommerce/seo/category/{id}` (SeoController@categorySeoUpdate)
- [ ] `PATCH /api/admin/landlord/ecommerce/seo/product/{id}` (SeoController@productSeoUpdate)
- [ ] `GET /api/admin/landlord/ecommerce/seo/{model}/{id}` (SeoController@show)
- [ ] `POST /api/admin/landlord/product-barcode-generate` (ProductBarcodeController@barcodeGenerate)
- [ ] `GET /api/admin/landlord/product-barcodes` (ProductBarcodeController@barcodeList)
- [ ] `POST /api/admin/landlord/product-print-barcodes` (ProductBarcodeController@printBarcode)
- [ ] `DELETE /api/admin/landlord/product/barcodes/{barcode}` (ProductBarcodeController@destroy)
- [ ] `POST /api/admin/landlord/products/scrape-specs` (ProductSpecScrapeController@scrape)
- [ ] `GET /api/admin/landlord/products/{product}/care` (ProductCareController@index)
- [ ] `POST /api/admin/landlord/products/{product}/care` (ProductCareController@store)
- [ ] `POST /api/admin/landlord/products/{product}/save-specs` (ProductSpecScrapeController@saveSpecs)
- [ ] `GET /api/admin/landlord/products/{product}/specifications` (ProductSpecificationController@index)
- [ ] `POST /api/admin/landlord/products/{product}/specifications` (ProductSpecificationController@store)
- [ ] `DELETE /api/admin/landlord/products/{product}/specifications/{specification}` (ProductSpecificationController@destroy)
- [ ] `PUT /api/admin/landlord/products/{product}/specifications/{specification}` (ProductSpecificationController@update)
- [ ] `GET /api/admin/landlord/specification-groups` (SpecificationGroupController@index)
- [ ] `POST /api/admin/landlord/specification-groups` (SpecificationGroupController@store)
- [ ] `DELETE /api/admin/landlord/specification-groups/{specification_group}` (SpecificationGroupController@destroy)
- [ ] `GET /api/admin/landlord/specification-groups/{specification_group}` (SpecificationGroupController@show)
- [ ] `PUT|PATCH /api/admin/landlord/specification-groups/{specification_group}` (SpecificationGroupController@update)
- [ ] `GET /api/admin/pos/cares` (CareController@index)
- [ ] `POST /api/admin/pos/cares` (CareController@store)
- [ ] `DELETE /api/admin/pos/cares/{care}` (CareController@destroy)
- [ ] `GET /api/admin/pos/cares/{care}` (CareController@show)
- [ ] `PUT|PATCH /api/admin/pos/cares/{care}` (CareController@update)

### Tables (11)

- [ ] `barcodes` (legacy (no migration)): Pos/Product/Barcode
- [ ] `cares`: Pos/Care/Care
- [ ] `gift_product_variants`: Product/GiftProductVariant
- [ ] `gift_products`: Product/GiftProduct
- [ ] `long_descriptions`: Pos/Description/LongDescription
- [ ] `product_cares`: Pos/Product/ProductCare
- [ ] `product_images` (legacy (no migration)): Pos/Product/ProductImage
- [ ] `product_specifications`: Pos/ProductSpecification/ProductSpecification
- [ ] `product_videos`: Pos/Product/ProductVideo
- [ ] `seo`: Pos/Seo/Seo
- [ ] `specification_groups`: Pos/SpecificationGroup/SpecificationGroup

### Permissions (32)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `create_cares` → `care_plans:write`
- [ ] `create_gift_products` → `gifts:write`
- [ ] `create_pre_owned_products_care` → `care_plans:write`
- [ ] `create_product_specifications` → `specifications:write`
- [ ] `create_products_care` → `care_plans:write`
- [ ] `create_scrape_product_specifications` → `specifications:write`
- [ ] `create_specification_groups` → `specifications:write`
- [ ] `delete_cares` → `care_plans:delete`
- [ ] `delete_gift_products` → `gifts:delete`
- [ ] `delete_product_barcodes` → `barcodes:delete`
- [ ] `delete_product_specifications` → `specifications:delete`
- [ ] `delete_specification_groups` → `specifications:delete`
- [ ] `product_barcode_generate` → `barcodes:export`
- [ ] `product_print_barcodes` → `barcodes:read`
- [ ] `scrape_product_specifications` → `specifications:write`
- [ ] `update_brand_seo` → `seo:write`
- [ ] `update_cares` → `care_plans:write`
- [ ] `update_category_seo` → `seo:write`
- [ ] `update_gift_products` → `gifts:write`
- [ ] `update_product_seo` → `seo:write`
- [ ] `update_product_specifications` → `specifications:write`
- [ ] `update_specification_groups` → `specifications:write`
- [ ] `view_barcode_generates` → `barcodes:read`
- [ ] `view_cares` → `care_plans:read`
- [ ] `view_gift_products` → `gifts:read`
- [ ] `view_pre_owned_products_care` → `care_plans:read`
- [ ] `view_product_barcodes` → `barcodes:read`
- [ ] `view_product_serial_history` → `barcodes:read`
- [ ] `view_product_specifications` → `specifications:read`
- [ ] `view_products_care` → `care_plans:read`
- [ ] `view_seo` → `seo:read`
- [ ] `view_specification_groups` → `specifications:read`

</details>
