# Reply to "Backend issues — frontend handover"

The backend's answer to every entry in your list, as of 2026-12-09. Ids and sections match your page. Each entry
has one status:
- **fixed:** the live API now does what you asked. Drop the workaround.
- **answer:** nothing changed on the server; here is how it behaves.
- **open:** still to be built on our side.

## First: refresh your saved spec

Run `npm run api:types -- --fetch` against the live spec:

```
https://206.162.244.25.nip.io/api/openapi.json
```

Several entries still marked open on your page were fixed in the first deploy of 2026-12-09. Your page names some
of its changes (`x-permissions`, `byReason`) but not the rest. The live spec now has:
- **0** bare `type: object` fields (there were 79)
- **0** broken `$ref`s
- no `sortBy` without its list of values

### What changes in the generated types

| Change | What to do |
|---|---|
| The 79 untyped fields are typed | Delete the hand-written request DTOs in `src/types/api/*` |
| `LinkedFileDto` (new name) | Attachments on warranty requests and claims, leave requests and HR communications: `{ id, fileName, mimeType, url }`. `AttachmentDto` is now only on income and expense entries (it adds `size`, `createdAt`) |
| `MoneyCategoryRefDto` (new name) | Category on income and expense entries: `{ id, code, name }` |
| `AssetCategoryRefDto` (new name) | Category on assets: `{ id, name }` |
| `CategoryRefDto` | Now only the catalog category: `{ id, name }` |
| `FileKindStatsDto` (new) | `FileStatsDto.byKind`, see MEDIA-1 |
| `SerialEventDetailsDto` (new) | Serial event `details`, see SER-1 |
| `sortBy` gone from lists that never sorted by it | Those lists have a fixed order. The server still accepts `sortBy` there and ignores it, so nothing breaks |
| `x-permissions` on operations | See AUTH-14 |

---

## Contract (OpenAPI) quality

### SPEC-1 · `KindStatsDto` undefined — **fixed**
`KindStatsDto` exists, and `FileStatsDto.byKind` is `FileKindStatsDto` (see MEDIA-1).

### SPEC-2 · bare `type: object` fields — **fixed**
All 79 fields are typed, with `nullable: true` where null is allowed. Example: `CreateContactDto.email` is
`{ type: string, nullable: true }`.
- **Types:** location ids (`countryId`, `districtId`, `areaId`) are numbers, other ids UUID strings, money a decimal
  string (`creditLimit: "50000.00"`).
- **Also fixed:** `ProductSpecRowDto.group`, `itemId` and `item` are `string | null`.

### SPEC-3 · lookup kinds and their filters — **answer**
Each module registers its kinds when the server starts, so the static spec cannot list them. `GET /lookups` is the
full list at run time:

```json
{ "items": [ { "kind": "areas", "description": "…", "permission": null, "filters": { "districtId": "…" } } ] }
```

- `filters` lists the extra query parameters a kind takes besides `search`, `limit` and `ids`. Any other parameter
  is a 400.
- `permission` is what the kind needs; `null` means any signed-in user.
- Your list from the spec's text misses at least `stock-variants` (see INV-5). Build pickers from `GET /lookups`.

---

## Auth, session and platform

### AUTH-4 · API stability / versioning — **open**
No versioning promise yet. Keep regenerating from the live spec.

### AUTH-14 · permission names in the spec — **fixed**
Every operation that checks a permission has `"x-permissions": ["contacts:read"]`; all listed permissions are
required. That is 725 of the 924 operations.
- **The other 199:** no permission is checked. Any signed-in user may call them, or the route is public (sign-in,
  storefront). Gate those screens on sign-in only.
- **`GET /lookups/{kind}`:** the one exception. Each kind's permission is in `GET /lookups`, and a kind you lack
  answers 403.

### AUTH-15 · `X-Branch-Id` on writes — **answer**
- The header is read on **every** request, writes included. Send it on every branch-scoped call.
- Where an endpoint also takes a branch as a query value or field (`branchId` on `/stock*`, `fromBranchId` on
  transfers), that value wins. Without it, the header's branch is used.
