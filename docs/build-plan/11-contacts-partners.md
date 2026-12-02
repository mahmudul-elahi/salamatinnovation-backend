# Step 11: Contacts and partners

**Status:** ⬜ · **Depends on:** 07, 08

## Goal
Every party the business deals with: walk-in and online customers, suppliers, pre-owned device sellers, dealers, retailers, B2B buyers, franchises and partners. Includes their addresses, notes, ratings, price documents, a combined "people" list and a timeline of everything they did.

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
- Unit: phone normaliser (`01712…`, `+8801712…`, `8801712…` → same).
- E2e: duplicate phone → 409; one contact as customer and supplier; dealer filter; documents; timeline includes a sale and an order.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] **New** `crm/partners`: partners have a **tier** (`Platinum`, `Gold`, `Silver`, `Standard`), business name, trade licence, two phones, logo and a history of status changes. **Applications** (from the storefront's "become a partner" form) are `Pending` until approved into a type (dealer, retailer, B2B, franchise) or rejected. Metrics: totals by status and tier, new this month.
- [ ] `crm/people`: the lifecycle timeline also shows a **running due** after every event (billed, paid, returned, current due; negative = advance), for customers and suppliers. The timeline endpoint returns `dueAfter` per event and a summary.

- [ ] ⚠️ **Conflict.** The plan has one contact per phone number (`phone @unique`, `isSupplier` flag). The frontend keeps a customer and a supplier as **two profiles** when one person is both (phone unique per kind), sets the type from where the person was created (POS, order confirmation, purchase, people page: `Online Customer`, `Offline Customer`, `Supplier`) and never lets it change, and requires a business name for suppliers. Decide one model before building; recommended: keep one contact per phone (no duplicates in accounting) and let the frontend show the customer and supplier views of it.
- [ ] Partners live in their own frontend store (`crm/partners`), separate from people; in the API they are contacts with a `customerType` (plan) or Laravel's `offline_customers`. Map the frontend screens to whichever the step builds.
- [ ] Phone numbers: the frontend shows and compares Bangladeshi mobiles as `01XXXXXXXXX` (accepting `+880…`, `880…`, `00880…`); the API stores E.164. Accept every form on input and return E.164; the frontend formats for display.

## Laravel tests to port (checked 2026-12-02)
_From `salamat-pos/tests`; copy each case as a NestJS test with the same expectation._

- [ ] `AddressHelper` (`tests/Unit/Helpers/General/AddressHelperTest.php`): an address is the typed street, then the picked parts (area, thana, district, postcode, country) joined with ", ", skipping empty parts, parts the street already mentions **as a whole word**, and parts identical to one already added; a part that only appears inside a longer word of the street is kept, and a district is kept even when the area's name contains it.
- [ ] Contact invoice address (`tests/Feature/Models/Pos/Contact/ContactTest.php`): the contact's own address (all six parts, in order, without repeats); if empty, their **default** saved shipping address; if none is default, the **latest** saved one; otherwise empty.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (65)

- [ ] `GET /api/admin/landlord/contacts` (ContactController@index)
- [ ] `POST /api/admin/landlord/contacts` (ContactController@store)
- [ ] `DELETE /api/admin/landlord/contacts/{contact}` (ContactController@destroy)
- [ ] `GET /api/admin/landlord/contacts/{contact}` (ContactController@show)
- [ ] `PUT|PATCH /api/admin/landlord/contacts/{contact}` (ContactController@update)
- [ ] `GET /api/admin/landlord/customers` (CustomerController@index)
- [ ] `POST /api/admin/landlord/customers` (CustomerController@store)
- [ ] `DELETE /api/admin/landlord/customers/{customer}` (CustomerController@destroy)
- [ ] `GET /api/admin/landlord/customers/{customer}` (CustomerController@show)
- [ ] `PUT|PATCH /api/admin/landlord/customers/{customer}` (CustomerController@update)
- [ ] `PATCH /api/admin/landlord/customers/{customer}/note` (CustomerController@note)
- [ ] `POST /api/admin/landlord/customers/{customer}/price-document` (CustomerController@priceDocument)
- [ ] `POST /api/admin/landlord/customers/{customer}/price-document-chunk` (CustomerController@priceDocumentChunk)
- [ ] `PATCH /api/admin/landlord/customers/{customer}/rating` (CustomerController@rating)
- [ ] `GET /api/admin/landlord/online-contacts` (OnlineContactController@index)
- [ ] `POST /api/admin/landlord/online-contacts` (OnlineContactController@store)
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/addresses` (OnlineContactController@addresses)
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/cart` (OnlineContactController@cart)
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/elite-histories` (OnlineContactController@eliteHistories)
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/orders` (OnlineContactController@orders)
- [ ] `POST /api/admin/landlord/online-contacts/{onlineContact}/price-document` (OnlineContactController@priceDocument)
- [ ] `POST /api/admin/landlord/online-contacts/{onlineContact}/price-document-chunk` (OnlineContactController@priceDocumentChunk)
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/reviews` (OnlineContactController@reviews)
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/sell-device-requests` (OnlineContactController@sellDeviceRequests)
- [ ] `GET /api/admin/landlord/online-contacts/{onlineContact}/wishlist` (OnlineContactController@wishlist)
- [ ] `DELETE /api/admin/landlord/online-contacts/{online_contact}` (OnlineContactController@destroy)
- [ ] `GET /api/admin/landlord/online-contacts/{online_contact}` (OnlineContactController@show)
- [ ] `PUT|PATCH /api/admin/landlord/online-contacts/{online_contact}` (OnlineContactController@update)
- [ ] `GET /api/admin/landlord/people` (PeopleController@index)
- [ ] `POST /api/admin/landlord/people/bulk-delete` (PeopleController@bulkDelete)
- [ ] `GET /api/admin/landlord/suppliers` (SupplierController@index)
- [ ] `POST /api/admin/landlord/suppliers` (SupplierController@store)
- [ ] `DELETE /api/admin/landlord/suppliers/{supplier}` (SupplierController@destroy)
- [ ] `GET /api/admin/landlord/suppliers/{supplier}` (SupplierController@show)
- [ ] `PUT|PATCH /api/admin/landlord/suppliers/{supplier}` (SupplierController@update)
- [ ] `PATCH /api/admin/landlord/suppliers/{supplier}/note` (SupplierController@note)
- [ ] `POST /api/admin/landlord/suppliers/{supplier}/price-document` (SupplierController@priceDocument)
- [ ] `POST /api/admin/landlord/suppliers/{supplier}/price-document-chunk` (SupplierController@priceDocumentChunk)
- [ ] `PATCH /api/admin/landlord/suppliers/{supplier}/rating` (SupplierController@rating)
- [ ] `GET /api/admin/pos/b2b` (B2bController@index)
- [ ] `POST /api/admin/pos/b2b` (B2bController@store)
- [ ] `DELETE /api/admin/pos/b2b/{b2b}` (B2bController@destroy)
- [ ] `GET /api/admin/pos/b2b/{b2b}` (B2bController@show)
- [ ] `PUT|PATCH /api/admin/pos/b2b/{b2b}` (B2bController@update)
- [ ] `GET /api/admin/pos/contact-history/{contact}/timeline` (ContactHistoryController@timeline)
- [ ] `GET /api/admin/pos/dealers` (DealersController@index)
- [ ] `POST /api/admin/pos/dealers` (DealersController@store)
- [ ] `DELETE /api/admin/pos/dealers/{dealer}` (DealersController@destroy)
- [ ] `GET /api/admin/pos/dealers/{dealer}` (DealersController@show)
- [ ] `PUT|PATCH /api/admin/pos/dealers/{dealer}` (DealersController@update)
- [ ] `GET /api/admin/pos/franchises` (FranchiseController@index)
- [ ] `POST /api/admin/pos/franchises` (FranchiseController@store)
- [ ] `DELETE /api/admin/pos/franchises/{franchise}` (FranchiseController@destroy)
- [ ] `GET /api/admin/pos/franchises/{franchise}` (FranchiseController@show)
- [ ] `PUT|PATCH /api/admin/pos/franchises/{franchise}` (FranchiseController@update)
- [ ] `GET /api/admin/pos/partners` (PartnerController@index)
- [ ] `POST /api/admin/pos/partners` (PartnerController@store)
- [ ] `DELETE /api/admin/pos/partners/{partner}` (PartnerController@destroy)
- [ ] `GET /api/admin/pos/partners/{partner}` (PartnerController@show)
- [ ] `PUT|PATCH /api/admin/pos/partners/{partner}` (PartnerController@update)
- [ ] `GET /api/admin/pos/retailers` (RetailersController@index)
- [ ] `POST /api/admin/pos/retailers` (RetailersController@store)
- [ ] `DELETE /api/admin/pos/retailers/{retailer}` (RetailersController@destroy)
- [ ] `GET /api/admin/pos/retailers/{retailer}` (RetailersController@show)
- [ ] `PUT|PATCH /api/admin/pos/retailers/{retailer}` (RetailersController@update)

### Tables (15)

- [ ] `areas`: Pos/Address/Area
- [ ] `cart_items` (storefront (tekzo-api))
- [ ] `carts` (storefront (tekzo-api))
- [ ] `contacts`: Pos/Contact/Contact
- [ ] `countries`: Pos/Country/Country
- [ ] `customer_addresses` (legacy (no migration)): Pos/Address/CustomerAddress
- [ ] `customers`: Customer/Customer
- [ ] `new_districts` (legacy (no migration)): Pos/Address/NewDistrict
- [ ] `offline_customers` (legacy (no migration)): Pos/Partners/OfflineCustomer
- [ ] `partners` (legacy (no migration)): Pos/Partners/Partners
- [ ] `party_mappings`: Pos/PartyMapping/PartyMapping
- [ ] `supplier_tenant`
- [ ] `suppliers`: Pos/Supplier/Supplier
- [ ] `wishlist_items` (storefront (tekzo-api))
- [ ] `wishlists` (storefront (tekzo-api))

### Permissions (48)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `bulk_delete_people` → `contacts:delete`
- [ ] `create_b2b` → `partners:write`
- [ ] `create_customers` → `contacts:write`
- [ ] `create_dealers` → `partners:write`
- [ ] `create_franchises` → `partners:write`
- [ ] `create_partners` → `partners:write`
- [ ] `create_retailers` → `partners:write`
- [ ] `create_suppliers` → `contacts:write`
- [ ] `delete_b2b` → `partners:delete`
- [ ] `delete_customers` → `contacts:delete`
- [ ] `delete_dealers` → `partners:delete`
- [ ] `delete_franchises` → `partners:delete`
- [ ] `delete_online_contacts` → `online_customers:delete`
- [ ] `delete_partners` → `partners:delete`
- [ ] `delete_retailers` → `partners:delete`
- [ ] `delete_suppliers` → `contacts:delete`
- [ ] `update_b2b` → `partners:write`
- [ ] `update_customer_notes` → `contacts:write`
- [ ] `update_customer_price_documents` → `contacts:write`
- [ ] `update_customer_ratings` → `contacts:write`
- [ ] `update_customers` → `contacts:write`
- [ ] `update_dealers` → `partners:write`
- [ ] `update_franchises` → `partners:write`
- [ ] `update_online_contact_price_documents` → `online_customers:write`
- [ ] `update_online_contacts` → `online_customers:write`
- [ ] `update_partners` → `partners:write`
- [ ] `update_retailers` → `partners:write`
- [ ] `update_supplier_notes` → `contacts:write`
- [ ] `update_supplier_price_documents` → `contacts:write`
- [ ] `update_supplier_ratings` → `contacts:write`
- [ ] `update_suppliers` → `contacts:write`
- [ ] `view_b2b` → `partners:read`
- [ ] `view_customer_addresses` → `online_customers:read`
- [ ] `view_customer_elite_histories` → `online_customers:read`
- [ ] `view_customer_orders` → `online_customers:read`
- [ ] `view_customer_reviews` → `online_customers:read`
- [ ] `view_customer_sell_device_requests` → `online_customers:read`
- [ ] `view_customer_shopping_carts` → `online_customers:read`
- [ ] `view_customer_wishlists` → `online_customers:read`
- [ ] `view_customers` → `contacts:read`
- [ ] `view_dealers` → `partners:read`
- [ ] `view_franchises` → `partners:read`
- [ ] `view_online_contacts` → `online_customers:read`
- [ ] `view_partners` → `partners:read`
- [ ] `view_people` → `contacts:read`
- [ ] `view_retailers` → `partners:read`
- [ ] `view_suppliers` → `contacts:read`
- [ ] `view_timeline_people_history` → `contacts:read`

</details>
