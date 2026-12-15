# Reply to "Backend issues — frontend handover" (Batches 6–10d and the DATA- asks)

The backend's answer to every entry still open on your page of 2026-12-11, as of 2026-12-15. The ids and sections
match your page; the earlier reply (`backend-issues-reply.md`) still covers the entries closed before. Each entry has
one status:
- **fixed:** the API now does what you asked. Drop the workaround.
- **answer:** nothing changed on the server; here is how it behaves, or where to get it.
- **recommendation:** we propose a way to give the screen what it shows. Nothing is built until you and the product
  owner agree.
- **open:** still to be built on our side.

## First: refresh your saved spec

Run `npm run api:types -- --fetch` once this is deployed. Most changes only add fields. These rename or reshape a type:

| Change | What to do |
|---|---|
| `ProductDto.sellingPrice` is `PriceSpanDto` (`{ min, max }`) | SPEC-4. `PriceRangeDto` is now only the price band. Drop `priceSpanOf`'s runtime check |
| Claim and verification statuses have their own enum names | WRN-2. `WarrantyClaimStatus`, `ProductVerificationStatus`, and `DecisionStatus` for the decide body and the list filter. The values are unchanged |
| Settings sections are named schemas | SET-3. `CompanySettingsDto` / `UpdateCompanySettingsDto`, and the same for every section |
| Return lists have row types | CLS-5. `SaleReturnListDto.items` is `SaleReturnRowDto[]`, `PurchaseReturnListDto.items` is `PurchaseReturnRowDto[]`. Each adds `paymentMethod` |
| Count maps list their keys | REV-1, CRR-1. `ReviewSummaryDto.stars` / `statuses`, `PartnerMetricsDto.*` and `OrderListDto.counts` have one required integer per key. `OrderListDto.counts` now holds every status, 0 included |
| Lookup, document, report and statement names are enums | FIN-1, ORD-1, RPT-2, FIN-3: `LookupKindName`, `DocumentKindName`, `ReportKey`, `StatementKey` |
| `cashNotes` is `CashNotesDto` | FIN-3 |
| `GET /telesales` `resultIds` / `salesmanIds` are arrays | SHP-1 |

**Check your lookup kinds now.** Batch 8 uses `roles` and `ledger-accounts`. **Neither kind exists**, so both
answer 404. Contacts with a ledger are `ledger-contacts`. Roles have no lookup kind: use `GET /roles` (`roles:read`).
The full list is `LookupKindName` in the spec.

---

## Contract (OpenAPI) quality

### SPEC-4 · two schemas named `PriceRangeDto` — **fixed**
The product's selling-price span is `PriceSpanDto` (`{ min, max }`, decimal strings). `PriceRangeDto` is only the
price band of `/price-ranges`.

---

## Auth, session and platform

### AUTH-4 · versioning promise for `/api` — **open**
There is no versioning promise yet. Keep regenerating from the live spec each batch.

---

## Contacts and People (CT-5, SAL-3, DATA-PPL-1..4)

### CT-5 · `gender` cannot be cleared — **fixed**
The server already cleared it on `null`; the spec now says so (`nullable: true` on create and update). Send `null`
when the form clears it.

### SAL-3 · a customer's price type — **fixed**
`ContactDto.priceType` is `RETAIL | DEALER | B2B` (`CustomerType`). This is exactly what a sale uses when a line
has no `unitPrice`: DEALER or B2B when an **active partner** of that type has this contact's phone as its primary
phone, else RETAIL. It is set by the partner record, not on the contact.

### DATA-PPL-1 · price document on a person row — **fixed**
- `ContactDto.priceDocument` is `{ id, name, url } | null`. It is the contact's **newest `PRICE_LIST` document**,
  and `url` is a download link valid for 1 hour.
- `PUT /contacts/{id}/price-document` (multipart `file`, at most 20 MB) adds the file as a `PRICE_LIST` document
  named after the file. It deletes the one it replaces and returns the contact.
- `DELETE /contacts/{id}/price-document` deletes it. If there is an older price list, that one becomes the price
  document.
- Price documents are also listed with the contact's other documents (`GET /contacts/{id}/documents`).