- With neither, a user assigned to exactly one branch gets that branch. Any other user gets no branch, and a route
  that needs one answers **400**.
- A branch the user may not use answers **403**.

### AUTH-16 · refresh-token reuse grace period — **answer**
- There is no grace period: a refresh token works exactly once.
- Reusing one is a **401**, but it does **not** sign the session out.
- Your approach (one refresh in flight, shared across tabs) is right. A tab that loses the race should pick up the
  tokens the other tab stored, not log out.

### AUTH-17 · "MFA setup required" — **answer**
- **When:** the organisation requires two-step sign-in, and the session signed in with a password only.
- **What:** every route except the MFA-setup ones answers **403** with `code: "MFA_ENROLLMENT_REQUIRED"`.
- **Where the code is:** a top-level field of the error body,
  `{ success: false, statusCode, message, code, path, timestamp }`.
- **What to show:** the setup screen (`POST /auth/mfa/totp/setup`), or passkey sign-in.
- The realtime socket sends the same code.

### AUTH-18 · set-password link — **answer**
- The emailed link is `${APP_URL}/set-password?token=…`; your page sends the token to reset-password.
- `APP_URL` is a server setting. Send us your admin app's URL for each environment.

### AUTH-19 · `Content-Disposition` and production CORS — **fixed** (header)
- `Content-Disposition` is in `Access-Control-Expose-Headers`, so downloads get their real file name.
- Allowed origins are a server setting. Staging allows `https://salamat-innovation-theta.vercel.app` and
  localhost 3000/5173. Send us your production admin and storefront origins.

---

## Payment methods

### PM-1 · `PaymentMethodDto.director` — **fixed**
`RefDto | null` (`{ id, name }`). Switch to the generated type.

---

## Contacts

### CT-1 · nested refs — **fixed**
All typed and nullable: `ContactDto.country` / `district` / `area` (`PlaceDto`), `createdBy` (`NamedDto`),
`ContactDocumentDto.addedBy` (`AddedByDto`), `TimelineItemDto.branch` (`TimelineBranchDto`) and
`PhoneLookupDto.contact` (`ContactDto`).

### CT-2 · `sortBy` for `GET /contacts` — **fixed**
- `GET /contacts`: `name | createdAt | rating | updatedAt`.
- `GET /partners`: `name | businessName | code | createdAt`.

Both default to newest first.

### CT-4 · customer lists — planned
Agreed, not a defect.

---

## Catalog

### CAT-1 · `CategoryDto.parent` — **fixed**
- `CategoryDto.parent` is `CategoryRefDto | null`, and `CategoryRefDto` is `{ id, name }`.
- The `{ id, code, name }` you saw belonged to a different class with the same name. Which of the two the spec
  showed depended on load order, so it changed between exports.
- Those classes are now renamed (see the table at the top).

### CAT-2 · spec-group permissions — **fixed**
`specifications:read`, `specifications:write` and `specifications:delete`, in `x-permissions`.

### CAT-3 · `sortBy` values — **fixed**
A list whose spec has no `sortBy` has a fixed server order and ignores `sortBy`. Where a list sorts, the values are
published as an enum. Nothing is left to publish, so `sortBy⚠` can go from your roadmap.

### CAT-4 · spec-group lookups vs CRUD — **answer**
Use `/spec-groups` on the management page. Use `/lookups/spec-groups` and `/lookups/spec-items` in pickers: small
searchable lists, at most 50.

### GIFT-1 · `GiftItemDto.variant` — **fixed**
`GiftVariantRefDto | null`.

---

## Products

### PRD-1 · `ProductDto.brand` — **fixed**
Always present, may be `null`: `RefDto | null`.

### PRD-2 · add or remove variants after create — **answer: it exists**
Not on `PUT /products/{id}/variants` (that one edits existing rows only), but on `PATCH /products/{id}`:
- Send `variants` with the **whole** list. Each row is identified by its `attributeValueIds`.
- A row whose values match an existing variant keeps that variant: its id, SKU, history, and any price you leave
  out.
- A row with a new combination adds a variant.
- A variant left out is deleted. That is refused with **409** while it has history (stock, serials, sales);
  deactivate it instead (`isActive: false`).
