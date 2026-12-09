# Reply to "Backend issues — frontend handover"

Deployed to the staging API on 2026-12-09. Regenerate your types from the live spec:

```
https://206.162.244.25.nip.io/api/openapi.json
```

Ids below match your list. **fixed** means the live spec or API now does what you asked; you can drop the
workaround. **answer** means nothing changed on the server, but here is how it behaves.

---

## Before you regenerate: what changes in the generated types

| Change | What to do |
|---|---|
| Nullable refs (`ContactDto.country`, `PaymentMethodDto.director`, `ProductDto.brand`, …) now generate as `Ref \| null` instead of `Record<string, never> & Ref` | Delete the hand-written types and use the generated ones |
| Schema renamed: `LinkedFileDto` | The attachment shape on warranty requests/claims, leave requests and HR communications: `{ id, fileName, mimeType, url }`. `AttachmentDto` is now only income/expense attachments (it has `size`, `createdAt`) |
| Schema renamed: `MoneyCategoryRefDto` | Category on income/expense entries: `{ id, code, name }`. `CategoryRefDto` is now only the catalog category `{ id, name }` |
| Schema renamed: `AssetCategoryRefDto` | Category on assets: `{ id, name }` |
| New schema: `FileKindStatsDto` | `FileStatsDto.byKind` has fixed keys `IMAGE`, `PDF`, `VIDEO`, `DOCUMENT`, `SPREADSHEET`, each `{ count, bytes }` |
| New schema: `SerialEventDetailsDto` | See SER-1 |
| `sortBy` is gone from lists that never sorted by it | Those lists have a fixed order. The server still accepts `sortBy` there and ignores it, so nothing breaks |
| New `x-permissions` on operations | See AUTH-14 |

---

## Contract (OpenAPI) quality

### SPEC-1 · `KindStatsDto` undefined — **fixed**
The broken `$ref` is gone; `byKind` is now `FileKindStatsDto` (see above). The spec has no broken refs left.

### SPEC-2 · bare `type: object` fields — **fixed**
The spec now has **0** bare object fields (it was 312). There were two causes:
- 233 were nullable refs written as `{ type: object, nullable, allOf: [$ref] }`. Generators read the extra
  `type: object` as an empty object. They are now `{ nullable: true, allOf: [$ref] }`, which generates `Ref | null`.
- 79 were optional request fields with no type. They now have `type` and `nullable: true`. Money stays a
  decimal string (`creditLimit: "50000.00"`), location ids are numbers, other ids are UUID strings.

The `src/types/api/*` hand-written request DTOs can go.

### SPEC-3 · lookup kinds and filters — **answer**
`GET /lookups` (no kind) returns every kind at runtime:

```json
{ "items": [ { "kind": "areas", "description": "…", "permission": null, "filters": { "districtId": "…" } } ] }
```

`filters` lists the extra query parameters each kind takes besides `search`, `limit` and `ids`. Any other
parameter is a 400. Kinds are registered by each module at startup, so the static spec cannot list them;
treat `GET /lookups` as the source of truth.

---

## Auth, session and platform

| Id | Status | Answer |
|----|--------|--------|
| AUTH-4 | open | No versioning promise yet. Keep regenerating from the live spec. |
| AUTH-14 | **fixed** | Every operation that needs a permission has `"x-permissions": ["contacts:read"]` (all listed are required). 725 of 924 operations carry it; the rest only need a signed-in user, or are public. |
| AUTH-15 | **answer** | `X-Branch-Id` is read on **every** request, writes included. Send it on writes too. Without it, a user with exactly one branch gets that branch; a user with several gets no branch, and routes that need one answer **400**. A branch the user cannot access is **403**. |
| AUTH-16 | **answer** | No grace period: a refresh token works exactly once. Reusing one is a **401**, but it does **not** sign the session out. Your approach (one refresh in flight, shared across tabs) is right. A tab that loses the race should pick up the new tokens the other tab stored, not log out. |
| AUTH-17 | **answer** | When the organisation requires two-step sign-in and the session signed in with a password only, every route except the MFA-setup ones answers **403** with `code: "MFA_ENROLLMENT_REQUIRED"`. `code` is a top-level field of the error body: `{ success: false, statusCode, message, code, path, timestamp }`. Show the setup screen (`POST /auth/mfa/totp/setup`) or offer passkey sign-in. The same code is sent on the realtime socket. |
| AUTH-18 | **answer** | The emailed link is `${APP_URL}/set-password?token=…`. `APP_URL` is a server setting; tell us your admin app's URL for each environment and we set it. Your page sends the token to reset-password. |
| AUTH-19 | **fixed** (header) | `Content-Disposition` is now in `Access-Control-Expose-Headers`, so downloads get their real file name. Production CORS origins are a server setting (`CORS_ORIGINS`); send us your production admin and storefront origins. |