### DATA-PPL-2 · photo and logo in the same save — **recommendation**
Call `PUT /contacts/{id}/photo` and `PUT /contacts/{id}/logo` right after the `POST` / `PATCH` returns the id. The
form stays as designed: one Save button, and the screen sends up to three requests behind it.
- **Why not one multipart request:** every other field would arrive as text and need form-data parsing (booleans,
  numbers, nulls). One bad image would also fail the whole contact save.
- **If an image upload fails after the save:** show the contact as saved, with the image error beside the image.

### DATA-PPL-3 · people list over 100 rows — **fixed**
`GET /contacts` takes `limit` up to 1000.

### DATA-PPL-4 · district and area by name — **fixed**
- `POST /contacts` and `PATCH /contacts/{id}` take `districtName` and `areaName`, used where `districtId` /
  `areaId` are left out.
- Matching ignores case, extra spaces and a trailing "District" / "Zila".
- An area name is looked for inside the district (given by id or name, or the one stored on an update).
- **400** when a name matches nothing, or when an area name exists in several districts and no district is
  given. Stop sending an empty id on a miss; the 400 says which name failed.

---

## Purchases

### PUR-1 · `/lookups/purchase-return-items` — **answer**
- **Filter:** `supplierId`.
- **Each item has:** `serial`, `variantId`, `sku`, `productName`, `variantName`, `unitPrice` (the price paid),
  `available` (units left to return), `purchaseId`, `purchaseNumber` and `supplier` (`{ id, name }`).
- **Lines it lists:** only lines the selected branch can send back (in stock there, from a normal purchase).
- **Your form:** narrow the picker with `supplierId` once the first line is chosen, and show `available` and
  `unitPrice`. Fields beyond `{ id, label }` are not in the static spec, because each kind returns its own
  fields.

### PUR-2 · filters on `GET /unrecorded-purchases` — **fixed**
`supplierId` and `paymentStatus` are gone from that list, because they cannot apply. It takes `search` (number,
where it was bought, note, serial), the dates, `branchId` and `brandId`. Sending a removed filter is now a **400**.

---

## Sales, POS, returns and payments

### SAL-1 · hold / suspend a sale — **answer**
The browser-only hold is enough for now. A server-side draft that reserves serials is a real feature: it needs a
rule for when the reservation lapses, and the till would have to show stock held by someone else. Ask through the
product owner if shops need a hold that moves between devices.

### SAL-2 · `/lookups/sale-return-items` — **answer**
- **Filter:** `customerId`.
- **Each item has:** `serial`, `unitPrice` (paid per unit), `careCharge`, `available`, `saleId`, `saleNumber`,
  `customer`, and the variant fields (`variantId`, `sku`, `productName`, `variantName`, `tracking`).
- **Search:** a serial or a sale number.

### PAY-1 · `x-permissions` on `POST /payments` — **fixed**
The permission depends on the body, so it is checked in the service. `POST /payments` and `POST /advances` now
publish `x-permissions-any: ["payments:receive", "payments:send"]`: the caller needs one, and the direction decides
which (IN or RECEIVABLE needs `payments:receive`, OUT or PAYABLE needs `payments:send`). Your gating is right.

---

## Finance, day closing, reports and documents

### FIN-1 / ORD-1 · lookup kinds — **fixed**
`GET /lookups/{kind}` now takes `LookupKindName`, an enum of every registered kind. The live server fills it on
start-up, and `npm run openapi:export` fills it too. See the warning about `roles` and `ledger-accounts` above.
`GET /lookups` still gives each kind's filters and permission.

### FIN-2 · which journal entries can be reversed — **fixed**
`JournalEntryDto.canReverse`: true for a manual entry (`type: MANUAL`) that is not reversed and is not a reversal
itself. Show Reverse only then. A closed day can still refuse it (409). Other entries are undone where they were
made (for example, a payment is voided).

### FIN-3 · `cashNotes` and document `params` — **fixed**
- `cashNotes` is `CashNotesDto` (optional integer keys `1000`, `500`, `200`, `100`, `50`, `20`, `10`, `5`, `2`,
  `1`), in the day and in the submit body.
- Each document kind's params are a named schema (for example `SalesInvoiceDocumentParams`), gathered in
  `DocumentParamsByKind`. `CreateDocumentDto.kind` is `DocumentKindName`.