- Send `attributeIds` in the same request to change the product's attributes. Every variant row then needs one
  value per attribute.
- Changing a price needs `prices:write` as well as `products:write`.

You can unlock the variant rows and attributes on the edit form.

---

## Media library

### MEDIA-1 · `FileStatsDto.byKind` — **fixed**
Fixed keys `IMAGE`, `PDF`, `VIDEO`, `DOCUMENT`, `SPREADSHEET`, each `{ count, bytes }`. Every kind is always
present, with zeros when empty.

### MEDIA-2 · direct (signed) upload — **fixed**
Storage is now reachable on the API's own domain, and the whole flow was tested from outside: upload, confirm,
download, delete.
1. `POST /files/uploads` with `{ name, contentType, size }` (the exact byte count). The answer has `file` and
   `upload: { url, headers, expiresAt }`.
2. `PUT` the raw bytes to `upload.url` with **exactly** `upload.headers` (`Content-Type`, `Content-Length`), within
   30 minutes. Send no `Authorization` header: the URL is signed.
3. `POST /files/{id}/confirm`. The file is then `READY`.

Details:
- `upload.url` is on `https://206.162.244.25.nip.io/salamat-pos-erp/…`.
- CORS allows `PUT`, `GET` and `HEAD` from the origins the API allows, and exposes `ETag`.
- Up to 500 MB (videos, PDFs).
- Show progress with `XMLHttpRequest.upload.onprogress`; `fetch` cannot report upload progress.
- A `PUT` with another type or size is refused by storage (403). Confirm checks the bytes themselves.
- Unconfirmed uploads are deleted after a day.

You can lift the 20 MB limit and switch large files and videos to this flow.

---

## Barcodes and serials

### SER-1 · `details` — **fixed**
`SerialEventDetailsDto`. Every key is optional; only those for the event's type are present:

| Key | When | Type |
|---|---|---|
| `number` | the event came from a document (transfer, adjustment, purchase, sale, return…) | string, e.g. `"ST-000012"` |
| `handedOverBy`, `receivedBy` | stock transfers | `{ id, name } \| null` |
| `mrp` | `GENERATED`: the MRP on the labels. `MRP_CHANGED`: the change | `"125000.00"`, or `{ from: string \| null, to: string \| null }` |
| `previousStatus` | trade-ins | `SerialStatus` |
| `faulty` | the unit moved as faulty stock | `true` |

### LBL-1 · over 100 labels — planned
Use `POST /documents` when you wire the documents module.

### LBL-2 · label designer — **question back to you**
In the old system, `pos/barcodes/create-barcode` *made* serial numbers (automatically or typed in), and that is
what our migration plan maps it to: `POST /serials/generate`, which you already use. If your screen designs the
*label layout* instead (size, which fields, barcode type), that is new. Tell us which fields a design has and where
it is used, and we will build it. Until then, labels print with the fixed layout of `POST /serials/labels/pdf`.

---

## SEO

### SEO-1 · static pages, and the rest of the SEO screen — **fixed (new)**
Static pages are CMS pages: edit their `metaTitle`, `metaDescription` and `tags` with `PATCH /cms/pages/{id}`.

The SEO screen's other tabs now have an API. `:storefront` is the store's slug (`salamat`, `tekzo`).

| Tab | Endpoint (`seo:read` / `seo:write`) |
|---|---|
| Site settings, social tags, sitemap and robots | `GET` / `PUT /seo/storefronts/:storefront/config`. Send only what changes, at any depth: `{ site: { titleTemplate } }` |
| Page metadata | `GET /seo/storefronts/:storefront/meta?entityType=PRODUCT\|CATEGORY\|BRAND\|PAGE&search=&page=&limit=` (read-only; see below) |
| Sitemap preview | `GET /seo/storefronts/:storefront/sitemap-preview`: counts, file count, the first 100 URLs, warnings |

**Settings** (a store that never saved gets defaults, with `updatedAt: null`):
- `site`: `siteName`, `canonicalDomain`, `titleTemplate`, `defaultMetaDescription`, `googleVerificationCode`.
- `social`: `ogImageFileId` (an image from the media library, returned with `ogImageUrl`), `ogTitleTemplate`,
  `twitterHandle` (saved with a leading `@`).
