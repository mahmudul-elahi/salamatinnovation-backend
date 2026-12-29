# Backend reply 6 (2026-12-29): your open asks of 29 December

This answers every id in your `BACKEND_ISSUES.md` and `API_CONNECTION_REPORT.md` of 29 December.

**Not on the staging API yet.** We'll tell you when it is deployed. Then fetch the spec again
(`npm run api:types -- --fetch`).

Everything here is an addition: no route or field was removed or renamed, so your current build keeps working.

## Two corrections to our last reply

- **DATA-HR-8:** we said the area data has no thana or postcode. That was wrong. `GET /lookups/areas` already returns
  both today, but the spec didn't show it.
- **Unrecorded purchases:** page 2 and later returned page 1 again, so your loop of 10 pages got the same 100 records ten
  times. This is fixed. After the deploy, one call with `limit=1000` is enough.

## Do these now

1. **Six lists:** send `limit=1000` (DATA-LIST-2).
2. **Chat:** connect the socket. The full contract is below (CHT-1).
3. **Product videos:** send `fileId` instead of the full address (MEDIA-2).
4. **Bank statements:** replace the CSV reading in the browser with `POST /bank-records/statement` (DATA-LED-3).
5. **Event code button:** "Print QR Scanner Code" can work now (DATA-COM-1).

## Status

| Id | Status |
|---|---|
| DATA-DIR-6, LIST-2, HR-3, HR-8, CLS-6, LED-2, LED-3 | **fixed** |
| DATA-PRD-4, PRD-6, LBL-2, CMS-4, MKT-1, COM-1, SET-1 | **fixed** |
| MEDIA-2, DATA-MEDIA-1, CHT-1, AUTH-4 | **fixed / answered** |
| DATA-BAR-1 | **fixed**, except editing a unit's location (no, on purpose) |
| DATA-INT-1 | **fixed** (sandbox, webhook events), **open** (WooCommerce, Daraz, QuickBooks) |
| HERO-1 | **ready**, waits for the store website's address |
| DATA-SEO-1 | **waits for an admin** to fill in the two domains |
| DATA-DIR-1 (the role), HR-2, HR-5, HR-6, CLS-2, LED-4, ORD-4, PAGE-1, PRD-7 | **on hold**, not touched, as you asked |

## Directors and lists

- **DATA-DIR-6:** `POST /directors` answers 403 to everyone but the super admin. Editing stays under `directors:write`.
- **DATA-DIR-1:** `POST /directors` without `roleId` still answers 400 until the "Director" role exists. Until then, sending
  a `roleId` works.
- **DATA-LIST-2:** all six lists take `limit` up to 1000. The spec already said so, but the server refused it.

## HR

### DATA-HR-3 · shift swaps

| Route | Who | What |
|---|---|---|
| `POST /shift-swaps` | any employee; for others `attendance:write` | `{ date, otherEmployeeId, reason, employeeId? }` |
| `GET /shift-swaps/me` | any employee | Swaps you are part of |
| `GET /shift-swaps` | `attendance:read` | Filters: `status`, `employeeId`, `from`, `to`, `search` |
| `POST /shift-swaps/{id}/approve`, `/reject` | `attendance:read` and `attendance:review` | `{ comment? }` |
| `DELETE /shift-swaps/{id}` | who asked, or HR with `attendance:read` and `attendance:write` | Withdraws a waiting swap (204) |

- The server fills in both shifts (`employeeShift`, `otherShift`, with their hours that day). Send `employeeShiftId` or
  `otherShiftId` only if you get a 400 saying the person has several shifts.
- The two people must share a branch and have different shifts. Each can be in one waiting or approved swap per day (409).
- Nobody can decide on a swap they are in (403).
- After approval, punches, late marks, the calendar, reports and payroll use the swapped shift for that day. Attendance
  already recorded is worked out again.
- `reject` also takes an approval back.

### DATA-HR-8 · addresses
- `GET /lookups/areas` items are typed: `{ id, label, districtId, thana, postcode }`. The name is `postcode`, not
  `postalCode`.
- 17 duplicate areas are merged, "Bagerhat Sadar" included. Addresses, orders and partners move to the area that stays.
- Four names still appear twice in one district, because their thana or postcode differs: Barajalia, East Nakhalpara,
  West Nakhalpara and Ward No-24. We need the business to say whether they are the same place.

## Accounting

### DATA-LED-2 · journal entry form
`POST /journal` now also takes:
- `lines[].description` (up to 500 characters) and `reference` (up to 40).
- `paymentMethodId`: the server adds the money line itself, so one line is enough. Without it, debits and credits must be
  equal, as before.

For VAT, use the account with `systemKey: "VAT_PAYABLE"` from `GET /accounts`. For "tax inclusive", split the amount in the
form (15% inside the total) and send the VAT part as its own line.

### DATA-CLS-6 · Daily Closing reports
`GET /day-closings/{date}/rows/{report}` takes `branchId`, `search`, `sortBy`, `page` and `limit`. It needs `closing:read`
plus the permission below.