### FIN-4 · director role vs `title` — **answer**
Yes. `title` ("Managing Director") is the job title shown on the profile. The director's access role is the
account's `roleId`, which is a different thing.

### RPT-1 · report rows untyped — **answer**
This is intended, as answered before: render rows from the columns `GET /reports` declares.

### RPT-2 · report and statement keys — **fixed**
`GET /reports/{key}` takes `ReportKey` and `GET /statements/{key}` takes `StatementKey`. These are the real
lists, so drop the candidate-key fallback.

### DOC-1 · `/documents` permissions — **answer** (spec clarified)
- Listing, reading, downloading and deleting documents needs no permission: you only ever see **your own** jobs.
- Requesting one needs the kind's permission. `GET /documents/kinds` lists only the kinds you may request, and
  each now carries its `permission`.

### DATA-CLS-1 · expected amount per tender — **fixed**
- `GET /day-closings/{date}` returns `tenders: { cash, bkash, pos }`. Each holds `methodCount`, `expected`,
  `counted` (null until one of its methods is counted) and `difference` (counted less expected, over the counted
  methods).
  - `cash` sums the `CASH` methods.
  - `bkash` sums the `MOBILE_WALLET` methods.
  - `pos` sums the `CARD` methods.
- `PUT /day-closings/{date}` takes `tenders: { cash?, bkash?, pos? }` instead of, or besides, `counts`. Each amount
  goes to the branch's **only** method of that type.
- **400** when the branch has none or several of that type. Then send `counts` per method; we can't split one
  amount between two tills honestly.
- `counts` is now optional.

### DATA-CLS-2 · edit a document's payment from Daily Closing — **recommendation**
- **Today:** a payment is corrected by voiding it and taking it again, with the right method and amount:
  `POST /payments/{id}/void`, then `POST /payments` or the document's pay route. This keeps both moves in the
  books.
- **The Edit button can stay as designed** and run those two calls.
- **One route if you want it:** we propose `POST /payments/{id}/correct { paymentMethodId, amount }`, doing the
  void and the new payment in one transaction. It would replace the `PATCH` on five document types.
- **Why not change in place:** changing a posted payment would rewrite a closed day's books. We'd rather not.
- **Open question for the product owner:** a refund on a return and an expense payment are separate records.
  Should "correct" cover them too?

### DATA-CLS-3 · a day's documents in one list — **fixed**
Every dated list (sales, purchases, both return types, expenses, incomes, deposits, withdrawals, bank records and
the other `from` / `to` lists) takes `limit` up to 1000 **when `from` equals `to`**. For other periods the limit is
still 100.

### DATA-CLS-4 · Daily Bank transfer without a "to" account — **fixed**
A `TRANSFER` without `otherMethodId` goes to the branch's cash method, as deposits and withdrawals already did.
It is a 400 only when the branch has no cash method, or more than one.

### DATA-CLS-5 · one method per document row — **fixed**
- Sale rows have `primaryPaymentMethod`: the method that took the largest share, or null while nothing is paid.
  `paymentMethods` still lists them all.
- Sale-return and purchase-return rows have `paymentMethod`: the method of their refunds, or null while nothing is
  refunded.

### DATA-CLS-6 · report spokes on Daily Closing — **recommendation**
Each spoke already has a one-day source. We recommend mapping it into the spoke's table, instead of four new
routes that copy them:

| Spoke | Source for one day | Row |
|---|---|---|
| Profit & Loss | `GET /statements/profit-by-invoice` (today) or `GET /reports/profit-by-invoice?from=D&to=D` | one per sale, with its profit |
| Balance Sheet | `GET /accounts?asOf=D` (trial balance) | one per account |
| Stock | `GET /stock/movements` for the day | one per movement, with its document |
| Closing Balance | `GET /reports/balances?from=D&to=D`, or `methods` in `GET /day-closings/{date}` | one per payment method |

The columns differ from the document table (an account has no party, paid or due). Show "—" where a column has no
meaning. If the product owner wants exactly the document columns, tell us how each column should read for an
account or a movement, and we'll build it.

### DATA-DIR-1 · a director's login password — **recommendation (needs a decision)**
**Not built.** No screen in the app lets one person set another person's password. Every account, staff and
directors alike, sets its own from the emailed link, so admins never know or send a password. Setting it from the
form would change that rule for directors only.
- **Our recommendation:** keep the Password field on the form, but have it mean "send the set-password link"
  (`POST /users/{id}/invite` on Edit; it is automatic on Create). Or hide it.
