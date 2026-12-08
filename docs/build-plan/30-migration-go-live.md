# Step 30: Data migration, frontend switch, go-live

**Status:** ⬜ · **Depends on:** all steps. Write each importer as soon as its step is done, not at the end.

## Goal
Move the real data from Laravel's MySQL into PostgreSQL, prove the numbers match, switch the frontend and every outside integration, and run production safely.

## 1. Import tool (`prisma/legacy-import/`)
`npm run legacy:import -- --step=<name>` reads MySQL with a read-only user (`mysql2`) and writes through Prisma in batches of 1,000.
- `legacy_id_map (entity, legacyId, newId)`: every row keeps its Laravel id, so foreign keys can be resolved and imports re-run without duplicates.
- Each importer lists exactly the tables in its step's parity checklist ([coverage/data.md](coverage/data.md)).

| Order | From (MySQL) | To | Notes |
|---|---|---|---|
| 1 | `tenants`, `tenant_user` | branches (`type` from `is_ecommerce`), user_branches | keep `slug` |
| 2 | `users`, `roles`, `permissions`, `role_user`, `permission_role` | users (`kind` DIRECTOR when `role = 'director'`), roles with permissions renamed through [coverage/permissions.md](coverage/permissions.md) | bcrypt hashes can be copied (`@node-rs/bcrypt` reads `$2y$`); users with several roles: see step 03 decision |
| 3 | `employee_profiles`, `employee_contacts`, `employee_documents`, `employee_departments`, `employee_designations`, `employee_status`, `employee_salaries`, `departments`, `designations`, `employee_statuses`, `work_shifts`, `work_shift_*`, `break_times` | employees, personal, emergency contacts, documents, job history, org units, shifts | |
| 4 | `settings`, `customizations`, `widgets`, `payment_methods`, `templates`, `template_types` | settings (by group), policies, payment methods (with director), email templates | secrets re-encrypted |
| 5 | `media`, `media_folders`, `attachments` | files (objects copied S3 → MinIO, old URL kept) | |
| 6 | `contacts`, `offline_customers`, `partners`, `customers`, `suppliers`, `party_mappings`, `supplier_tenant`, `customer_addresses`, `countries`, `new_districts`, `areas` + live `divisions`, `upazilas`, `unions` | contacts (merged by normalised phone; duplicates reported), addresses, geo | |
| 7 | catalog tables (step 12–13) | catalog | |
| 8 | `stocks`, `product_serials`, `tenant_product_serials`, `sale_product_temps` | **opening stock** per branch (OPENING movements at cut-over cost) + serial units with current status; pending back-orders | full stock history stays readable in the archive |
| 9 | `ledgers`, `transactions`, `advance_credits`, `incomes`, `investments`, `expenses`, categories | **opening journal entry** per branch: receivable/payable/advance per contact, balance per payment method, director balances | ⚠️ owners decide whether to also import the full history (recommended: last 12–24 months as documents) |
| 10 | `sales`, `sale_items`, `sale_returns`, `purchases`, `purchase_returns` (+ items) | documents for the chosen history window, marked `legacy = true` (no new postings) | needed for returns, warranty and reports |
| 11 | online store tables (steps 25–27) | per the step 25 decision | |
| 12 | HR attendance, leave, payroll | last 12 months + leave balances as opening ADJUST rows | |
| 13 | chat (`chat_*`, `teams`) | last 90 days | |

**Not imported** (listed in [coverage/data.md](coverage/data.md)): about 38 live tables that no salamat-pos code uses (`bkash_tokens`, `corporate_orders`, `dealer_prices`, `supports`, …); the empty `entry_jobs`/`job_applications` (step 27); the AI tables; framework tables (`cache`, `jobs`, `failed_jobs`, `migrations`, `personal_access_tokens`).

### From step 17 (purchases)
- `purchases`: one `PurchaseItem` per serial; work out `landedCost` with `landedCosts()` so it adds up to the total. `paidAmount` must not exceed `grandTotal` (checked by the database).

### From step 18 (sales)
- `sales`: `exchange` lines become `TRADE_IN` lines and an `EXCHANGE` purchase; open `sale_product_temps` become `BACKORDER` lines with `pendingSerial`. The database checks that `paidAmount` is at most the total.
- Run step 18's parity replay here: 50 real sales, comparing totals, payment status and profit.

### From step 19 (returns, warranty)
- `claims` become `warranty_requests` (`approved` is `RESOLVED`; put `others` in the message). `product_verifies`: drop upazila and union. `warranty_claims`: link each to its `SaleItem`, at most one per item.

