# Backend reply (2026-12-29): your report and open asks of 2026-12-25

This answers every id in `API_CONNECTION_REPORT_2026-12-25.md` and `BACKEND_ISSUES.md`.

**This is live on the staging API since 2026-12-29.** Fetch the spec again first (`npm run api:types -- --fetch`).

## Do these now

1. **Lists:** send `limit=1000` and drop the "10 pages of 100" loop (DATA-LIST-1).
2. **Deposits:** show `row.number` instead of `INV-{row.id}` (DATA-DEP-1). This one is on your side.
3. **Badge Values:** send `amount: null` to clear a value. `"0"` now means a real value of 0 (DATA-PAY-1).
4. **Day closing:** handle `branch: null` on `DayDto` (DATA-CLS-7). This is the one type change that can break existing
   code.
5. **Employee address:** `area` used to hold the thana, so old addresses have it there. Show `thana ?? area` until
   they are edited (DATA-HR-4).
6. **Chat:** connect the socket. The contract is in our second reply, under CHT-1.
7. **Test data:** delete the "ZZ" records yourselves; the API now allows it (see the end).

## Fix first

### DATA-FILE-1 · uploaded images answer 404 — **answer (please send us a page)**
We checked the live server. Every file on record is in the storage, and the public images we opened answer 200.
About your three examples:
- `67ff0e51-…` works. It is the logo of "ZZ Test Cat": a 40 x 40 test picture of 78 bytes, so it can look broken.
- `58c2a668-…` and `ff78d29c-…` have no file record any more, and nothing in the database links to them. A new upload
  gets a new address, and the old address then answers 404. This is on purpose.
- **On your side:** after an upload, use the address in the response, and don't keep an old one in state or cache.
- If you still see a broken picture, send us the page and the record. We'd like to look at it.
- **Fixed on the way:** director photos were deleted by a cleanup job about a day after upload. Upload any missing one
  again.

### DATA-HR-7 · employee requests by id — **fixed**
- Opening, editing, approving, rejecting and deleting attendance and leave requests by id works for HR and the super
  admin.
- `attendance:delete` can delete anyone's waiting attendance request.

### DATA-LIST-1, HR-1, PRD-1, ORD-2 · `limit` — **fixed**
- Every staff list takes `limit` up to 1000, including all the routes you listed.
- `/price-ranges` and `/hero-campaigns` accept `limit` too.
- Public storefront lists stay at 100.

## HR and payroll

| Id | Status | What |
|---|---|---|
| DATA-HR-4 | **fixed** | `remarks` on `AddJobChangeDto` and on history rows. `thana` on `AddressDto`. |
| DATA-HR-9 | **answer** | Optional. A fence never blocks a punch: it only marks the punch as inside or outside (`inFence`). No screen is needed until the business wants that mark. |
| DATA-PAY-1 | **fixed** | `PUT /pay-components/values` accepts `amount: null`. A component you leave out loses its value too, so always send the full list. |
| DATA-HR-2, HR-5, HR-6 | **question** | These change attendance and pay. See "Questions" below. |
| DATA-HR-3 | **open** | Shift swaps are not built yet. Your route shape is fine. |
| DATA-HR-8 | **open** | The area data has no thana or postcode today. We need a source list before merging duplicates. |

## Accounting and directors

### DATA-DIR-1 · director password — **fixed**
- `password` (8 to 72 characters) is optional on both `CreateDirectorDto` and `UpdateDirectorDto`.
- **Create:** with a password, no invitation email is sent. Without one, the director gets the set-password link as before.
  Your form can keep it required.
- **Edit:** a new password signs the director out everywhere. Nobody can change their own password here (403); use
  `POST /auth/change-password`.

### DATA-EXP-1 · expense categories — **fixed**
- `branchId` on `UpdateCategoryEntryDto` moves an expense or income to another branch, and the books move with it. The
  payment method must be usable in the new branch (400 otherwise).