- `robotsTxt`.
- `sitemapRules.{products,categories,brands}`: `include`, `pathTemplate`, `priority`, `changeFrequency`.

**Validation** (a **400** otherwise):
- Templates must contain `%s`.
- `canonicalDomain` is https with no path and no trailing slash.
- `pathTemplate` starts with `/` and contains `{slug}`.
- `priority` is 0–1, one decimal.

**The meta list:**
- Each row has `name`, `slug`, `path` (from the store's rules), `isActive` (shown on the store), `seo` (what the
  store shows) and `hasOwn` (the store has values of its own).
- Edit a product's, category's or brand's meta with `PUT /seo/{entityType}/{entityId}?storefrontId=`. Leave
  `storefrontId` out for the shared values.

**For the website** (no sign-in):
- `GET /storefront/seo?store=&page=`: site settings and share defaults, plus a CMS page's meta when `page` is a
  page slug (`page: null` when there is none). It replaces the old `seos/{pageSlug}`.
- `GET /storefront/robots.txt?store=`: text. Serve it at `/robots.txt`. A `Sitemap:` line is added when the store
  has a `canonicalDomain`.
- `GET /storefront/sitemap.xml?store=`: XML. Serve it at `/sitemap.xml`. It is a **404 until `canonicalDomain` is
  set**, because its links are absolute. Past 50,000 URLs it becomes an index of `/sitemap-N.xml`; serve those from
  `?part=N`.

### SEO-2 · price ranges — **fixed (new)**
Shared by every online store.

**Admin:** `GET|POST /price-ranges`, `GET|PATCH|DELETE /price-ranges/{id}`. Reading needs `price_ranges:read`;
the rest needs `price_ranges:write`.

| Field | |
|---|---|
| `label` | up to 100 characters, e.g. `Under 20,000` |
| `minPrice` | money string, included |
| `maxPrice` | money string, included; `null` = "and above" |
| `isActive` | default `true` |
| `sortOrder` | default `0`; the list is in `sortOrder`, then `minPrice` |
| `productCount` | read-only: products the storefront shows for the range now |

Rules:
- Ranges may **touch** (0–500 and 500–1000) but not **overlap**.
- An overlap, or a `maxPrice` not above `minPrice`, is a **400** naming the range it clashes with. The screen's own
  overlap warning can stay, but the server is the judge.
- Gaps between ranges are allowed. Warn about them on the screen if you like.
- `productCount` uses each product's current selling price, both ends included, exactly as
  `GET /storefront/products?minPrice=&maxPrice=` filters. A product priced exactly 500 counts in both 0–500 and
  500–1000, and shows under both chips.

**Storefront (no sign-in):** `GET /storefront/price-ranges` returns the active ranges, in order, as
`{ id, label, minPrice, maxPrice, productCount }`.
- Filter with `GET /storefront/products?minPrice=&maxPrice=`; leave `maxPrice` out when it is `null`.
- Saving a range refreshes the website's shop page.

**Roles:** super admins have the new permissions already. Grant `price_ranges:read` / `price_ranges:write` to other
roles in Roles.

You can remove the notice from the Price Ranges screen.

---

## Hero campaigns (Slider Studio)

### HERO-1 · Slider Studio API — **new**
The Slider Studio, campaign manager and preview can move from IndexedDB to the API. Everything is under the
**Hero campaigns** tag in the spec.