| `report` | Also needs | One row is | `total` is |
|---|---|---|---|
| `profit-loss` | `profit:read` | an invoice | its profit |
| `balance-sheet` | `accounting:read` | an account | its balance at the end of the day |
| `stock` | `inventory:read` | a stock movement | its cost (null without `inventory:costs`) |
| `closing-balance` | nothing more | a payment method | its closing balance |

- Every row has the same fields: `number`, `party`, `createdBy`, `paymentMethod`, `total`, `paidAmount`, `dueAmount`,
  `status`. `null` means the column has no meaning there: show "—". `paidAmount` and `dueAmount` are always null.
- Extra fields per report: `sale`, `cost`, `quantity`, `opening`, `moneyIn`, `moneyOut`.
- `totals` covers all rows of the day, not only the page.

### DATA-LED-3 · bank statement import
`POST /bank-records/statement` (`bank_records:read`), multipart with `file` (CSV or XLSX, up to 5 MB) and `bankMethodId`:

`{ period: { from, to }, matched, mismatched, missing, lines: [{ date, description, bankAmount, systemAmount, status, journalEntry, bankRecordId, isReconciled }] }`

- `MATCHED`: the same amount within 3 days. `MISMATCH`: the same entry, but another amount. `MISSING`: not in our books.
- Amounts below 0 are money out. It compares with all money moves of that bank account, not only bank records.
- It changes nothing. To mark lines, send their `bankRecordId` to `POST /bank-records/reconcile`. Lines without one can't
  be marked.
- 422 `MISSING_COLUMNS`: no heading row with a date and an amount. 422 `NO_LINES`: nothing below it.
- We tested with files we made ourselves. **Please still send one real sample per bank**, with private details removed.

## Catalogue

- **DATA-PRD-4:** `isInStock` on variants. Off means the website shows "out of stock"; the POS still follows the real stock.
  `imageUrl` on `AttributeValueDto`, with `PUT` (field `file`) and `DELETE /attributes/{id}/values/{valueId}/image`.
- **DATA-PRD-6:** `/warranty-texts` CRUD (`text`, `isActive`, `productCount`) and `warrantyTextId` on products. The product
  returns the text as `sharedWarrantyText`, and the website shows it instead of `warrantyText`. A text in use can't be
  deleted (409).
- **LBL-2:** `/barcode-label-designs` CRUD: `name`, `widthMm`, `heightMm`, `isDefault` and
  `fields: [{ key, x, y, width, height, fontSize?, bold?, align?, text? }]`. Positions are in mm, and every field must
  fit inside the label. `key` is `BARCODE`, `CODE`, `PRODUCT`, `VARIANT`, `SKU`, `SERIAL`, `PRICE`, `LOGO`, `COMPANY`,
  `BRANCH` or `TEXT`.
- **DATA-BAR-1:** units have `supplier`, `customer`, `salePrice` and `productImageUrl`. Events have
  `party: { kind, id, name }` and `price`.
  - These are `null` for people who may not see them: supplier names need `contacts:read` or `purchases:read`, customers and
    sale prices `contacts:read` or `sales:read`, and purchase prices `inventory:costs`.
  - **Editing a unit's location: no, on purpose.** A direct edit would leave the stock count and the books wrong in both
    branches. Please open a stock transfer from that button.
- **DATA-SEO-1:** nothing to build. An admin fills in the domain of each store in the SEO settings.

## Website and marketing

- **DATA-CMS-4:**
  - `views` on FAQs. The website counts one with `POST /storefront/faqs/{id}/view`.
  - `metaTitle` and `metaDescription` on news.
  - `createdBy` on vlogs (null on old ones).
  - `imageUrl` on care plans, with `PUT` / `DELETE /care-plans/{id}/image`.
  - `isActive` on team members and pages. Off hides them on the website.
  - `postCount` on blog categories and tags.
  - `GET /policies/keys` returns `{ key, title, isStandard, hasText }`: the 10 standard keys, then any others in use.
- **DATA-MKT-1:** `allPreOwned: true` on coupons covers every used device, also ones added later. In `targets` it shows as
  type `ALL_PRE_OWNED`.
- **HERO-1:** the preview-link answer has a new field `url`. It is `null` until the server knows the website's preview
  address. While it is `null`, please hide "Copy link". The preview page reads `id`, `source`, `expires` and `token` from its
  address and calls the API path.

## Chat, communications and settings

### CHT-1 · chat socket
- **Connect:** `io(API_ORIGIN, { path: '/api/realtime', transports: ['websocket'], auth: { token: accessToken } })`
- **Refused connection:** `connect_error` with `err.data.code` (`UNAUTHORIZED` or `MFA_ENROLLMENT_REQUIRED`). After a token
  refresh, reconnect with the new token.
- **You send nothing.** Users with `chat:read` receive:

| Event | Payload |
|---|---|
| `chat.message.new` | `{ conversation: ChatConversationDto, message: ChatMessageDto }` |
| `chat.message.status` | `{ conversationId, message: ChatMessageDto }` (sent, delivered, read or failed) |
| `chat.conversation.updated` | `{ conversation: ChatConversationDto }` (assigned, closed, labelled) |

- The same socket sends `notification.new`, `notifications.read` and `document.updated`
  (`{ id, kind, status, progress }`), so you can stop asking for those too.
- Keep a slow poll (every 2 to 5 minutes) only while the socket is disconnected.

**WhatsApp templates can already be sent from chat.** List them with `GET /chat/whatsapp-templates`. Send one with
`POST /chat/conversations/{id}/messages` and
`{ type: "TEMPLATE", templateName, templateLanguage, templateParams: ["…"] }`. Only `APPROVED` ones work (422 otherwise).
The list is empty until an admin syncs it (`POST /chat/whatsapp-templates/sync`), which needs the WhatsApp account.

### DATA-COM-1 · events and announcements
- **Meals:** `mealOptions: string[]` on the event. The employee sends `{ mealChoice }` to `PUT /events/{id}/rsvp`; sending it
  again changes the choice.
- **Waiting list:** a full event answers 409 `EVENT_FULL`. Send `{ joinWaitingList: true }` to wait. `waitingPosition` 1 is
  next. When a place comes free, or `capacity` goes up, the first in line gets it and a notification.
- **Lists:** `EventDto` has `attendees` (with `mealChoice` and `checkedInAt`), `waitingList` and `waitingCount`.
- **QR check-in:** `GET /events/{id}/check-in-code` (`events:write`) returns `code`. Put that text in the QR code. The
  employee's screen scans it and sends it to `POST /events/check-in { code }`.
  - It works from 2 hours before the start until the end (409 `CHECK_IN_CLOSED` before that, 404 after).
  - Someone without a place gets one if there is room (409 `EVENT_FULL` if not). Scanning twice is fine.
- **Announcements:** `audienceCount` and `remindedAt`. `POST /announcements/{id}/remind` notifies those who haven't confirmed
  and returns `{ reminded }`. It works once an hour (409 `REMINDED_RECENTLY`), and only for live announcements that ask for
  confirmation.

### DATA-SET-1 · branch logo
`logoUrl` on `BranchDto`, with `PUT` (field `file`) and `DELETE /branches/{id}/logo`.

### DATA-INT-1 · integrations
- **Sandbox:** `environment` on API clients is `PRODUCTION` (default) or `SANDBOX`. It is chosen at creation and can't be
  changed. A sandbox key **reads the real, live data** its permissions allow, but every change is refused
  (403 `SANDBOX_READ_ONLY`). There is no separate test data, so please say this next to the switch.
- **Webhook events:** `inventory.low_stock` is sent when stock falls to the low-stock count or below. It isn't sent again
  while stock stays low. `closing.reconciled` is sent when a day is locked.
- **WooCommerce, Daraz, QuickBooks:** still open. Each needs an account and a decision on what to sync.

## Files and platform

### MEDIA-2 · product videos
Send `fileId` or `url` to `POST /products/{id}/videos`, not both. With `fileId`, `url` in the answer is the file's current
link. Videos you already saved with our full address are changed to `fileId` by the update.

### DATA-MEDIA-1 · folder PIN
- `PUT /file-folders/{id}/pin { pin }` (4 to 8 digits) and `DELETE` need `files:locked`. The folder still has to be locked with
  `isLocked: true`. `FolderDto` has `hasPin`.
- `POST /file-folders/{id}/unlock { pin }` opens the folder for this sign-in session, for 1 hour.
- Wrong PIN: 403 `WRONG_PIN` with `attemptsLeft`. After 5 wrong tries in 15 minutes: 429 `PIN_ATTEMPTS` with
  `retryAfterSeconds`. No PIN set: 409.
- A new PIN closes the folder for everyone who opened it with the old one.

### AUTH-4 · versioning
What you can count on for `/api`:
- **At any time, without notice:** new routes, new optional request fields, new response fields and new enum values. Please
  ignore fields you don't know, and show a fallback for unknown enum values.
- **Announced first in a reply like this one:** removing or renaming a route or field, changing its type, or making a
  request field required. The old form keeps working until you confirm you have moved.
- If we can't keep the old form, the new one goes under `/api/v2`.
- Security fixes are the one exception: they may go live at once, and we'll tell you the same day.

## Test data (your section 5)

- **ADV-000001:** an advance can't be deleted, but it can be voided like a payment, also when the contact is deleted:
  `POST /payments/{id}/void`.
- **Everything else on the list stays.** Reversed journal entries cancel out, and the server keeps deleted and decided
  records on purpose. None of it changes a balance.

## What we still need

| What | From | For |
|---|---|---|
| One real statement file per bank | you / accounts | DATA-LED-3 |
| The store website's preview address | the website team | HERO-1 |
| The domain of each store | an admin | DATA-SEO-1 |
| Whether the four double area names are the same place | the business | DATA-HR-8 |
| The answers on hold | the owner | see "Status" |