### From step 25 (online orders)
- Orders without their own address take the saved shipping address they point to. Orders past approval link to their sales.
- Customer passwords: check that Laravel's bcrypt hashes work for sign-in. Everyone signs in again; sessions are not moved.
- Fill in the `orders` settings with live gateway and sign-in keys, and choose the payment method each gateway books to. Change the IPN address at SSLCommerz to `/api/webhooks/sslcommerz`.
- `tekzo_website` must call this API before `tekzo-api` is switched off; every box in [coverage/storefront-api.md](coverage/storefront-api.md) must be ticked first.
- Compare the demo delivery charges (70 and 120) with the live ones.

### From step 26 (promotions, used devices)
- Customer levels become elite tiers, or the coupon's `minTierId`. Coupons for named customers have no match: end them first.
- Import points with the order that earned them, so a later return takes them back. `contacts.loyaltyPoints` is their sum.
- Split an imported order's coupon over its lines (`OrderItem.couponDiscount`), or approving it loses the discount.
- Each `pre_owneds` row needs its serial as a unit in stock. Report the ones without one.

### From step 27 (website content)
- `page_blocks` rows become the page's `blocks` tree (by `parent_id`, `position`), through `readBlocks()`. A link it refuses needs fixing by hand.
- `news` of the online store that used "blogs" get its `storefrontId`. FAQs with the same `group_id` become one row with both languages.
- `reviews`: `is_admin_review` is `isStaffEntry`; link the rest to their order item. Keep one per item.
- `blog_post_views` become a count. Images and CVs need the Laravel storage folder.

### From step 28 (couriers, telesales)
- `courier_orders` become `shipments`: `stateOf()` gives the state, phone numbers become E.164, the sale gives the branch. Rows without a consignment id are dropped.
- Fill in the `couriers` settings (switch both sandboxes off) and the `sms` settings. Switch on `guestPhoneCodeRequired` once `tekzo_website` uses the new routes.
- Webhook addresses: `/api/webhooks/couriers/pathao`, `/steadfast` and `/redx?token=…`.
- Customer accounts: `phone_verified_at` is `phoneVerifiedAt`. Area charges move with `areas.shipping_charge`.

### From step 24 (payroll)
- Copy the default payrun type and payrun settings to the `hr` settings. Overtime is on in Laravel's default type and off here. Laravel saves excluded employee statuses but ignores them; here they count.
- Compare one real month with Laravel's payslips; known differences are in step 24, Decisions.
- If salaries are now entered as expenses, stop that when payroll starts, or they count twice.

### From step 23 (leave, assets)
- Laravel subtracts approved leave from `employee_leaves.day`. Add the approved requests back when importing grants, or used leave counts twice.
- Grants in `leave_grants` are unique per employee, type, kind and period start: import Laravel's rows as monthly `ACCRUAL` rows, so the nightly job does not grant them again.
- `asset_assignments` become `ASSIGNED` and `RETURNED` rows in `asset_moves`; give categories a code prefix and keep the old codes.

### From step 20 (reports)
- Run step 20's parity check here: for one real month, the sales, purchases, stock, expense, deposit and withdrawal reports against Laravel's totals per shop. Known differences are in step 20, Decisions.

## 2. Prove it matches: `npm run legacy:verify`
Prints a table and exits non-zero on any unexplained difference:
- stock per branch × variant, and serial counts by status;
- balance per customer, supplier and director; balance per payment method;
- row counts per entity;
- for imported history: monthly sales, purchases, returns, expenses and the profit statistic per branch (step 21 formula).

## 3. Frontend switch
- Generate a typed API client from the OpenAPI document (the `openapi` CI artifact or `npm run openapi:export`, built in step 01) with `openapi-typescript` or `orval`.
- Per screen: new URLs (the parity checklists give old → new), permission names, response wrapper and pagination (`data`, `meta`), `X-Branch-Id` instead of `X-domain`, refresh-token login, `socket.io-client` instead of Laravel Echo, `/api/documents` instead of per-report PDF polling.
- Move screens module by module, and test each one against its step's parity checklist.