| Store action | Endpoint |
|---|---|
| list (manager rows, KPIs, live id) | `GET /hero-campaigns?placement=HOME_HERO&status=&search=` |
| open in the studio | `GET /hero-campaigns/{id}` (has `draft`, `published`, `version`) |
| `createBlank` | `POST /hero-campaigns` `{ name, schemaVersion, draft }` (draft from `generateBlankCampaign`) |
| `createFromTemplate` | `POST /hero-campaigns` `{ name, templateId }` |
| `renameCampaign` / `deleteCampaign` | `PATCH /hero-campaigns/{id}` `{ name }` / `DELETE /hero-campaigns/{id}` |
| `setDraft`, `applyTemplate` | `PUT /hero-campaigns/{id}/draft` `{ version, schemaVersion, draft, templateId? }` |
| `publishCampaign` | `POST /hero-campaigns/{id}/publish` |
| `scheduleCampaign` | `PUT /hero-campaigns/{id}/schedule` `{ startsAt, endsAt }` |
| archive | `POST /hero-campaigns/{id}/archive` |
| `saveSnapshot` / `restoreSnapshot` | `POST /hero-campaigns/{id}/snapshots` `{ name? }` / `POST …/snapshots/{snapshotId}/restore` |
| snapshot list | `GET /hero-campaigns/{id}/snapshots` (no content); `GET …/snapshots/{snapshotId}` has it |
| templates gallery | `GET /hero-templates` (no content); `GET /hero-templates/{id}`; `POST /hero-templates` `{ name, campaignId }` saves a campaign as a template |
| `startExperiment` / `stopExperiment` | `POST /hero-experiments` `{ campaignAId, campaignBId, splitA? }` / `POST /hero-experiments/{id}/stop` |
| A/B results | `GET /hero-experiments` (counts and `clickRate` per arm) |
| campaign numbers | `GET /hero-campaigns/{id}/stats?from=&to=` |
| preview page | `POST /hero-campaigns/{id}/preview-link?source=DRAFT` → open its `path` (works 24 h, no sign-in) |

**What differs from your types:**
- Enums are upper case: `HOME_HERO`; status `DRAFT | PUBLISHED | SCHEDULED | ARCHIVED`; arms `A | B`.
- The schedule is `schedule: { startsAt, endsAt }` (ISO with offset, `+06:00` as `fromDhakaInput` writes it).
- Campaign rows carry `displayStatus` (`LIVE | PUBLISHED | SCHEDULED | ENDED | DRAFT | ARCHIVED`), `abVariant`,
  `hasUnpublishedChanges`, `preset`, `zoneCount` and `slideCount`, worked out the way your `campaignRows` does, so
  the manager doesn't need any content. The list also returns `liveCampaignId` and `kpis { active, scheduled, drafts }`.
- `createdBy` / `updatedBy` are `{ id, name }` or `null`.
- Snapshots carry their own `schemaVersion`; run them through `migrateCampaign` like campaigns.

**Things to handle:**
- **Draft saves need `version`.** Send the `version` you loaded; every response gives you the next one. A **409**
  means someone else saved first. Reload and apply your change again. Restoring a snapshot also bumps the version.
- **Errors you'll see:**
  - Schedule: 400 when there's no start and no end, or the end isn't after the start. 409 when the window overlaps
    another scheduled campaign; the message names it, just like your `findScheduleConflict` text.
  - A/B test: 400 when both arms are the same campaign or one isn't published. 409 when a test is already running.
- **Check `missingReferences` after publishing.** Publish and schedule return `missingReferences { productIds,
  variantIds, couponIds }` (deleted or unknown ids in the content). Publishing still goes through, so show a warning.
- **Content limits:** content must be `{ topology, zones }` and at most 1 MB. Image and video links are stored as
  you send them.
- **Templates start empty.** Your five seed templates point at demo product ids, so they aren't on the server. Keep
  them in the frontend until real ones are saved with "save as template", or send me the ones to load.
- **Archiving** takes a campaign off the storefront and stops its A/B test. Publish it again to bring it back.

**Storefront (public):**
- `GET /storefront/hero/HOME_HERO` returns `{ experiment, campaign }`:
  - When an A/B test is running: `experiment { id, splitA, a, b }`. Bucket the visitor with your cookie and show
    `a` or `b`.
  - Otherwise: `campaign` (the live one) or `null`.
  - Each campaign has `id`, `name`, `schemaVersion`, `content` (the published content), `publishedAt` and
    `schedule`.
- `POST /storefront/hero-events` `{ events: [{ campaignId, variant, event }] }`:
  - `event` is one of `IMPRESSION | CTA_CLICK | HOTSPOT_CLICK | COUPON_CLICK`.
  - Send up to 50 events per call, and batch them (`sendBeacon` on unload is fine).
  - Please also send an `IMPRESSION` when the hero renders: click rates need them.
  - Your `HeroInteractionEvent` maps like this: `element: cta` → `CTA_CLICK`, and so on. `label` and `target`
    aren't stored.