- **If the product owner still wants it:** tell us. It is a small change, but a security decision, so we won't make
  it on our own.

### DATA-DIR-2 · the role a new director gets — **fixed**
`CreateDirectorDto.roleId` is optional. Without it, the director gets the role named **"Director"** (any case); 400
when there is none. The role is not seeded in production: the super admin creates it under that name. The usual
check still applies: you can only give a role within your own permissions.

### DATA-DIR-3 · director photo — **fixed**
- `DirectorDto.photoUrl` (512 px) and `photoThumbUrl` (128 px) are links valid for 1 hour, or null.
- `PUT /directors/{id}/photo` (multipart `file`: JPEG, PNG or WebP, at most 10 MB, stored square) and `DELETE` set
  and remove it. Both return the director.

### DATA-DIR-4 · payment method on deposits and withdrawals — **fixed**
`paymentMethodId` is optional on `POST /deposits` and `POST /withdrawals`. Without it, the branch's cash method is
used (400 when the branch has none or several). Stop filling it in yourselves.

### DATA-DIR-5 · lists over 100 rows — **fixed**
`/directors`, `/deposits`, `/withdrawals` and `/directors/{id}/deposits|withdrawals` take `limit` up to 1000.

### DATA-LED-1 · ledger account fields — **fixed** (fields) / **answer** (ageing, employees, banks)
- `LedgerContactDto` adds:
  - `email`.
  - `creditLimit`: a decimal string, or null when no limit is set.
  - `roles: { customer, supplier, usedSeller }`. Client = customer, Vendor = supplier or used-device seller.
- **Ageing** already exists per contact: `GET /receivables` (and `/payables`) gives `ageing: { days0to30,
  days31to60, days61to90, over90 }`. Your "overdue 30 / 60 / 90" is `days31to60 + days61to90 + over90`,
  `days61to90 + over90`, and `over90`. Load the page's receivables once and match rows by contact id.
- **Employees and banks are not ledger contacts.**
  - A bank is a payment method: its balance is in `GET /reports/balances` and `GET /transactions?paymentMethodId=`.
  - An employee's money is in payroll.
  - Mixing them into the contact ledger would give rows with no phone, no credit limit and no dues. If the design
    needs them in one table, the screen can merge those sources.

### DATA-LED-2 · simple journal entry from the Ledger — **recommendation**
- **Today:** `POST /journal` takes balanced lines (`accountId`, `contactId`, `debit` | `credit`), a date and a memo.
  It doesn't take a payment method or a reference per line, and it doesn't add VAT for you.
- **Proposal:** `POST /journal/simple` in exactly your shape:
  `{ contactId, side, date, paymentMethodId, reference, taxInclusive, lines: [{ accountId, costCenterId?,
  description, amount }] }`.
  - The server would balance the lines against the payment method's account.
  - It would post the 15% VAT to the VAT account.
  - Cost centres wait for LED-4.
- **Needs from the product owner:** the VAT account, and whether "tax inclusive" means the amounts already contain
  the 15%. Then we build it.

### DATA-LED-3 · bank statement reconciliation — **open**
Not built. It needs a statement parser per bank format (CSV / XLSX columns differ by bank) and matching rules
(amount and date window, reference). Please send two or three real statement files, with personal data removed,
from the banks in use. We'll build `POST /bank-records/statement` to your shape from those.

### DATA-LED-4 · cost centres, status, maker-checker, tax, currency — **open (needs a decision)**
This is a new accounting layer, not a field:
- cost centres on every posting;
- an approval workflow with a limit;
- bounced cheques that reverse;
- multi-currency, with exchange rates.

Each changes how entries are posted and reported. Please have the product owner decide which of these the business
uses now. We'd start with cost centres and the maker-checker on manual entries. Until then "Cleared" is accurate:
every posted entry is final.

### DATA-LED-5 · ledger lists over 100 rows — **fixed** / **answer**
- `/ledgers` and `/transactions` take `limit` up to 1000.
- `GET /transactions` already returns the opening balance, as `opening` (null when filtered by direction, type,
  contact or search). `closing` is also there.

