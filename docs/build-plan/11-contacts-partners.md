# Step 11: Contacts and partners

**Status:** ✅ Done (completed 2026-12-03; storefront tabs move to steps 25–26, telesale customers to step 28) · **Depends on:** 07, 08

## Goal
Every party the business deals with: walk-in and online customers, suppliers, pre-owned device sellers, dealers, retailers, B2B buyers, franchises and partners. Includes their addresses, notes, ratings, price documents, a combined "people" list and a timeline of everything they did.

## What exists
- **Places** (`src/modules/geo/`, `prisma/schema/geo.prisma`):
  - `countries` (243), `districts` (67) and `areas` (1,977, each with thana and postcode), seeded from `prisma/seeds/data/geo.json` with Laravel's ids, in every environment.
  - `GeoService` keeps them in memory: `check()` refuses unknown ids and an area outside its district (and fills the district from the area); `addressLine()` writes street, area, thana, district, postcode and country as one line.
  - `joinAddress()` is Laravel's AddressHelper: a picked part the street already mentions as a whole word is skipped.
  - Lookups `countries`, `districts`, `areas` (`districtId=`), for any signed-in user.
- **Phone numbers** (`src/common/validation/phone.ts`): `normalizePhone()` reads `01712…`, `+8801712…`, `8801712…`, `008801712…`, spaces and dashes as one E.164 number (`+8801712…`); foreign numbers keep their country. `@IsPhone()` normalises DTO fields.
- **Contacts** (`src/modules/contacts/`, `prisma/schema/contacts.prisma`):
  - One row per phone number with roles: `isCustomer`, `isSupplier`, `isUsedSeller`, plus `isOnline` for storefront accounts.
  - `origin` (POS, order confirmation online/offline, purchase, people page, storefront, import, migration) is stored and sets `type` (online customer, offline customer, supplier), which never changes.
  - A supplier needs a business name and an address; the country defaults to Bangladesh. Suppliers list the branches they serve (`PUT /contacts/:id/branches`, replaces Laravel `supplier_tenant`).
  - A phone or email already on file is 409 (`PHONE_EXISTS`, `EMAIL_EXISTS`) with the `existing` contact; a deleted one says to restore it.
  - Soft delete, deleted list (`deleted=true`), restore, bulk delete.
  - Photo (512px square + 128px) and business logo (fits 512px), both WebP, private.
  - Documents (price lists, agreements, others; image, PDF, Word or Excel up to 20 MB) with signed download links.
  - Saved addresses with one default. `invoiceAddress` (in `GET /contacts/:id`) is the contact's own address, else the default saved one, else the latest, else empty.
  - Import from Excel or CSV (`POST /contacts/import`, template at `GET /contacts/import/template`): new phone numbers are added with origin IMPORT; taken phones, repeats and bad rows come back as a failure spreadsheet.
  - Export `contacts.list` (xlsx, csv, pdf) through `POST /api/documents`, with the list's filters.
  - Lookups `contacts`, `customers`, `suppliers` (`branchId=`), for any signed-in user, each with its address line.
- **Timeline** (`GET /contacts/:id/timeline?types=&from=&to=&limit=`):
  - Modules add sources to `ContactTimelineRegistry` in `onModuleInit` (sales, purchases, orders… from their own steps). A source can need a permission and gets the request's branch scope.
  - `buildTimeline()` merges them newest first with `dueAfter` (the balance after each event; negative is an advance) and a summary (billed, paid, returned, refunded, due). Events before `from` still count in the balance.
  - This step registers `contact`: added, and documents uploaded.
- **Partners** (`src/modules/partners/`, `prisma/schema/partners.prisma`):
  - Dealers, retailers, B2B buyers, franchises, and applications. Code `PT-000123` from the document sequence; type, tier (platinum, gold, silver, standard), status.
  - An APPLICATION starts PENDING and is approved into a type (optionally with a tier) or rejected with a reason. Other partners are activated or deactivated with a note.
  - `partner_events` keeps created, status, tier and type changes, approval and rejection, shown newest first in `GET /partners/:id`.
  - `GET /partners/metrics?type=`: totals by status and tier, and new this month (business time zone).
  - Owner NID sealed with SecretBox: in full for `partners:write`, otherwise `••••6789`. Primary phone unique among partners (409).
  - Files by slot: `logo`, `owner-photo` (images), `trade-license`, `owner-nid` (image or PDF).
  - Lookup `partners` (`type=`), active only.
