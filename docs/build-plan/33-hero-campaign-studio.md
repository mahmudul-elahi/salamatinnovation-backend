# Step 33: Hero campaign studio (storefront home hero)

**Status:** ⬜ · **Depends on:** 08, 12, 26, 27 · **Source:** frontend (replaces Laravel's simple sliders from step 27)

## Goal
Store and serve the storefront's home-page hero campaigns built in the frontend's Slider Studio: drafts and published versions, schedules, named snapshots, templates, A/B tests, and click/impression numbers.

## Frontend screens
`/admin/ecommerce/sliders` (campaign manager), `/sliders/studio/[campaignId]` (editor), `/sliders/preview/[campaignId]` (public preview with `?source=draft|published&viewport=&ab=`). Types in `src/types/heroStudio.ts` (1,280 lines); store `ecommerce/marketing/useSliderStudioStore` (IndexedDB):
- **Campaign:** `name`, `placement` (`home_hero`), `status` (`draft`, `published`, `scheduled`, `archived`), `schedule {startAt, endAt}` (Asia/Dhaka, open-ended allowed), `draft` and `published` content, `publishedAt`, `snapshots[]`, `templateId`, `schemaVersion` (2 today; the frontend migrates older content).
- **Content** is one JSON document: a layout (`cinema`, bento grids, peek carousel), zones with slides, backgrounds (image, gradient, video, day/night), and layers (product cut-outs, text, stickers, badges, widgets such as countdown, coupon, hotspots, colour swatches). Layers point at products, variants, coupons and barcodes by id; the frontend server fills in live prices.
- **Actions:** create from a template or blank, rename, delete, save draft, publish, schedule (refused when it overlaps another campaign on the same placement), save/restore snapshots, start/stop an A/B test (two campaigns, `splitA` 50%, one test per placement).
- **Storefront:** the visitor gets an A or B bucket in a cookie; the hero sends analytics events (CTA, hotspot and coupon clicks).

## Decide first
- ⚠️ **Owner decision:** keep Laravel's simple sliders (step 27) for the old storefront until the switch, then retire them, or run both. Recommended: build this step and retire the old sliders at step 30.
- The content stays **frontend-owned JSON**: the API checks its envelope (`schemaVersion`, `placement`, size limit, referenced file/product/coupon ids exist) and stores it as is. Rendering rules live only in the frontend.

## NestJS design
```prisma
model HeroCampaign {
  id            String   @id @default(uuid())
  name          String
  placement     String   /// home_hero
  status        HeroCampaignStatus /// DRAFT, PUBLISHED, SCHEDULED, ARCHIVED
  schemaVersion Int
  draft         Json
  published     Json?
  publishedAt   DateTime?
  startsAt      DateTime?
  endsAt        DateTime?
  templateId    String?
  version       Int      @default(0) /// optimistic locking for draft saves
  createdBy     String
  updatedBy     String?
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  snapshots     HeroSnapshot[]
  @@index([placement, status])
  @@map("hero_campaigns")
}
model HeroSnapshot { id String @id @default(uuid())  campaignId String  name String  content Json  createdBy String  createdAt DateTime @default(now())  @@map("hero_snapshots") }
model HeroExperiment { id String @id @default(uuid())  placement String  campaignAId String  campaignBId String  splitA Int @default(50)  startedAt DateTime @default(now())  stoppedAt DateTime?  @@map("hero_experiments") }
/// Daily totals; raw events are not kept.
model HeroStat { campaignId String  variant String /// A, B or -
  day DateTime @db.Date  event String /// impression, cta_click, hotspot_click, coupon_click
  count Int  @@id([campaignId, variant, day, event])  @@map("hero_stats") }
```
- Draft saves send the `version` they edited; a stale version gets 409, so two editors never overwrite each other silently.
- Publishing copies the draft to `published`. Scheduling checks for overlap on the placement. A scheduled job (`@nestjs/schedule` + `@OnOneInstance()`) switches campaigns at `startsAt` / `endsAt` and asks the storefront to refresh (step 27's `WebsiteRefresh`).
- Images and videos are files from step 08; content holds file ids, and the public endpoint returns links.

| Endpoint | Permission |
|---|---|
| `/api/hero-campaigns` list, create, get, rename, delete; `PUT /:id/draft` (with `version`) | `hero:read`, `hero:write` |
| `POST /:id/publish`, `PUT /:id/schedule`, `POST /:id/archive` | `hero:publish` |
| `/api/hero-campaigns/:id/snapshots` list, create, `POST /:snapshotId/restore`, delete | `hero:write` |
| `GET /api/hero-templates` | `hero:read` |
| `/api/hero-experiments` start, stop, list (with the stats per arm) | `hero:publish` |
| Public: `GET /api/public/hero/:placement` (the live campaign or the A/B pair with `splitA`), `GET /api/public/hero/preview/:id?source=` (signed preview link), `POST /api/public/hero-events` (batched, rate-limited) | none |

## Tests
- E2e: a stale draft save is refused; two scheduled campaigns cannot overlap; the live endpoint switches at the scheduled time (fake clock); an A/B test returns both campaigns and the split; events are counted per campaign, arm and day; a deleted product referenced by a layer is reported when publishing.

## Done when
- [ ] The Slider Studio, campaign manager and preview work on this API, and the storefront reads the live hero from it.
- [ ] Laravel's sliders are migrated or retired (step 30).