---

## Orders, couriers and CRM records

### ORD-2 · the advance's payment method — **fixed**
- `ConfirmationDto.advancePaymentMethod` is a payment-method ref, or null.
- On update, **leave `advancePaymentMethodId` out** to keep the stored method. Only `null` clears it. Your form now
  sends it empty, which clears it, so omit the field when the user did not touch it.

### CRR-1 · partner metrics — **fixed**
`byStatus`, `byTier` and the new `byType` are required, each with a required integer per enum value. One
`GET /partners/metrics` fills the hub.
- **Root cause:** a nested `required` list made the property itself optional in the spec.
- **Also fixed by it:** the same bug affected every count map built the same way (stock reasons, file kinds and
  others). They're all required now.

### SHP-1 · multi-value filters — **fixed**
`resultIds` and `salesmanIds` are string arrays (UUIDs, at most 100). Send either form:
- the key repeated: `?resultIds=a&resultIds=b`;
- one comma-separated value: `?resultIds=a,b`.

---

## Promotions and reviews

### PRM-1 · `Idempotency-Key` on promotion creates — **fixed**
`POST /offers`, `/coupons`, `/elite-tiers`, `/emi-banks` and `/cms/reviews` take an optional `Idempotency-Key`.
Use it as on orders: one key per opened form.

### PRM-2 · `CouponDto.minTier` is a name — **answer**
It stays: `minTierId` is the ref's id and `minTier` its name, so your label code is right. Changing it to a ref now
would break the storefront that reads it.

### REV-1 · review summary keys — **fixed**
`stars` has required keys `"1"` … `"5"` (approved reviews). `statuses` has one required key per `ReviewStatus`.

### REV-2 · photos on staff reviews — **fixed**
`POST /cms/reviews/{id}/images` (multipart `file`, at most 4 photos) and `DELETE /cms/reviews/{id}/images/{imageId}`
need `reviews:write` and return the review. They work only on **staff-entered** reviews: a customer's own review
keeps the photos they sent (409).

---

## Service and warranty

### SRV-1 · repair tickets, technicians, spare parts — **open (needs a decision)**
There is no repair API beyond warranty requests and claims. Before we design one, the product owner should answer:
- Are parts taken from stock (with serials) and charged?
- Can a repair be paid separately from a sale?
- Does a technician need their own login?

Until then, service stays inside warranty requests.

### WRN-1 · `Idempotency-Key` on warranty creates — **fixed**
Policies, requests, request attachments, claims and product verifications accept it.

### WRN-2 · claim status enum — **fixed**
- `WarrantyClaimDto.status` is `WarrantyClaimStatus`.
- `ProductVerificationDto.status` is `ProductVerificationStatus`.
- `DecideDto.status` and the list filter are `DecisionStatus`.
- All have the values `PENDING | APPROVED | REJECTED`. A new review status would not appear in them.

### WRN-3 · when the refs are null — **answer**
- `WarrantyClaimDto.sale` / `customer` and `WarrantyCheckDto.sale` / `customer` are null when the unit's sale is not
  recorded in this system (sold before it, or the sale was never entered). The serial is still known.
- `createdBy` is null when the account that made it was deleted.
- On `WarrantyRequestDto`, `createdBy` is also null for requests a customer sent from the storefront.

### WRN-4 · serial picker needs `inventory:read` — **fixed**
A new lookup kind, `GET /lookups/sold-serials`, needs only `warranties:read`. It searches sold units by serial,
narrowed by `branchId`, `variantId` or `productId`. Use it in the claim and request forms.

### WRN-5 · policy `duration` vs `warrantyUntil` — **answer**
- **A policy** is a text shown to customers (title, duration label, description). It is not linked to products, so
  treat `duration` as a label, as you do.
- **`warrantyUntil`** is set on the sale line when it is sold: the sale date plus the product's `warrantyDays` (the
  product form). Only stock and back-order lines get it; other lines (services, care plans) have
  `warrantyUntil: null`.

---

## Website CMS, careers and Slider Studio

### CMS-2 · `Idempotency-Key` on CMS creates — **fixed** / **answer** (`X-Branch-Id`)
- **Take the key:**
  - every content create (`/cms/*`, careers);
  - outlet gallery images;
  - hero campaigns, snapshots, templates and experiments;
  - price ranges.