- Scheduled campaigns start and end on their own. The server also tells the website to refresh `slider` at those
  times, as it does when you publish.

**Roles:** super admins already have the new permissions. Grant `hero:read`, `hero:write` and `hero:publish` to
other roles in Roles (Store Manager has `hero:read`).

---

## Chat inbox (WhatsApp, Messenger, Instagram)

### CHAT-1 · Chat inbox API — **new**
`/admin/crm/chat` can use the API now. Everything is under the **Chat** tag in the spec. Meta isn't connected yet;
the owner adds the accounts later in `PATCH /settings/chat`.

**Your types → API:**
- `ChatPlatform` → `channel` (`WHATSAPP | MESSENGER | INSTAGRAM`).
- `ChatStatus` → `status` (`OPEN | CLOSED`).
- `priority` → `HIGH | MEDIUM | LOW | null` (`null` is your `"None"`).
- `customerName` → `profileName`. A linked contact is also in `contact { id, name, phone }`.
- `assigneeId` → `assignedAgent { id, name } | null`.
- `MessageStatus` → `QUEUED | SENT | DELIVERED | READ | FAILED` for our replies, `RECEIVED` for the customer's
  messages. Your `sending` is our `QUEUED`, `error` is `FAILED`, and `errorMessage` says why.
- `senderId` → `direction` (`INBOUND | OUTBOUND`) plus `sender { id, name }` for the agent who replied.
- `text` → `body`. Messages also have a `type`: `TEXT`, `IMAGE`, `VIDEO`, `AUDIO`, `DOCUMENT`, `STICKER`, `TEMPLATE`,
  `LOCATION`, …

**Tabs:**

| Tab | Query |
|---|---|
| `all` | `GET /chat/conversations?status=OPEN` |
| `unassigned` | `?status=OPEN&assignee=unassigned` |
| `mine` | `?status=OPEN&assignee=me` |
| `closed` | `?status=CLOSED` |

Every list response also has `counts { all, unassigned, mine, closed, unread }` for the tab badges.

**Messages:**
- `GET /chat/conversations/{id}/messages` returns the newest page, oldest first. For older messages, pass
  `before=<first id>` while `hasMore` is true.
- Call `POST /chat/conversations/{id}/read` when the agent opens a conversation. It sets `unreadCount` to 0, and on
  WhatsApp the customer sees blue ticks.
- **Replying:** `POST /chat/conversations/{id}/messages` with one of:
  - `{ body }` for text.
  - `{ type: 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT', fileId, body? }` for a file. Upload it first with
    `POST /chat/attachments` (multipart `file`, up to 16 MB); a media-library file works too.
  - `{ type: 'TEMPLATE', templateName, templateLanguage, templateParams }`, WhatsApp only.
- The reply comes back `QUEUED`, then turns `SENT`, `DELIVERED` and `READ` over the socket.

**The 24-hour rule:** each conversation has `replyWindowEndsAt` and `canReply`. When `canReply` is false:
- WhatsApp: only an approved template can be sent. Templates are in `GET /chat/whatsapp-templates`, which gives
  `bodyText` and `paramCount`.
- Messenger and Instagram: the customer has to write again.

Sending free text anyway returns **422** with a message you can show.

**Who may act on a conversation:**
- Agents with `chat:reply` must **claim** a conversation (`POST /{id}/claim`) before replying, labelling, setting
  priority, linking a contact or closing it. Doing those on a conversation that isn't theirs returns 403.
- Claiming a conversation another agent has returns 409.
- `chat:manage` can act on any conversation. It's also needed to assign an agent or team, edit teams and labels,
  and sync templates.

**Other actions:**
- `reassign { agentId }` and `unassign`.
- `reopen`. A new customer message also reopens a closed conversation.
- `PUT /{id}/labels { labelIds }`.
- `PATCH /{id}/contact { contactId }`.
- `GET /{id}/assignments` for the history.

