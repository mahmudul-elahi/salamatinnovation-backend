# Step 32: SEO for both storefronts, sitemap, robots.txt, price ranges

**Status:** ✅ Done (2026-12-09) · **Depends on:** 04, 12, 13, 27 · **Source:** frontend (Laravel had only per-product SEO, step 13)

## What exists
- `src/modules/storefront/seo/`: `site-seo.service.ts` (settings, meta list, sitemap), `sitemap.ts` (defaults, merging, robots.txt and sitemap XML; pure, unit-tested), `site-seo.controllers.ts`.
- `src/modules/storefront/price-ranges/` (CRUD and the public list; counts come from `Catalogue.priceCounts`).
- `prisma/schema/product-content.prisma` (`SeoConfig`, `PriceRange`), migrations `20261217100000_price_ranges` and `20261218100000_seo_configs`.
- The design below is the original plan; where they differ, the code and this part are right.

| Endpoint | Permission |
|---|---|
| `GET/PUT /api/seo/storefronts/:storefront/config` | `seo:read`, `seo:write` |
| `GET /api/seo/storefronts/:storefront/meta?entityType=PRODUCT\|CATEGORY\|BRAND\|PAGE` | `seo:read` |
| `GET /api/seo/storefronts/:storefront/sitemap-preview` | `seo:read` |
| `/api/price-ranges` CRUD, with `productCount` | `price_ranges:read`, `price_ranges:write` |
| Public: `GET /api/storefront/seo?store=&page=`, `/api/storefront/robots.txt?store=`, `/api/storefront/sitemap.xml?store=&part=`, `/api/storefront/price-ranges` | none |

## Decisions
Different from the plan:
- **Admin routes are under `/seo/storefronts/:storefront/…`**, not `/seo/:storefront/…`: the step-13 route `GET /seo/:entityType/:entityId` would take `/seo/tekzo/config`.
- **Public routes are under `/storefront`**, like the rest of the website's API, not `/public`. The website serves `/robots.txt` and `/sitemap.xml` from them.
- **No `PAGE` rows in `SeoMeta`.** Step 27 gave each CMS page its own per-store `metaTitle`, `metaDescription` and `tags`; the meta list reads them from there, and pages are edited with `PATCH /cms/pages/{id}`. Adding `PAGE` would have kept the same values twice.
- **No `slug` or `isActive` on `SeoMeta`.** A record's slug and visibility are its own (product, category, brand), so the meta list reads them from the record.
- **Editing meta stays on step 13's routes** (`PUT/DELETE /seo/:entityType/:entityId?storefrontId=`, shared row plus a store's own); the meta list only reads.
- **Settings are stored as JSON per section** and read over the defaults, so a store that never saved has working values, and a setting added later has a value for stores saved before.
- **The sitemap needs `canonicalDomain`** (its links are absolute): without it, `sitemap.xml` is a 404 and the preview says why. robots.txt gets a `Sitemap:` line when it has none and the domain is set.
- **Sitemap cache:** built per store, kept 10 minutes, and dropped when a product, category or brand changes or the store's sitemap rules change.
- **Price ranges count both ends** (`minPrice ≤ price ≤ maxPrice`), as the storefront's price filter does, so a chip's count is what clicking it shows. Ranges may touch but not overlap; the server refuses an overlap, naming the range.

## Goal
Everything the storefronts need to be found: per-storefront site settings and share defaults, meta tags for every page, product, category and brand, a generated `sitemap.xml` and an editable `robots.txt`, plus the price-range filter chips.

## Frontend screens
`/admin/ecommerce/seo` with a storefront switch (**Salamat** / **Tekzo**) and tabs (types in `src/types/seo.ts`, stores `ecommerce/seo/{useSeoStore,useSeoConfigStore}`):
- **Site settings:** `siteName`, `canonicalDomain` (no trailing slash), `titleTemplate` (`%s | TEKZO`), `defaultMetaDescription`, `googleVerificationCode`.
- **Page metadata** for `pages`, `products`, `categories`, `brands`: `name`, `slug`, `description`, `metaTitle`, `metaDescription`, `metaTags`, `status`, and a category/brand on product records.
- **Social tags:** default `ogImage`, `ogTitleTemplate`, `twitterHandle`.
- **Sitemap and robots:** `robotsTxt`, and per source (`products`, `categories`, `brands`): `include`, `pathTemplate` (`/product/{slug}`), `priority` 0–1, `changeFrequency`; a preview of the generated URLs.
- **Price ranges** (shared by both storefronts; page `/admin/ecommerce/seo/price-ranges`): `label`, `minPrice`, `maxPrice` (null = and above), `status`, and a live product count; the screen warns about overlaps and gaps.