- A category whose only entries were deleted can be deleted, and its name can be used again. The same goes for a telesale
  result whose only calls were deleted.

### DATA-CLS-7 · day closing with "All branches" — **fixed**
- `GET /day-closings/{date}` without a branch returns all your branches added up, and the Z report PDF works too.
- In that case `branch` is `null`, and `branches` lists each one: `{ branch, status, lockedThrough }`.
- It is read only. Submitting, locking and reopening still need one branch, so hide those buttons under "All branches".

### DATA-DEP-1 · deposit number — **answer (your side)**
The API already returns the readable number as `number`. `DepositRow.tsx` line 22 prints `INV-{row.id}`.

### DATA-CLS-2, CLS-6, LED-2, LED-4 — **open (accepted)**
Thanks for the decisions. These are the next pieces of work, and none is in this release. Two need an answer first; see
"Questions".

### DATA-LED-3 · bank statement import — **open**
Your shape is fine. We still need one real sample file per bank (CSV or XLSX, private details removed).

## Orders and purchases

| Id | Status | What |
|---|---|---|
| DATA-ORD-1 | **fixed** | `ORDER_MEDIA` and `CHANNEL` in `OrderConfirmationOptionType`. `sourceMedia` stays text. Both lists start empty on staging: add the options in the panel. |
| DATA-ORD-3 | **fixed** | See below. |
| DATA-ORD-4 | **fixed** (price), **question** (payment status) | `unitPrice` and `unitDiscount` on `PATCH /orders/{id}/items/{itemId}`. |
| DATA-PUR-1 | **fixed** | `PurchaseReturnLookupItemDto` and `PurchaseVariantLookupItemDto` are in `LookupItemsByKind`. `filters[supplierId]` is supported. |
| DATA-CON-1 | **fixed** | `isEmailVerified` on `ContactDetailDto`. `null` means there is no online account: keep the "—". |
| DATA-COU-1 | **fixed** | Without Pathao keys, `/couriers/pathao/stores` returns `{ items: [], isConfigured: false }` instead of 503. Cities, zones and areas still answer 503. Real stores appear once the keys are saved in Settings. |
| DATA-STK-1 | **fixed** | See below. |

**DATA-ORD-3:** send `{}` to `POST /orders/{id}/approve`.
- The API takes the oldest units, gifts included, from the branch the order is set aside in, or from the selected branch
  if there is none. With neither, it answers 400.
- It answers 409 when the branch has too few units.
- Approving turns the order into a sale at once, so the units can't be changed afterwards with `/reservation`. To let staff
  choose, send `items[].units` as before.

**DATA-ORD-4:** changing a price needs the new permission `orders:price`. Existing roles don't have it, so an admin must
tick it. `unitDiscount` is per unit and can't be more than `unitPrice`.

**DATA-STK-1:**
- `/lookups/stock-variants` works without a branch and adds up all your branches.
- Items are typed (`StockVariantLookupItemDto`): `variantId`, `sku`, `variantName`, `productName`, `tracking`, `quantity`
  and `mrp`.
- For the status of each unit on damage and adjustment lines, use `/lookups/serials` with the `status` filter. It returns
  only units in that status (default `IN_STOCK`).

## Catalogue

| Id | Status | What |
|---|---|---|
| DATA-PRD-3 | **fixed** | `tags`, `specCount` and `carePlans: { id, name }[]` on `ProductDto`. |
| DATA-PRD-5 | **fixed** | Price ranges may overlap. |
| DATA-BAR-1 | **fixed** (list), **open** (rest) | `/serials` takes `isPrinted`, `from`, `to` (when the unit was recorded) and `sortBy` (`updatedAt`, `createdAt`, `serial`, `lastPrintedAt`). Supplier, customer, price and image on units are not built. A unit's location changes only through a transfer or adjustment, so that stock and books agree. |
| DATA-SEO-1 | **fixed** | The sitemap preview lists up to 1000 addresses. `SeoMetaRowDto` has `category` and `brand` (null for anything but products). The canonical domains are a setting an admin fills in per store. |
| DATA-PRD-4, PRD-6, LBL-2 | **open** | Not built yet. |
| DATA-PAGE-1, PRD-7 | **question** | See "Questions". |