**Live updates:** sockets of users with `chat:read` join the inbox room automatically. Listen for:
- `chat.message.new` → `{ conversation, message }`. Covers new customer messages and our own replies.
- `chat.message.status` → `{ conversationId, message }`.
- `chat.conversation.updated` → `{ conversation }`.

**Integrations → Chat channels:** use `GET/PATCH /settings/chat`.
- Show the webhook address `https://<api>/api/webhooks/meta` with `webhookVerifyToken` for the Meta app.
- Tokens and secrets come back masked, like the courier settings.

**Roles:** `chat:read`, `chat:reply` and `chat:manage` are new. Store Manager has all three. Grant them to the
agents' roles.

---

## Integrations (developer API)

### INT-1 · Integrations API — **new**
`/admin/general/integrations` can use the API now. Everything is under the **Integrations** tag in the spec.

**Tabs:**
- **Hide `sales-channels` and `accounting-finance`.** The owner decided not to have them.
- `chat-channels` and `logistics-couriers` both come from `GET /integrations`. Filter by `category`:
  - `CHAT` for chat channels.
  - `COURIER` for couriers.
  - The same list also has `PAYMENT` (SSLCommerz, bKash) and `MESSAGING` (SMS, email). Show those where they fit.
- `developer-api` uses `/api-clients` and `/webhook-endpoints`.

**Connection → `IntegrationDto`:**
- `providerKey` → `key` (`whatsapp`, `messenger`, `instagram`, `pathao`, `steadfast`, `redx`, `bdcourier`,
  `sslcommerz`, `bkash`, `sms`, `email`).
- `providerName` → `name`.
- `status`:
  - `Connected` → `CONNECTED`.
  - `Disconnected` → `DISCONNECTED`.
  - `Sync_Warning` → `WARNING`. `problem` says why, e.g. `Sandbox mode is on` or `Missing: app secret`.
- `lastSyncedAt` → `lastActivityAt`.
- `accountName` → `accountName`.
- `metadata` → there is none. Use `settingsPath` (e.g. `/settings/couriers`) for the "configure" button.
- There is no connect/disconnect endpoint. A provider is connected by filling in its settings group.

**API credentials → `/api-clients`:**
- There are no sandbox/production environments: one list of keys.
- `POST /api-clients { name, permissions[], branchIds? }` returns `clientSecret` once. Show it with a copy button and
  "you won't see this again".
  - The list never returns the secret. Show `clientId` and a fixed mask.
  - `lastGeneratedAt` → `createdAt`. A rotate is not dated; the audit log has it.
  - `lastUsedAt` is when the key last asked for a token.
- `POST /api-clients/{id}/rotate` returns a new `clientSecret` once.
- `POST /api-clients/{id}/revoke` ends the key for good. It stays in the list with `status: REVOKED`.
- **403:** you picked a permission or branch you don't hold yourself, or the key can do more than you can.
  Offer only the user's own permissions in the picker.
- The outside system calls `POST /auth/client-token { clientId, clientSecret }`. It gets `{ accessToken, expiresIn }`
  back and uses the token like a user's.

**Webhook endpoints → `/webhook-endpoints`:**
- `subscribedEvents` → `events`. `GET /webhook-endpoints/events` lists the choices with descriptions. `"*"` means
  every event.
- `status` → `ACTIVE | PAUSED | FAILING`.
  - `FAILING` means it stopped after 20 failed deliveries in a row.
  - `POST /{id}/resume` starts it again (also for `PAUSED`). `POST /{id}/pause` pauses it.
- `POST /webhook-endpoints` returns `secret` once, like the key secret. `POST /{id}/rotate-secret` makes a new one.
- **URLs must be https on a public address.** Otherwise you get a 400 with the reason.
- `POST /{id}/test` sends a ping and answers `{ ok, delivery }`.
- `GET /{id}/deliveries?status=&event=` is the delivery log, newest first, kept 30 days.
  - Each delivery has `responseStatus`, `responseBody`, `error` and `attempts`.
  - `POST /{id}/deliveries/{deliveryId}/redeliver` sends one again.