## 4. Cut-over weekend
1. Dry run on staging with a fresh production copy, timed, until `legacy:verify` is clean.
2. Announce downtime. Put Laravel in read-only mode (maintenance for writes).
3. Run the final import and `legacy:verify`. Stop if anything is unexplained.
4. Switch DNS / reverse proxy to the new API and frontend.
5. Re-register the outside URLs and test each one: Meta webhook (one URL for WhatsApp, Messenger, Instagram), SSLCommerz IPN, Pathao, Steadfast and RedX webhooks; storefront revalidation (`websiteRefreshSecret` in `PATCH /api/settings/orders` = the website's `REVALIDATION_SECRET`).
6. Smoke test with the owners:
   - a serial sale with care plan and two payments;
   - a return;
   - a purchase that completes a back-order;
   - a transfer;
   - an online order through to approval;
   - a courier booking;
   - a chat reply;
   - a punch-in;
   - a payroll preview.
7. Keep Laravel read-only for 90 days for lookups, then archive the MySQL dump.

**Rollback:** until step 6 is signed off, point DNS back to Laravel (nothing was written there). After sign-off, fix forward.

## 5. Production
| Area | Setup |
|---|---|
| Hosting | ≥ 2 API containers, separate worker containers (BullMQ), PostgreSQL with point-in-time recovery, Redis with persistence, S3/MinIO with versioning, CDN for public images |
| Observability | `ObserveModule`; alerts on 5xx rate, queue backlog, failed webhooks, outbox lag, slow endpoints |
| Data checks | nightly `stock/verify` + trial balance check, emailed to the owners when anything is off |
| Backups | daily full + WAL; a restore test every month |
| Security | HTTPS only, `TRUST_PROXY`, encrypted settings with yearly key rotation, `npm audit` in CI, rate limits on public routes |
| Performance | load-test sale create (p95 < 300 ms) and the dashboard before go-live |

## Done when
- [ ] `legacy:verify` is clean on a production copy.
- [ ] A full staging rehearsal was completed and timed.
- [ ] Every parity checklist in steps 01–29 is complete.
- [ ] Owners signed the go-live checklist.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] Switch every frontend page in [coverage/frontend.md](coverage/frontend.md) from its browser mock to the API, then delete the mock store and its persist key (the frontend's `PERSISTED_STORES` list, 62 stores).
- [ ] Remove the frontend's mock login (`NEXT_PUBLIC_AUTH_MOCK*`) from Vercel; with it on, anyone can open the admin with the mock account.

- [ ] Data rule from Laravel's `app:online-customer` command: every `consumer` contact with an email is an **online** customer. Apply it while migrating contacts (step 11's `isOnline`), so the command does not need porting.
- [ ] ⭐ Decide a retention period for data that grows without bound and holds personal data: audit logs (proposal: 2 years, then archive), chat messages and media (step 29), webhook delivery logs (30 days, step 31), password-reset audit entries. Sessions already keep 90 days.

- [ ] Import rules from step 06: Laravel `employee_contacts` keys `contact_name` / `contact_email` become an emergency contact with no relation; `emergency_*` keys another one; `residential_*` / `permanent_*` keys the PRESENT / PERMANENT addresses (country, district and area ids are dropped, their names kept); NID and TIN are sealed while importing (or by the seed afterwards).
- [ ] Import rules from step 07:
  - **Settings:** `settings` rows with `context = app` go to the `company` group, `tenant` rows to the `branch` group of that branch, and `mail` rows to `email` (the password sealed). Keys are renamed to camelCase (see step 07's Mapping), with these value changes:
    - `date_format` `d-m-Y` becomes `DD-MM-YYYY`;
    - `time_format` `h`/`H` becomes `12h`/`24h`;
    - `number_of_decimal` becomes the number `decimals`.
  - **Images:** media `company_logo` and the like are re-uploaded through the image routes, so they become WebP.
  - **Policies:** `widgets` become `policy_texts` (`type` → `key`, `tenant_id` → `branchId` or `''`).
  - **Payment methods:** `payment_methods.tenant_id` becomes the branch list.
  - **Numbering:** set each `document_sequences.lastValue` to the highest migrated number of its kind (`PS-`, `PP-`…), so new numbers continue from there.
  - Check for keys step 07 does not define: `SELECT DISTINCT name, context FROM settings`.
- [ ] Import rules from step 08:
  - **Media:** each Spatie `media` row becomes a file through `FilesService.importFromUrl(url, { purpose, uploadedById, folderId, altText })`, which copies the object, checks and scans it like an upload, and keeps the old URL in `legacyUrl` (re-running skips URLs already imported). Purpose by `model_type` / `collection_name`: the media library → `MEDIA`; product, blog and pre-owned images → the purposes steps 12, 13, 26 and 27 add; user photos → `EMPLOYEE_PHOTO` through the employee photo route (so they become 512 px WebP). The record that owned the media gets the new `fileId`.
  - **Folders:** `media_folders` become `file_folders` with the same tree; `custom_properties.alt_text` becomes `altText`.
  - **Attachments:** each `attachments` row goes to the `fileId` column of the module that owns it (listed in that module's step); there is no generic table.
  - **Redirects:** serve a 301 from old media URLs to the new link, looked up by `legacyUrl`, for links already shared or indexed.
  - Files the import refuses (type not allowed, malware) are reported, not skipped silently.
- [ ] Import rules from step 05: a Laravel user with several direct work shifts keeps the first as `workShiftId`; `break_times.duration` (text) becomes minutes.
- [ ] Import rules from step 16:
  - Laravel `incomes` become director withdrawals and `investments` director deposits. Skip the rows Laravel made automatically (investments with an `expense_id`, incomes from sales and payments into a director's method): the journal entry of the source document already carries them.
  - `income_categories` and `investment_categories` become `director_branches` (director and shop).

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes

None of its own. This step builds shared pieces used by other steps' routes.