## Website content and marketing

- **DATA-MKT-1 · gift rule dates — fixed.** `startDate` and `endDate` on gift rules, both days included, `null` for no
  limit. `isRunning` tells you whether the gifts are given today. The shop and orders follow the dates.
- **DATA-MKT-1 · coupon target for all pre-owned units — open.**
- **DATA-MKT-1 · "verified" on reviews entered by staff — we advise against it.** "Verified" tells customers that a real
  buyer wrote the review. Please show these as "Added by staff".
- **WRN-1 — answer.** The warranty creates already accept an `Idempotency-Key`.
- **DATA-CMS-4 — open.** None of these fields are built yet.

## Chat, communications and settings

- **CHT-1, CHT-2 — answered in our second reply.** The socket contract is there, and sending a message already takes an
  `Idempotency-Key`.
- **DATA-SET-1:**
  - **Delete a branch — no, on purpose.** Sales, stock and books point to it. Deactivate it instead.
  - **SMS key — answer.** The one in the `sms` settings group counts. The `smsApiKey` in the notifications group is not
    used by anything, so hide that field.
  - **`Idempotency-Key` on webhook creates — no, on purpose.** The answer holds a secret shown once (see WHK-1 in our
    second reply). For settings creates, tell us which route you mean.
  - **Branch logo — open.**
- **DATA-COM-1, INT-1 — open.** The two webhook events are not built either. For low stock, `stock.changed` exists today.

## Files and platform

- **DATA-AUTH-5 · session refresh — fixed.** You were right, it was a rate limit: 20 a minute per IP address. Your
  server makes the calls, so all staff shared it. It is now 60 a minute per signed-in session. A 429 carries `Retry-After`.
- **DATA-MEDIA-2 · preview as a role — exists.** `GET /file-folders?asRoleId=` returns `canOpen` as that role would see it.
- **DATA-MEDIA-1 · folder PIN — open (accepted).** We'll build it as you describe.
- **MEDIA-2, AUTH-4 — open.** No change.

## Questions

| Id | What we need to know |
|---|---|
| DATA-HR-2 | Does grace only hide the "late" mark, or also change paid hours? Is a day between `halfDayHours` and `fullDayHours` paid as half? |
| DATA-HR-5 | Is `payMultiplier` applied to people who work on the holiday, on top of their salary? Who may take an OPTIONAL or FLOATING day, and how many a year? |
| DATA-HR-6 | Is an exceeded break taken off in full, or only the extra minutes? Is `maxPerShift` a number of breaks or of minutes? |
| DATA-CLS-2 | When the payment belongs to a locked day, should the correction be refused, or posted on today's date? |
| DATA-LED-4 | From what amount is an entry "high value"? Who may approve, and does an entry count in the books before approval? Which currencies? |
| DATA-ORD-4 | If staff set "Paid" by hand while money is still due, is it only a label? We'd keep the real due amount in the books and reports. |
| DATA-PAGE-1, PRD-7 | What does Status do that the Ecommerce switch doesn't? For example, does "inactive" also hide the item from the admin's own lists and the till? |

## Clearing the test data

You can now delete these from the panel: "ZZ Result", "ZZ Test Cat", "ZZ test request" and "ZZ test leave".

These stay:
- **EXP-000003 and EXP-000004:** their journal entries were reversed and cancel out. The books never lose an entry.
- **Asset ZZT-0002 and "ZZ Test Category":** a used asset can't be deleted.

## One thing we noticed in your repo

On the whole `alamin` branch, TypeScript and the production build pass, but `npm run lint` reports 31 errors. Most are
"setState inside an effect". One is a stray file, `scratch_nav.js`, that doesn't parse.