- **Errors:** an error with a `code` now sends its other fields too (`existing`, and the import's `missing` columns, which were dropped before).
- **Permissions:** `contacts:read`, `contacts:write`, `contacts:delete`, `partners:read`, `partners:write`, `partners:delete`. The demo roles give the Store Manager contacts read/write and partners read, and the Cashier contacts read/write.

| Endpoint | Permission |
|---|---|
| `GET /api/contacts?role=&types=&online=&status=&districtId=&areaId=&branchId=&deleted=&search=` | `contacts:read` |
| `GET /api/contacts/by-phone/:phone`, `GET /api/contacts/:id`, `/:id/documents`, `/:id/addresses`, `/:id/timeline` | `contacts:read` |
| `POST /api/contacts`, `PATCH /api/contacts/:id`, `PUT /:id/branches`, `PUT/DELETE /:id/photo`, `/:id/logo`, `POST/DELETE /:id/documents`, `POST/PATCH/DELETE /:id/addresses` | `contacts:write` |
| `POST /api/contacts/import`, `GET /api/contacts/import/template` | `contacts:write` |
| `DELETE /api/contacts/:id`, `POST /api/contacts/bulk-delete`, `POST /:id/restore` | `contacts:delete` |
| `GET /api/partners?type=&status=&tier=&districtId=&areaId=&search=`, `GET /api/partners/metrics`, `GET /api/partners/:id` | `partners:read` |
| `POST /api/partners`, `PATCH /:id`, `PATCH /:id/status`, `POST /:id/approve`, `POST /:id/reject`, `PUT/DELETE /:id/files/:slot` | `partners:write` |
| `DELETE /api/partners/:id`, `POST /api/partners/bulk-delete` | `partners:delete` |
| Lookups `countries`, `districts`, `areas`, `contacts`, `customers`, `suppliers`, `partners` | signed in |

## Decisions
- ⚠️ **Owner decision: one contact per phone** (asked 2026-12-03). A person who both buys and supplies is one contact with both roles, so accounting never has two balances for one person. The frontend shows the customer and supplier views of it (`role=customer`, `role=supplier`). Its type comes from where it was first added and never changes, as the frontend wants.
- ⚠️ **Owner decision: partners have their own table** (asked 2026-12-03), not a `customerType` on contacts as the plan had. Partners have their own phone, tier, status history and application flow, and the frontend keeps them in their own screen. Laravel's dealer, retailer, B2B and franchise screens are `GET /partners?type=…`.
- **Notes and ratings are fields** on `PATCH /contacts/:id`, not separate routes.
- **Chunked price-document upload is not ported:** a single upload takes up to 20 MB; bigger files can use the direct-to-storage upload of step 08 later if needed.
- **The duplicate-phone check comes first** on create: "already belongs to …" is more useful at the counter than "fill in the business name".
- **Import adds only new numbers.** It never edits a contact already on file; those rows come back in the failure report.
- **Not in this step:** the storefront tabs of an online customer (cart, wishlist, orders, reviews, elite history, sell requests) come with the storefront data in steps 25–26; the `telesale-customers` lookup with step 28; timeline sources with the modules that own them (sales 18, purchases 17, returns 19, orders 25, telesales 28).

## Laravel code to read
- `Models/Pos/Contact/Contact.php`: `name, email, phone, secondary_phone, business_name, country_id, new_district_id, area_id, address, type, status, online, rating, note, price_document, platform_url, business_logo, profile_picture, order_channel, trade_license_number, tin_number` + storefront login fields (`password, email_verified_at, phone_verified_at, last_login_at`)
- `contacts.type` values: `consumer` (customer), `supplier`, `used` (sold us a used device), `supplier_used`; `online = true` for storefront customers
- Controllers: `Pos/Customer/CustomerController.php` (+ `note`, `rating`, `price-document`, `price-document-chunk`, lookup `selected/customers`), `Pos/Supplier/SupplierController.php` (same + `selected/suppliers`), `Pos/People/{PeopleController, ContactController, OnlineContactController}.php`, `Pos/Contact/ContactHistoryController.php`
- Partners: `Pos/Partners/{Dealers,Retailers,B2b,Franchise}Controller.php` → table `offline_customers` (`name, email, primary_phone, secondary_phone, business_name, platform_url, business_logo, order_channel, customer_type, area_id, customer_code, street_address, trade_license_number, tin_number, status`; `CustomerTypeEnum`: Dealer 1, Retailer 2, B2B 3, Consumer 4, Franchise 5); `PartnerController.php` → table `partners` (`partner_type, name, business_name, primary_phone, secondary_phone, email, area_id, street_address, trade_license_number, tin_number, business_owner_nid, business_trade_license, business_logo, business_owner_photo, platform_url, status`)
- `party_mappings` (`customer_id, supplier_id, tenant_id`): the same party as both customer and supplier; `supplier_tenant`: which shops a supplier serves
- Addresses and geo: `countries`, `new_districts`, `areas`, `customer_addresses` (storefront); `Helpers/General/AddressHelper.php`; lookups `selected/countries`, `selected/districts`, `selected/{id}/districts/areas`
- Storefront data shown on the online-contact screen: `carts`/`cart_items`, `wishlists`/`wishlist_items`, `customer_addresses`, orders, reviews, elite history, sell-device requests
- Older tables still read by reports: `customers`, `suppliers`, `customer_profiles`

## Laravel behaviour to match
1. **Customers** (`landlord/customers`): CRUD on contacts with `type = consumer`; note; rating 1–5; price document upload (normal and chunked); inline create returns `{id, name, phone, address}` so the POS can select it straight away.
2. **Suppliers** (`landlord/suppliers`): same features, `type = supplier`, linked to shops.
3. **Contacts** (`landlord/contacts`): generic CRUD over all types.
4. **People** (`landlord/people`): one list with a visible-types filter (`supplier`, `online`, `offline`); bulk delete.
5. **Online contacts** (`landlord/online-contacts`): storefront customers (`online = true`), with tabs for addresses, cart, wishlist, orders, reviews, elite history, sell-device requests, and price documents.
6. **Dealers / retailers / B2B / franchises:** separate screens over `offline_customers` filtered by `customer_type`, each with a customer code.
7. **Partners:** business partners with owner NID, trade licence, logo and owner photo files.
8. **Timeline** (`contact-history/{contact}/timeline`): sales, sale returns, purchases, purchase returns (shop-scoped) plus online orders, telesales and order confirmations (global), newest first.

## NestJS design
⭐ **One `Contact` table with roles** instead of `contacts` + `offline_customers` + `partners` + `customers` + `suppliers`:
```prisma
model Contact {
  id             String        @id @default(uuid())
  code           String?       @unique   /// Laravel customer_code for dealers etc.; auto "C-000123" otherwise
  name           String
  businessName   String?
  phone          String        @unique   /// E.164, e.g. +8801712345678
  secondaryPhone String?
  email          String?
  isCustomer     Boolean       @default(true)
  isSupplier     Boolean       @default(false) /// replaces party_mappings: one row can be both
  isUsedSeller   Boolean       @default(false) /// Laravel type "used"/"supplier_used"
  isOnline       Boolean       @default(false) /// storefront account exists
  customerType   CustomerType? /// CONSUMER, DEALER, RETAILER, B2B, FRANCHISE
  partnerType    String?       /// Laravel partners.partner_type
  orderChannel   String?
  status         ContactStatus @default(ACTIVE)
  rating         Int?
  note           String?
  platformUrl    String?
  tradeLicenseNo String?
  tinNo          String?
  ownerNidNo     String?
  countryId      Int?
  districtId     Int?
  areaId         Int?
  address        String?
  logoFileId     String?
  photoFileId    String?
  ownerPhotoFileId String?
  tradeLicenseFileId String?
  creditLimit    Decimal?      @db.Decimal(15, 4) /// ⭐ used by step 18
  deletedAt      DateTime?
  branches       ContactBranch[] /// supplier ↔ branches (Laravel supplier_tenant)
  documents      ContactDocument[] /// price documents and agreements
  createdBy      String?
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@index([isSupplier]) @@index([customerType]) @@index([isOnline])
  @@map("contacts")
}
model ContactDocument { id String @id @default(uuid())  contactId String  kind String /// PRICE_LIST, AGREEMENT, OTHER
  fileId String  note String?  uploadedBy String  createdAt DateTime @default(now())  @@map("contact_documents") }
model ContactAddress { id String @id @default(uuid())  contactId String  label String?  recipient String?  phone String?  line1 String  districtId Int?  areaId Int?  isDefault Boolean @default(false)  @@map("contact_addresses") }
model Country  { id Int @id  name String  iso2 String @unique  @@map("countries") }
model District { id Int @id  name String  bnName String?  divisionId Int?  @@map("districts") }   /// Laravel new_districts
model Area     { id Int @id  districtId Int  name String  insideDhaka Boolean @default(false)  @@map("areas") }
```
- ⭐ Phone numbers are normalised to E.164 and unique, so the same person isn't created twice. A conflict returns 409 with the existing id.
- ⭐ Partner screens become filters on one table. Their endpoints keep their own paths so the frontend can move screen by screen.
- Online data that the storefront owns (cart, wishlist): read-only endpoints reading the storefront's tables or API (see step 25 "Decide first").
- Every Laravel contact (from contacts, offline_customers and partners) is merged into `contacts` by phone in step 30. Collisions go into a report for manual review.

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET /api/contacts?role=customer\|supplier\|used_seller&customerType=&online=&search=` | `contacts:read` | `landlord/contacts`, `landlord/people`, customers/suppliers index |
| `GET /api/contacts/by-phone/:phone` | `contacts:read` | (POS search) |
| `POST/PATCH/DELETE /api/contacts/:id`, `POST /api/contacts/bulk-delete` | `contacts:write`, `contacts:delete` | customers, suppliers, contacts CRUD, `people/bulk-delete` |
| `PATCH /api/contacts/:id/note`, `/rating` | `contacts:write` | `customers/{id}/note`, `/rating`, suppliers same |
| `POST/DELETE /api/contacts/:id/documents` | `contacts:write` | `price-document`, `price-document-chunk` (customers, suppliers, online-contacts) |
| `/api/contacts/:id/addresses` | `contacts:write` | `online-contacts/{id}/addresses` |
| `GET /api/contacts/:id/timeline?types=` | `contacts:read` | `contact-history/{contact}/timeline` |
| `GET /api/online-customers`, `/:id/{cart,wishlist,orders,reviews,loyalty-history,sell-requests}` | `online_customers:read` | `landlord/online-contacts/*` |
| `/api/partners?type=dealer\|retailer\|b2b\|franchise\|partner` CRUD | `partners:read`, `partners:write` | `pos/dealers`, `retailers`, `b2b`, `franchises`, `partners` |
| `PUT /api/contacts/:id/branches` (supplier's shops) | `contacts:write` | `supplier_tenant` |
| Lookups `contacts`, `customers`, `suppliers`, `countries`, `districts`, `areas?districtId=`, `telesale-customers` | signed in | `selected/contacts`, `customers`, `suppliers`, `countries`, `districts`, `{id}/districts/areas`, `telesale-customers` |
| `POST /api/contacts/import`, `GET /api/contacts/export` | `contacts:write`, `contacts:read` | ⭐ new |

## Tests
- **Unit:**
  - Phone normaliser: `01712…`, `+8801712…`, `8801712…`, `008801712…`, with spaces or dashes, give the same number; foreign numbers keep their country; short or junk input is refused.
  - `joinAddress`: the five Laravel AddressHelper cases, plus trimming.
  - Invoice address: the six Laravel ContactTest cases.
  - `buildTimeline`: merge order, running balance, `from` (earlier events still count), `limit`, events without money; sources hidden without their permission.
  - Errors with a code keep their fields; the envelope cannot be overwritten; errors without a code send only the message.
- **E2e** (`test/contacts-partners.e2e-spec.ts`):
  - The same number in another form is 409 with the existing contact; lookup by phone; a retried create with the same Idempotency-Key adds one contact.
  - One contact as customer and supplier (needs business name and address), listed under both roles, type unchanged.
  - Supplier rules, branch links and the `suppliers` lookup; an area outside the district is refused.
  - Soft delete, deleted list, restore, bulk delete.
  - Documents (an HTML file named .pdf is refused), photo, saved addresses with one default and the invoice address fallback.
  - Timeline with the profile events and a zero balance; an unknown source is 400.
  - Import: new numbers added (a supplier row gets type SUPPLIER), taken, repeated and bad rows reported with a failure spreadsheet; missing columns are 422; the template downloads.
  - Lookups for a user without contacts permissions.
  - Partners: code, history, sealed NID, duplicate phone; approve an application into a retailer with a tier, approve twice is 409, reject with a reason; dealer filter and metrics; tier change in the history; files by slot; 403 without partners permissions.
- **Still to test when their steps land:** the timeline with a sale (step 18) and an order (step 25).

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] **New** `crm/partners`: partners have a **tier** (`Platinum`, `Gold`, `Silver`, `Standard`), business name, trade licence, two phones, logo and a history of status changes. **Applications** (from the storefront's "become a partner" form) are `Pending` until approved into a type (dealer, retailer, B2B, franchise) or rejected. Metrics: totals by status and tier, new this month.
- [x] `crm/people`: the lifecycle timeline also shows a **running due** after every event (billed, paid, returned, current due; negative = advance), for customers and suppliers. The timeline endpoint returns `dueAfter` per event and a summary.

- [x] ⚠️ **Conflict.** The plan has one contact per phone number (`phone @unique`, `isSupplier` flag). The frontend keeps a customer and a supplier as **two profiles** when one person is both (phone unique per kind), sets the type from where the person was created (POS, order confirmation, purchase, people page: `Online Customer`, `Offline Customer`, `Supplier`) and never lets it change, and requires a business name for suppliers. Decide one model before building; recommended: keep one contact per phone (no duplicates in accounting) and let the frontend show the customer and supplier views of it. → Decided: one contact per phone (see Decisions).
- [x] Partners live in their own frontend store (`crm/partners`), separate from people; in the API they are contacts with a `customerType` (plan) or Laravel's `offline_customers`. Map the frontend screens to whichever the step builds. → Decided: their own `partners` table.
- [x] Phone numbers: the frontend shows and compares Bangladeshi mobiles as `01XXXXXXXXX` (accepting `+880…`, `880…`, `00880…`); the API stores E.164. Accept every form on input and return E.164; the frontend formats for display.

## Laravel tests to port (checked 2026-12-02)
_From `salamat-pos/tests`; copy each case as a NestJS test with the same expectation._

- [x] `AddressHelper` (`tests/Unit/Helpers/General/AddressHelperTest.php`): an address is the typed street, then the picked parts (area, thana, district, postcode, country) joined with ", ", skipping empty parts, parts the street already mentions **as a whole word**, and parts identical to one already added; a part that only appears inside a longer word of the street is kept, and a district is kept even when the area's name contains it.
- [x] Contact invoice address (`tests/Feature/Models/Pos/Contact/ContactTest.php`): the contact's own address (all six parts, in order, without repeats); if empty, their **default** saved shipping address; if none is default, the **latest** saved one; otherwise empty.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (65)

- [x] `GET /api/admin/landlord/contacts` (ContactController@index) → GET /api/contacts
- [x] `POST /api/admin/landlord/contacts` (ContactController@store) → POST /api/contacts
- [x] `DELETE /api/admin/landlord/contacts/{contact}` (ContactController@destroy) → DELETE /api/contacts/:id
- [x] `GET /api/admin/landlord/contacts/{contact}` (ContactController@show) → GET /api/contacts/:id
- [x] `PUT|PATCH /api/admin/landlord/contacts/{contact}` (ContactController@update) → PATCH /api/contacts/:id
- [x] `GET /api/admin/landlord/customers` (CustomerController@index) → GET /api/contacts?role=customer
- [x] `POST /api/admin/landlord/customers` (CustomerController@store) → POST /api/contacts (origin PEOPLE_CUSTOMER, POS…)
- [x] `DELETE /api/admin/landlord/customers/{customer}` (CustomerController@destroy) → DELETE /api/contacts/:id
- [x] `GET /api/admin/landlord/customers/{customer}` (CustomerController@show) → GET /api/contacts/:id
- [x] `PUT|PATCH /api/admin/landlord/customers/{customer}` (CustomerController@update) → PATCH /api/contacts/:id
- [x] `PATCH /api/admin/landlord/customers/{customer}/note` (CustomerController@note) → PATCH /api/contacts/:id (note)
- [x] `POST /api/admin/landlord/customers/{customer}/price-document` (CustomerController@priceDocument) → POST /api/contacts/:id/documents
- [x] `POST /api/admin/landlord/customers/{customer}/price-document-chunk` (CustomerController@priceDocumentChunk) → dropped: one upload takes up to 20 MB (POST /api/contacts/:id/documents)
- [x] `PATCH /api/admin/landlord/customers/{customer}/rating` (CustomerController@rating) → PATCH /api/contacts/:id (rating)
- [x] `GET /api/admin/landlord/online-contacts` (OnlineContactController@index) → GET /api/contacts?online=true
- [x] `POST /api/admin/landlord/online-contacts` (OnlineContactController@store) → POST /api/contacts (origin ORDER_CONFIRMATION_ONLINE)
- [x] `GET /api/admin/landlord/online-contacts/{onlineContact}/addresses` (OnlineContactController@addresses) → GET /api/contacts/:id/addresses
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/cart` (OnlineContactController@cart) (steps 25–26, with the storefront data)
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/elite-histories` (OnlineContactController@eliteHistories) (steps 25–26, with the storefront data)
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/orders` (OnlineContactController@orders) (steps 25–26, with the storefront data)
- [x] `POST /api/admin/landlord/online-contacts/{onlineContact}/price-document` (OnlineContactController@priceDocument) → POST /api/contacts/:id/documents
- [x] `POST /api/admin/landlord/online-contacts/{onlineContact}/price-document-chunk` (OnlineContactController@priceDocumentChunk) → dropped: one upload takes up to 20 MB
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/reviews` (OnlineContactController@reviews) (steps 25–26, with the storefront data)
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/sell-device-requests` (OnlineContactController@sellDeviceRequests) (steps 25–26, with the storefront data)
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/wishlist` (OnlineContactController@wishlist) (steps 25–26, with the storefront data)
- [x] `DELETE /api/admin/landlord/online-contacts/{online_contact}` (OnlineContactController@destroy) → DELETE /api/contacts/:id
- [x] `GET /api/admin/landlord/online-contacts/{online_contact}` (OnlineContactController@show) → GET /api/contacts/:id
- [x] `PUT|PATCH /api/admin/landlord/online-contacts/{online_contact}` (OnlineContactController@update) → PATCH /api/contacts/:id
- [x] `GET /api/admin/landlord/people` (PeopleController@index) → GET /api/contacts?types=
- [x] `POST /api/admin/landlord/people/bulk-delete` (PeopleController@bulkDelete) → POST /api/contacts/bulk-delete
- [x] `GET /api/admin/landlord/suppliers` (SupplierController@index) → GET /api/contacts?role=supplier
- [x] `POST /api/admin/landlord/suppliers` (SupplierController@store) → POST /api/contacts (origin PEOPLE_SUPPLIER, PURCHASE)
- [x] `DELETE /api/admin/landlord/suppliers/{supplier}` (SupplierController@destroy) → DELETE /api/contacts/:id
- [x] `GET /api/admin/landlord/suppliers/{supplier}` (SupplierController@show) → GET /api/contacts/:id
- [x] `PUT|PATCH /api/admin/landlord/suppliers/{supplier}` (SupplierController@update) → PATCH /api/contacts/:id
- [x] `PATCH /api/admin/landlord/suppliers/{supplier}/note` (SupplierController@note) → PATCH /api/contacts/:id (note)
- [x] `POST /api/admin/landlord/suppliers/{supplier}/price-document` (SupplierController@priceDocument) → POST /api/contacts/:id/documents
- [x] `POST /api/admin/landlord/suppliers/{supplier}/price-document-chunk` (SupplierController@priceDocumentChunk) → dropped: one upload takes up to 20 MB
- [x] `PATCH /api/admin/landlord/suppliers/{supplier}/rating` (SupplierController@rating) → PATCH /api/contacts/:id (rating)
- [x] `GET /api/admin/pos/b2b` (B2bController@index) → GET /api/partners?type=B2B
- [x] `POST /api/admin/pos/b2b` (B2bController@store) → POST /api/partners (type B2B)
- [x] `DELETE /api/admin/pos/b2b/{b2b}` (B2bController@destroy) → DELETE /api/partners/:id
- [x] `GET /api/admin/pos/b2b/{b2b}` (B2bController@show) → GET /api/partners/:id
- [x] `PUT|PATCH /api/admin/pos/b2b/{b2b}` (B2bController@update) → PATCH /api/partners/:id
- [x] `GET /api/admin/pos/contact-history/{contact}/timeline` (ContactHistoryController@timeline) → GET /api/contacts/:id/timeline (sources arrive with steps 17–19, 25, 28)
- [x] `GET /api/admin/pos/dealers` (DealersController@index) → GET /api/partners?type=DEALER
- [x] `POST /api/admin/pos/dealers` (DealersController@store) → POST /api/partners (type DEALER)
- [x] `DELETE /api/admin/pos/dealers/{dealer}` (DealersController@destroy) → DELETE /api/partners/:id
- [x] `GET /api/admin/pos/dealers/{dealer}` (DealersController@show) → GET /api/partners/:id
- [x] `PUT|PATCH /api/admin/pos/dealers/{dealer}` (DealersController@update) → PATCH /api/partners/:id
- [x] `GET /api/admin/pos/franchises` (FranchiseController@index) → GET /api/partners?type=FRANCHISE
- [x] `POST /api/admin/pos/franchises` (FranchiseController@store) → POST /api/partners (type FRANCHISE)
- [x] `DELETE /api/admin/pos/franchises/{franchise}` (FranchiseController@destroy) → DELETE /api/partners/:id
- [x] `GET /api/admin/pos/franchises/{franchise}` (FranchiseController@show) → GET /api/partners/:id
- [x] `PUT|PATCH /api/admin/pos/franchises/{franchise}` (FranchiseController@update) → PATCH /api/partners/:id
- [x] `GET /api/admin/pos/partners` (PartnerController@index) → GET /api/partners
- [x] `POST /api/admin/pos/partners` (PartnerController@store) → POST /api/partners
- [x] `DELETE /api/admin/pos/partners/{partner}` (PartnerController@destroy) → DELETE /api/partners/:id
- [x] `GET /api/admin/pos/partners/{partner}` (PartnerController@show) → GET /api/partners/:id
- [x] `PUT|PATCH /api/admin/pos/partners/{partner}` (PartnerController@update) → PATCH /api/partners/:id
- [x] `GET /api/admin/pos/retailers` (RetailersController@index) → GET /api/partners?type=RETAILER
- [x] `POST /api/admin/pos/retailers` (RetailersController@store) → POST /api/partners (type RETAILER)
- [x] `DELETE /api/admin/pos/retailers/{retailer}` (RetailersController@destroy) → DELETE /api/partners/:id
- [x] `GET /api/admin/pos/retailers/{retailer}` (RetailersController@show) → GET /api/partners/:id
- [x] `PUT|PATCH /api/admin/pos/retailers/{retailer}` (RetailersController@update) → PATCH /api/partners/:id

### Tables (15)

- [x] `areas`: Pos/Address/Area → areas (seeded, Laravel ids)
- [ ] `cart_items` (storefront (tekzo-api)) (step 25)
- [ ] `carts` (storefront (tekzo-api)) (step 25)
- [x] `contacts`: Pos/Contact/Contact → contacts (step 30 copies and merges by phone)
- [x] `countries`: Pos/Country/Country → countries (seeded, Laravel ids)
- [x] `customer_addresses` (legacy (no migration)): Pos/Address/CustomerAddress → contact_addresses
- [x] `customers`: Customer/Customer → merged into contacts by phone in step 30
- [x] `new_districts` (legacy (no migration)): Pos/Address/NewDistrict → districts (seeded, Laravel ids)
- [x] `offline_customers` (legacy (no migration)): Pos/Partners/OfflineCustomer → partners (type from customer_type; step 30 copies)
- [x] `partners` (legacy (no migration)): Pos/Partners/Partners → partners
- [x] `party_mappings`: Pos/PartyMapping/PartyMapping → replaced by roles on one contact
- [x] `supplier_tenant` → contact_branches
- [x] `suppliers`: Pos/Supplier/Supplier → merged into contacts by phone in step 30
- [ ] `wishlist_items` (storefront (tekzo-api)) (step 25)
- [ ] `wishlists` (storefront (tekzo-api)) (step 25)

### Permissions (48)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `bulk_delete_people` → `contacts:delete`
- [x] `create_b2b` → `partners:write`
- [x] `create_customers` → `contacts:write`
- [x] `create_dealers` → `partners:write`
- [x] `create_franchises` → `partners:write`
- [x] `create_partners` → `partners:write`
- [x] `create_retailers` → `partners:write`
- [x] `create_suppliers` → `contacts:write`
- [x] `delete_b2b` → `partners:delete`
- [x] `delete_customers` → `contacts:delete`
- [x] `delete_dealers` → `partners:delete`
- [x] `delete_franchises` → `partners:delete`
- [x] `delete_online_contacts` → `contacts:delete` (online customers are contacts)
- [x] `delete_partners` → `partners:delete`
- [x] `delete_retailers` → `partners:delete`
- [x] `delete_suppliers` → `contacts:delete`
- [x] `update_b2b` → `partners:write`
- [x] `update_customer_notes` → `contacts:write`
- [x] `update_customer_price_documents` → `contacts:write`
- [x] `update_customer_ratings` → `contacts:write`
- [x] `update_customers` → `contacts:write`
- [x] `update_dealers` → `partners:write`
- [x] `update_franchises` → `partners:write`
- [x] `update_online_contact_price_documents` → `contacts:write` (online customers are contacts)
- [x] `update_online_contacts` → `contacts:write` (online customers are contacts)
- [x] `update_partners` → `partners:write`
- [x] `update_retailers` → `partners:write`
- [x] `update_supplier_notes` → `contacts:write`
- [x] `update_supplier_price_documents` → `contacts:write`
- [x] `update_supplier_ratings` → `contacts:write`
- [x] `update_suppliers` → `contacts:write`
- [x] `view_b2b` → `partners:read`
- [x] `view_customer_addresses` → `contacts:read` (online customers are contacts)
- [ ] `view_customer_elite_histories` → `online_customers:read` (step 25)
- [ ] `view_customer_orders` → `online_customers:read` (step 25)
- [ ] `view_customer_reviews` → `online_customers:read` (step 25)
- [ ] `view_customer_sell_device_requests` → `online_customers:read` (step 25)
- [ ] `view_customer_shopping_carts` → `online_customers:read` (step 25)
- [ ] `view_customer_wishlists` → `online_customers:read` (step 25)
- [x] `view_customers` → `contacts:read`
- [x] `view_dealers` → `partners:read`
- [x] `view_franchises` → `partners:read`
- [x] `view_online_contacts` → `contacts:read` (online customers are contacts)
- [x] `view_partners` → `partners:read`
- [x] `view_people` → `contacts:read`
- [x] `view_retailers` → `partners:read`
- [x] `view_suppliers` → `contacts:read`
- [x] `view_timeline_people_history` → `contacts:read`

</details>