- **Don't need it:** policies are a `PUT` per key, which is safe to repeat. Publish, archive and restore are safe
  to repeat too.
- **`X-Branch-Id`:** not needed. CMS content isn't per branch; a store's own texts take `storefrontId`.

### CMS-3 · policy keys — **answer**
Keys are open on purpose: they came from the old site and each store can add its own. `GET /policies` (and
`?storefrontId=`) lists the keys that exist. Show those plus your 10 defaults; a new key is created on its first
`PUT`.

### CMS-4 · storefront slugs and permission — **answer**
Don't hard-code the slugs or ask for `branches:read`.
- **Stores:** `GET /lookups/online-stores` needs **no permission** and returns every active online store with `id`,
  `name`, `code` and `slug`. The seeded slugs are `salamat` and `tekzo`, but production slugs come from the old
  system's store names. Pick by slug from that list, and show a store picker when a slug is missing.
- **About page:** its slug is `about-us`.

### CMS-5 · image upload for page blocks — **answer**
Media-library URLs are the intended path: upload with `POST /files` and put the file's `url` (or a stable path) in
the prop. A data URL stays a 400.

### CMS-7 · template summaries — **fixed** / **answer**
- `HeroTemplateSummaryDto` has `preset`, `zoneCount` and `slideCount`, as campaigns do.
- **Save-draft already takes `templateId`:** send it with the save that follows "Apply template". The campaign then
  records which template it came from.

---

## Settings, notifications, chat and integrations

### SET-1 · `Idempotency-Key` / `X-Branch-Id` on settings writes — **answer** / **fixed**
- **Safe to repeat as they are:** settings `PATCH`es, image `PUT` / `DELETE`, and template edits and resets.
- **Fixed:** `POST /settings/email/test` takes a key, so a retry does not send a second test mail.
- **Branch:** per-store settings use the `/branches/{id}/settings` path. No other settings route reads
  `X-Branch-Id`.

### SET-2 · company colour fields untyped — **fixed**
The twelve colour fields are strings with pattern `^#[0-9a-fA-F]{6}$`; the server stores them in lower case. The
online-store URL in the orders section is typed too (`format: uri`).

### SET-3 · named settings schemas — **fixed**
Every section has `XxxSettingsDto` (what GET returns) and `UpdateXxxSettingsDto` (what PATCH takes, all optional):
`CompanySettingsDto`, `HrSettingsDto`, `ChatSettingsDto` and so on.

### NTF-1 · no `x-permissions` on own notifications — **answer**
Confirmed, this is intended. Every signed-in user reads and changes only their own notifications, event RSVPs and
announcement acknowledgements, and `GET /holidays*`. Creating holidays, events and announcements has permissions.

### NTF-2 · `Idempotency-Key` on RSVP / acknowledge / mark-read — **answer**
These calls are idempotent in effect: repeating them leaves the same state. No key is needed. Announcement
attachments do take one.

Also: **you can stop polling unread notifications.** The socket sends `notification.new` (the `NotificationDto`)
and `notifications.read` (`{ ids | all, unreadCount }`, when another tab reads them). See CHT-1.

### CHT-1 · chat socket contract — **answer**
- **Connect:** `io(API_ORIGIN, { path: '/api/realtime', transports: ['websocket'], auth: { token: accessToken } })`.
- **Token checks:** the same as on HTTP. A refused connection gets `connect_error` with `err.data.code`
  (`UNAUTHORIZED`, or `MFA_ENROLLMENT_REQUIRED`). Reconnect with the new token after a refresh.
- **Clients send nothing.** Users with `chat:read` join the inbox room and receive:

| Event | Payload |
|---|---|
| `chat.message.new` | `{ conversation: ChatConversationDto, message: ChatMessageDto }` |
| `chat.message.status` | `{ conversationId, message: ChatMessageDto }`: delivered, read or failed |
| `chat.conversation.updated` | `{ conversation: ChatConversationDto }`: assigned, closed, labelled… |

- **Other events on the same socket:** `notification.new`, `notifications.read`, and `document.updated`
  (`{ id, kind, status, progress }`, which can replace your document-job polling).
