# Step 33: Hero campaign studio (storefront home hero)

**Status:** ✅ Done (2026-12-09) · **Depends on:** 08, 12, 26, 27 · **Source:** frontend (replaces Laravel's simple sliders from step 27)

## What exists
- `src/modules/storefront/hero/`: `hero-rules.ts` (the frontend's live-campaign, schedule-overlap and status rules, the content envelope check and its product/variant/coupon references; pure, unit-tested), `hero-campaigns.service.ts` (campaigns, drafts, publish, schedule, archive, snapshots, preview links, the live hero), `hero-templates.service.ts`, `hero-experiments.service.ts` (A/B tests, event counting, daily stats), `hero.controllers.ts`.
- `prisma/schema/hero.prisma`, migration `20261219100000_hero_campaigns` (with a partial unique index: one running A/B test per placement).
- `WebsiteRefresh.heroes()` (every minute, one instance): asks the website to refresh `slider` when a scheduled campaign starts or ends. Publishing, archiving and A/B tests refresh it through the audit log.
- Tests: `test/unit/modules/storefront/hero/hero-rules.spec.ts`, `test/hero-campaigns.e2e-spec.ts`.
- The design below is the original plan; where they differ, the code and this part are right.

| Endpoint | Permission |
|---|---|
| `GET /api/hero-campaigns?placement=&status=&search=` (with `liveCampaignId`, `kpis`), `GET /:id` | `hero:read` |
| `POST /api/hero-campaigns` (blank `draft`, or `templateId`), `PATCH /:id` (rename), `DELETE /:id`, `PUT /:id/draft` (with `version`; 409 when stale) | `hero:write` |
| `POST /:id/publish`, `PUT /:id/schedule`, `POST /:id/archive` | `hero:publish` |
| `GET/POST /:id/snapshots`, `GET/DELETE /:id/snapshots/:snapshotId`, `POST /:id/snapshots/:snapshotId/restore` | `hero:read`, `hero:write` |
| `POST /:id/preview-link?source=DRAFT\|PUBLISHED`, `GET /:id/stats?from=&to=` | `hero:read` |
| `/api/hero-templates` list, get, create (from `content` or `campaignId`), edit, delete | `hero:read`, `hero:write` |
| `GET /api/hero-experiments`, `POST /api/hero-experiments`, `POST /:id/stop` | `hero:read`, `hero:publish` |
| Public: `GET /api/storefront/hero/HOME_HERO`, `GET /api/storefront/hero/preview/:id?source=&expires=&token=`, `POST /api/storefront/hero-events` (≤ 50 a batch, 60 batches a minute per address) | none |

## Decisions
Different from the plan, or not in it:
- **Enums are upper case** like the rest of the API (`HOME_HERO`, `DRAFT`, `PUBLISHED`, `SCHEDULED`, `ARCHIVED`); the frontend maps its lower-case values. The schedule is `startsAt`/`endsAt` (ISO with offset), not `startAt`/`endAt`.
- **`displayStatus`** (`LIVE`, `PUBLISHED`, `SCHEDULED`, `ENDED`, `DRAFT`, `ARCHIVED`), `abVariant`, `hasUnpublishedChanges`, `preset`, `zoneCount`, `slideCount` come with each campaign, worked out as the frontend's `campaignRows` does, so the manager needs no content to draw its rows.
- **Content holds image and video links**, not file ids: the studio picks them from the media library (step 08), whose links are stable. The API does not rewrite them.
- **Missing references do not block publishing.** Product layers carry a fallback snapshot, so publish and schedule return `missingReferences` (deleted products, unknown variants and coupons) for the studio to warn about.
- **Archive stops the campaign's A/B test**; delete removes its snapshots, numbers and tests. A stopped test is kept (with `stoppedAt`) so its numbers stay; at most one runs per placement.
- **Templates are stored, not seeded.** The frontend's five seed templates point at its demo products, so the gallery starts empty; "save as template" (`campaignId`) fills it.
- **Events:** `IMPRESSION`, `CTA_CLICK`, `HOTSPOT_CLICK`, `COUPON_CLICK`, counted per campaign, arm (`A`, `B`, `NONE`) and day in the business time zone; raw events are not kept. `clickRate` = clicks per 100 impressions.
- **Draft saves are not audited** (the studio saves often and the storefront does not change); create, rename, delete, publish, schedule and archive are.
- **One placement, every store:** campaigns are not per storefront yet, as the studio has no store picker.
- **JSON body limit is 2 MB** (content may be up to 1 MB); it was Express's 100 KB.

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
- [ ] The Slider Studio, campaign manager and preview work on this API, and the storefront reads the live hero from it (frontend work; the API is done).
- [ ] Laravel's sliders are migrated or retired (step 30).