## Decide first
- A storefront is an `ONLINE` branch with a unique `slug` (`salamat`, `tekzo`), built in step 04. This step keys everything by that branch.
- Product SEO from step 13 moves here (one `SeoMeta` table for every kind of record), so there is one place to edit meta tags.
- **Step 13 already made `SeoMeta`** (`prisma/schema/product-content.prisma`, API `GET/PUT/DELETE /api/seo/{product,category,brand}/:id?storefrontId=`): `storefrontId` (`""` is the shared row every store falls back on, field by field), `entityType` (PRODUCT, CATEGORY, BRAND), `entityId`, `metaTitle`, `metaDescription`, `tags String[]`, `longDescription`. Extend it rather than adding a second table: add `PAGE` to `SeoEntityType`, `slug` and `isActive`, and map this design's `metaTags` to `tags`.

## NestJS design
```prisma
/// Per-storefront SEO settings; one row per storefront.
model SeoConfig {
  storefrontId  String  @id
  site          Json    /// siteName, canonicalDomain, titleTemplate, defaultMetaDescription, googleVerificationCode
  social        Json    /// ogImageFileId, ogTitleTemplate, twitterHandle
  robotsTxt     String
  sitemapRules  Json    /// { products|categories|brands: { include, pathTemplate, priority, changeFrequency } }
  updatedAt     DateTime @updatedAt
  @@map("seo_configs")
}
/// Meta tags of one record on one storefront.
model SeoMeta {
  id              String   @id @default(uuid())
  storefrontId    String
  entityType      SeoEntityType /// PAGE, PRODUCT, CATEGORY, BRAND
  entityId        String
  slug            String
  metaTitle       String?
  metaDescription String?
  metaTags        String?
  isActive        Boolean  @default(true)
  updatedAt       DateTime @updatedAt
  @@unique([storefrontId, entityType, entityId])
  @@unique([storefrontId, entityType, slug])
  @@map("seo_meta")
}
model PriceRange {
  id        String   @id @default(uuid())
  label     String
  minPrice  Decimal  @db.Decimal(15, 4)
  maxPrice  Decimal? @db.Decimal(15, 4)
  isActive  Boolean  @default(true)
  sortOrder Int      @default(0)
  @@map("price_ranges")
}
```
Rules: templates must contain `%s`; `canonicalDomain` is an https URL without a trailing slash; `pathTemplate` contains `{slug}`; priority 0–1. Ranges may touch (0–500, 500–1000) but not overlap. The product count of a range uses each product's current selling price (step 12).

| Endpoint | Permission |
|---|---|
| `GET/PUT /api/seo/:storefront/config` | `seo:read`, `seo:write` |
| `/api/seo/:storefront/meta?entityType=` list, `PUT /:entityType/:entityId`, `DELETE` | `seo:read`, `seo:write` |
| `GET /api/seo/:storefront/sitemap-preview` | `seo:read` |
| `/api/price-ranges` CRUD (with `productCount`) | `price_ranges:read`, `price_ranges:write` |
| Public: `GET /api/public/:storefront/seo` (config + meta by slug), `/robots.txt`, `/sitemap.xml`; `GET /api/public/price-ranges` | none |

- `sitemap.xml` is generated from active, storefront-visible products, categories and brands (with their last change date), cached, and rebuilt when the catalogue changes; split into several files past 50,000 URLs.
- Every change asks the storefront to refresh its cached pages (step 27: add a rule to `REFRESH_RULES`).

### From step 25 (online orders)
- `GET seos/{pageSlug}` of the old storefront API: see [coverage/storefront-api.md](coverage/storefront-api.md).

## Tests
- E2e: the sitemap lists only active storefront records with the right path and `lastmod`; a hidden product disappears from it; robots.txt is served as text; an overlapping price range is refused; meta for the same slug on the two storefronts does not clash.

## Done when
- [x] Every SEO tab and the price-range page of the frontend have an API for both storefronts (the frontend's switch is its own step).
- [x] Step 13's product SEO uses `SeoMeta` (it did already).