- **Polling:** keep a slow poll (2–5 minutes) only as a fallback while the socket is disconnected.

### CHT-2 · `Idempotency-Key` on chat send — **fixed**
`POST /chat/conversations/{id}/messages` and `POST /chat/attachments` take it, so a network retry sends one message.
Teams and labels creates take it too.

### CHT-3 · agent list for chat — **fixed**
`GET /chat/agents` (`chat:read`) lists active people who may reply in chat (`chat:reply` or `chat:manage`, or a
super admin). Each has `id`, `name`, `title`, `isManager` and `openConversations`. Use it for assign, reassign and
team members, without `users:read`.

### WHK-1 · `Idempotency-Key` on API-client / webhook creates — **fixed** (test, redeliver) / **answer** (creates)
- **Take it now:** `POST /webhook-endpoints/{id}/test` and the redeliver route.
- **Don't take it, on purpose:** `POST /api-clients`, `/api-clients/{id}/rotate`, `POST /webhook-endpoints` and
  `rotate-secret`.
  - Their answer holds the secret shown once. A stored replay would keep that secret in Redis for 24 hours.
  - If the answer is lost, revoke or rotate again. Your "I have stored it" dialog is the right guard.

### WHK-2 · no sales-channel or accounting integrations — **answer**
Right: none exist today (`CHAT | COURIER | PAYMENT | MESSAGING`). Your two spokes are the right fallback. A real
connector (for example Daraz or an accounting package) is a product decision.

---

## Media library

### MEDIA-2 · direct (signed) upload — **open**
There is no change on staging. Uploads stay at `POST /files` (20 MB).

### DATA-MEDIA-1 · PIN unlock for locked folders — **recommendation (needs a decision)**
**Not built.** Today a locked folder opens only for people with `files:locked`. A 4-digit PIN would let anyone with
`files:read` in, once they guess it: there are only 10,000 PINs.
- **If the product owner wants it, we'd build:**
  - a PIN per folder, stored hashed, set by someone with `files:locked`;
  - `POST /file-folders/{id}/unlock { pin }`, limited to 5 tries per user per 15 minutes;
  - a grant per session that lasts until sign-out.
- **Please confirm that trade-off first.** Until then the PIN box can say "Ask someone with access to this folder".

### DATA-MEDIA-2 · "View as" role preview — **fixed**
`GET /file-folders?asRoleId=` returns `canOpen` as people with that role would see it: they need `files:read` for
any folder and `files:locked` for locked ones. It needs `files:locked` (403 otherwise). Fill the picker from
`GET /roles`.

### DATA-MEDIA-3 · video uploads — **answer**
Videos are already accepted: MP4, M4V, WebM, MOV and 3GP, up to the same 20 MB, with kind `VIDEO`. Larger videos
wait on MEDIA-2.

### DATA-MEDIA-4 · a folder's files without paging — **fixed**
`GET /files` takes `limit` up to 1000 when `folderId` is set.

---

## Still open on the backend

| Id | What |
|---|---|
| AUTH-4 | A versioning promise for `/api` |
| PRD-2 | Add or remove variants and attributes after a product is created |
| MEDIA-2 | Public file storage with CORS, for direct uploads |
| LBL-2 | An API for label designs |
| DATA-LED-3 | Bank statement import (waiting on sample files) |

## Waiting on a product-owner decision

| Id | The decision |
|---|---|
| DATA-DIR-1 | Admins set a director's password, or the field sends the set-password link |
| DATA-MEDIA-1 | A 4-digit PIN that opens locked folders without `files:locked` |
| DATA-LED-2 | The VAT account and the meaning of "tax inclusive", for `POST /journal/simple` |
| DATA-LED-4 | Which of cost centres, maker-checker, cheque status and multi-currency the business uses |
| DATA-CLS-2 | One `POST /payments/{id}/correct`, and whether it covers refunds and expense payments |
| DATA-CLS-6 | Accept the existing sources per spoke, or define document-style columns for each |
| SRV-1 | Repair tickets: parts from stock, separate payment, technician logins |
| SAL-1 | A server-side hold that reserves serials |

## Waiting on you

| Id | What we need |
|---|---|
| AUTH-18 | The admin app's URL per environment, or a `/set-password` route |
| AUTH-19 | The production admin and storefront origins, for CORS |