- Show receivers how to check the signature, from the `GET /webhook-endpoints/events` description:
  `X-Webhook-Signature: t=…,v1=…`, an HMAC-SHA256 of `"<t>.<raw body>"`.

**Permissions:**
- `integrations:read`: the connection list.
- `api_clients:manage`: the keys.
- `webhooks:manage`: the webhooks.

## Upcoming modules

### INV-1 · `Idempotency-Key` on draft creates — **fixed**
`POST /stock-transfers` and `POST /stock-adjustments` take an optional `Idempotency-Key` header, as
`/cash-transfers` does.
- Make one UUID when the form opens, and send it with every retry of that save.
- A retry with the same key returns the first draft instead of making a second.
- **409** `IDEMPOTENCY_KEY_IN_USE`: the first request is still running; retry after `Retry-After` seconds.
- **422** `IDEMPOTENCY_KEY_REUSED`: the key was already used for a different request.

### INV-2 · `byReason` — **fixed**
Agreed. Every `StockReason` is present, as a required integer.

### INV-3 · permission for `POST /stock/verify` — **fixed**
Agreed: `inventory:admin`.

### INV-4 · the stock check returns ids only — **fixed**
- Each row of `StockCheckDto.levels[]` and `.serials[]` now has `branch` (`BranchRefDto`) and `variant`
  (`StockVariantDto`), the same shapes as on `StockRowDto`. `branchId` and `variantId` are still there.
- `branch` or `variant` is `null` only if it no longer exists. That can happen here, because the check looks for
  broken data.

### INV-5 · lookup kind for variants — **answer: it exists**
`GET /lookups/stock-variants`, gated on `inventory:read`; `products:read` is not needed.
- **Each item:** `id`, `label` (`Product Variant (SKU)`), `sku`, `variantName`, `productId`, `productName`,
  `tracking`, and `quantity` (the branch's count).
- **Filters:**
  - `branchId`: the branch whose count to show; defaults to the selected one.
  - `inStock=true`: only variants the branch holds.
  - `tracking=NONE|SERIAL`.
- **Search:** matches the SKU, an exact barcode, the variant name and the product name.
- **Where to use it:** the "variant × quantity" lines of transfers and adjustments. For serial lines, use
  `/lookups/transfer-serials` (transfers) or `/lookups/serials`.

### POS-1 · no cashier shift or till — **answer**
Confirmed: the backend has no shift, till or register session. Cash is counted per branch per day in day closing
(`/day-closings/{date}`: submit the count, then lock). Build the POS without shift open/close.

### RPT-1 · report rows untyped — **answer**
Intended. Rows differ per report, so render them from the columns `GET /reports` declares (`ReportCatalogDto`), as
you planned. A schema per report is not coming.

### PTN-1 · partner fields — **fixed**
- `byStatus` and `byTier` list every `PartnerStatus` / `PartnerTier` as a required integer.
- Both `note` fields are `string | null`.

### CMS-1 · `PageBlockDto.props` — **partly fixed; the rest is yours**
- `type` is an enum of the 16 block types the server accepts.
- Only `section`, `tabs`, `tab`, `row`, `column`, `timeline`, `timeline_item`, `cards` and `card` may have children;
  a child under any other type is a 400.
- **`props` has no per-type schema, on purpose.** The server stores what the page builder writes and returns it
  unchanged. The page builder (your code) owns the props format, so it is the right place for one schema per block
  type.
- The one rule the server enforces is on links: any key ending in `url`, `href`, `src` or `link`, at any depth, must
  hold a path or a web address. Otherwise saving fails with a 400.

### CAR-1 · career `deadline` — **fixed**
`string | null`: a `YYYY-MM-DD` day; `null` means applications stay open. Your assumption was right.

### HR-1 · `PunchInDto.workShiftId` — **fixed**
`string | null`: one of `today.workShifts`. Needed when the employee has several shifts today; ignored after the
first punch of the day. Your assumption was right.

---

## Still open on our side

| Id | What |
|---|---|
| AUTH-4 | A versioning promise for `/api` |
| LBL-2 | Waiting on your answer: is the screen serial generation (exists) or a label-layout designer (new)? |
