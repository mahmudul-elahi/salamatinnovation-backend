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

### MEDIA-2 · direct (signed) upload — **open**
- Not possible on staging: its file storage is reachable only from the server itself, so a browser `PUT` cannot
  reach it.
- Keep the 20 MB limit for now. We will tell you when storage is public, with its CORS settings.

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

### SEO-1 · static pages — planned
Agreed: CMS pages carry `metaTitle` and `metaDescription`.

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
| MEDIA-2 | Public file storage with CORS, for direct uploads |
| LBL-2 | Waiting on your answer: is the screen serial generation (exists) or a label-layout designer (new)? |