---

## Payment methods

### PM-1 · `PaymentMethodDto.director` — **fixed**
Generates as `RefDto | null` (`{ id, name }`).

## Contacts

### CT-1 · nested refs — **fixed**
`ContactDto.country` / `district` / `area` (`CountryDto` …), `createdBy`, `ContactDocumentDto.addedBy`,
`TimelineItemDto.branch`, `PhoneLookupDto.contact` now generate as their real types, nullable where the
server can send null.

### CT-2 · `sortBy` for `GET /contacts` — **fixed**
`name | createdAt | rating | updatedAt` (default: newest first). `GET /partners` too:
`name | businessName | code | createdAt`.

### CT-4 · customer lists — planned
Agreed, not a defect.

## Catalog

### CAT-1 · `CategoryDto.parent` wrong schema — **fixed**
Three different classes were all named `CategoryRefDto`; which one the spec showed depended on load order.
`CategoryDto.parent` is now `CategoryRefDto | null` = `{ id, name }`, and the others were renamed (see the table
at the top).

### CAT-2 · spec-group permissions — **fixed**
They exist: `specifications:read`, `specifications:write`, `specifications:delete`. They are in
`x-permissions` now. Please switch from `products:write`; a user with only `products:write` is refused.

### CAT-3 · `sortBy` values — **answer**
Those lists (`/attributes`, `/spec-groups`, `/care-plans`, `/gift-rules`, `/serials`, `/serials/events`, and most
others) have a fixed server order and never read `sortBy`. The spec no longer advertises it there. Where a list
does sort, the spec now publishes the allowed values as an enum.

### CAT-4 · spec-group lookups vs CRUD — **answer**
Use `/spec-groups` for the management page and the product spec tab. `/lookups/spec-groups` and
`/lookups/spec-items` are small searchable lists (max 50) for select boxes.

### GIFT-1 · `GiftItemDto.variant` — **fixed**
Generates as `GiftVariantRefDto | null`.

## Products

### PRD-1 · `ProductDto.brand` — **fixed**
`brand` is always present and may be `null`; it now generates as `RefDto | null`.

### PRD-2 · add/remove variants after create — open
Not built yet; keep the lock on the edit form.

## Media library

### MEDIA-1 · `byKind` — **fixed**
Fixed keys, see the table at the top. Every kind is always present (zeros when empty).

### MEDIA-2 · direct (signed) upload — open
Not ready on staging: storage is not reachable from browsers yet, so the `PUT` cannot work. Keep the 20 MB
limit for now.

## Barcodes and serials

### SER-1 · `SerialEventRowDto.details` — **fixed**
Now `SerialEventDetailsDto`. Every key is optional; only the ones for the event's type are present:

| Key | When | Type |
|---|---|---|
| `number` | event came from a document (transfer, adjustment, purchase, sale, return…) | string, e.g. `"ST-000012"` |
| `handedOverBy`, `receivedBy` | stock transfers | `{ id, name } \| null` |
| `mrp` | `GENERATED`: the MRP on the labels. `MRP_CHANGED`: the change | `"125000.00"` or `{ from: string \| null, to: string \| null }` |
| `previousStatus` | trade-ins | `SerialStatus` |
| `faulty` | unit moved as faulty stock | `true` |

### LBL-1 · over 100 labels — planned
Use `POST /documents` when you build the documents module.

### LBL-2 · label designer — open
No API yet.

## SEO

### SEO-1 · static pages — open
### SEO-2 · price ranges — open
Neither exists yet; keep the notices.
