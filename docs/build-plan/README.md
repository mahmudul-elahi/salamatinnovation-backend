# Build plan: Salamat POS & ERP on NestJS

This plan rebuilds **every feature of the Laravel app `salamat-pos`** in this NestJS project, either 1:1 or improved, and backs **every screen of the new admin frontend `salamatinnovation-frontend`**, in 33 steps.

## How the plan proves it is complete

The plan was checked against the Laravel code itself, not written from memory:

| Laravel item | Count | Where it is mapped |
|---|---|---|
| API and web routes (`php artisan route:list`) | **846** (844 app + `broadcasting/auth` + `up`) | every route belongs to exactly one step → [coverage/routes.md](coverage/routes.md) |
| Database tables used by the app (migrations + models + raw queries) | **195** | every table belongs to exactly one step → [coverage/data.md](coverage/data.md) |
| Permissions (`PermissionSeeder`) | **558** in 91 groups | every permission has a step and a suggested new name → [coverage/permissions.md](coverage/permissions.md) |
| Jobs, commands, schedules, emails, notifications, events, observers, PDF templates, middleware, helpers, settings keys | all | [coverage/code.md](coverage/code.md) |
| Validation rules (FormRequests in `app/Http/Requests`) | **52** | every class has a step; DTOs copy their rules → [coverage/validation.md](coverage/validation.md) |
| Laravel tests (`tests/`) | **13** files | the cases that hold business rules are listed under "Laravel tests to port" in steps 11, 12, 18 and 25 |
| Frontend admin pages (`salamatinnovation-frontend`, checked 2026-12-02) | 188 pages in 7 domains + auth | every section has a step; features Laravel never had are marked **New** in the step's "Frontend screens" section → [coverage/frontend.md](coverage/frontend.md) |

**Re-scan on 2026-12-02** (Laravel at `c137ba8`): `route:list` now has 850 routes: the 846 above plus 4 framework routes that are not ported (`_boost/browser-logs`, `sanctum/csrf-cookie`, two local `storage/{path}` routes). All 144 tables created by migrations are in the data map, including the newest (`agent_conversations`, sale recipient name/phone). Of 572 classes in `app/`, the 77 not named in a step are FormRequests (now in the validation map), base classes, providers and three console commands (`profit-loss:rebuild` → step 21, `app:online-customer` → a data rule in step 30, `app:michael-japan-shift-command` → not ported).

Each step file ends with a **Laravel parity checklist** generated from the same data: its routes, its tables and its permissions. A step is finished when every box in that checklist is ticked, or the box is marked as replaced or dropped, with the reason written next to it.

## Scope

- **In scope:** everything in `salamat-pos` (admin/POS/ERP backend), and everything the admin frontend shows. The frontend has screens Laravel never had (hero campaign studio, per-storefront SEO, integrations, cash counting at closing, asset depreciation…): steps 31–33 hold the ones that fit no existing step; the rest are listed in each step's "Frontend screens" section.
- **Shared database:** the storefront API (`tekzo/tekzo-api`, 136 routes) reads and writes the same MySQL database. Of the 195 tables salamat-pos uses, **160** are created by its own migrations, **11** by the storefront's migrations (carts, wishlists, reviews, loyalty points, sell-device requests, order payment history…), and **24** have **no migration in either app**. Those 24 come from an older system's database: `orders`, `order_payment_histories`, `variant_prices`, `attributes`, `partners`, `offline_customers`, `careers`… Each table is labelled in [coverage/data.md](coverage/data.md). Steps 25–27 build the admin side of the storefront tables. This backend replaces the storefront API (decided in step 25); its routes are ticked off in [coverage/storefront-api.md](coverage/storefront-api.md).
- **Not ported:** about 38 tables in the live database that no salamat-pos code uses (legacy or storefront-only), plus one-off scripts (`app:michael-japan-shift-command`). See [coverage/data.md](coverage/data.md) § "Live tables not used by salamat-pos" and step 30.

## Steps

| # | Step | Status | Depends on |
|---|---|---|---|
| 01 | [Project foundation](01-foundation.md) | ✅ Done (follow-ups done 2026-12-02) | — |
| 02 | [Authentication](02-authentication.md) | ✅ Done (completed 2026-12-02) | 01 |
| 03 | [Roles, permissions, audit log](03-roles-permissions-audit.md) | ✅ Done (completed 2026-12-03) | 02 |
| 04 | [Branches (Laravel shops, warehouses, online stores)](04-branches.md) | ✅ Done (completed 2026-12-03) | 03 |
| 05 | [Employees and HR setup](05-employees.md) | ✅ Done (completed 2026-12-03) | 04 |
| 06 | [User accounts, profile, employee details](06-user-accounts-employee-profile.md) | ✅ Done (completed 2026-12-03) | 05 |
| 07 | [Settings, document numbering, payment methods, lookups](07-settings-numbering-lookups.md) | ✅ Done (completed 2026-12-03) | 04 |
| 08 | [Files and media library](08-files-media.md) | ✅ Done (completed 2026-12-03) | 07 |
| 09 | [Documents: PDF, Excel, barcodes, background exports](09-documents-pdf-excel-barcode.md) | ✅ Done (completed 2026-12-03) | 08 |
| 10 | [Notifications, realtime, email templates, languages](10-notifications-realtime-templates.md) | ✅ Done (completed 2026-12-03) | 07 |
| 11 | [Contacts and partners](11-contacts-partners.md) | ✅ Done (completed 2026-12-03) | 07, 08 |
| 12 | [Catalog: categories, brands, attributes, products, variants, prices](12-catalog-products-prices.md) | ✅ Done (completed 2026-12-05) | 08 |
| 13 | [Product content: specs, SEO, care, gifts, barcodes](13-product-content.md) | ✅ Done (completed 2026-12-05) | 12, 09 |
| 14 | [Inventory and serials/IMEI](14-inventory-serials.md) | ✅ Done (completed 2026-12-05) | 12 |
| 15 | [Accounting core: ledger, transactions, payments](15-accounting-core.md) | ✅ Done (completed 2026-12-06) | 07, 11 |
| 16 | [Income, expense, investment, directors, cash transfers](16-income-expense-directors.md) | ✅ Done (completed 2026-12-07) | 15 |
| 17 | [Purchases and purchase returns](17-purchases.md) | ✅ Done (completed 2026-12-07) | 14, 15 |
| 18 | [Sales checkout (POS)](18-sales-checkout.md) | ✅ Done (completed 2026-12-07; parity replay in step 30) | 17, 16 |
| 19 | [Sale returns, exchanges, warranty, product verification](19-returns-warranty.md) | ✅ Done (completed 2026-12-07) | 18 |
| 20 | [Reports and statements](20-reports-statements.md) | ✅ Done (completed 2026-12-08; parity check in step 30) | 19 |
| 21 | [Dashboard, daily closing, profit and loss](21-dashboard-closing-profit.md) | ✅ | 20 |
| 22 | [Attendance](22-attendance.md) | ✅ Done (completed 2026-12-08) | 05, 08 |
| 23 | [Leave, holidays, events, announcements, assets](23-leave-holidays-events-assets.md) | ✅ Done (completed 2026-12-08) | 22, 10 |
| 24 | [Payroll and payslips](24-payroll.md) | ✅ Done (completed 2026-12-08) | 23, 16 |
| 25 | [Online orders, online payments, order confirmation](25-online-orders-payments.md) | ✅ Done (completed 2026-12-08) | 18 |
| 26 | [Coupons, offers, loyalty, EMI, pre-owned, sell-device requests](26-promotions-loyalty-preowned.md) | ✅ Done (completed 2026-12-08) | 25 |
| 27 | [Storefront content (CMS), recruitment, search index, cache refresh](27-storefront-content.md) | ✅ Done (completed 2026-12-08) | 12, 08, 25 |
| 28 | [Couriers, fraud check, delivery charges, telesales](28-delivery-telesales.md) | ✅ Done (completed 2026-12-08) | 18, 25 |
| 29 | [Chat inbox (WhatsApp, Messenger, Instagram)](29-chat-inbox.md) | ✅ Done (completed 2026-12-09) | 10, 11 |
| 30 | [Data migration, frontend switch, go-live](30-migration-go-live.md) | 🟡 Import and verify done (2026-12-10); frontend switch and go-live to do | all (31–33 included) |
| 31 | [Integrations hub and developer API](31-integrations-developer-api.md) | ✅ Done (completed 2026-12-09) | 03, 07, 10 |
| 32 | [SEO for both storefronts, sitemap, robots.txt, price ranges](32-seo-storefronts.md) | ✅ Done (completed 2026-12-09) | 04, 12, 13, 27 |
| 33 | [Hero campaign studio (storefront home hero)](33-hero-campaign-studio.md) | ✅ Done (completed 2026-12-09) | 08, 12, 26, 27 |

HR steps 22–24 depend only on step 05, so a second developer can build them in parallel with steps 11–21. Step 27 (CMS) can also run in parallel once step 12 is done. Steps 31–33 come from the frontend, not from Laravel; they are numbered after step 30 only to keep existing links stable, and must be finished before go-live (step 30) because the frontend already has their screens.

## "1:1" and "improved"

- **1:1** means: every Laravel route has a NestJS endpoint that does the same job, with the same business rules and the same data. URLs, names and response shapes may change; the frontend is updated in step 30.
- **Improved** items are marked **⭐ Improvement** in each step. An improvement that changes how users work (for example "no editing after posting") is marked **⚠️ Owner decision**. Until the owners agree to such a change, build the Laravel behaviour.

## Rules every step follows

These are the conventions steps 01–11 already use:

- **Layout:** `src/modules/<feature>/{controllers,services,dto}/`. ESM, so relative imports end in `.js`.
- **Schema:** one file per domain in `prisma/schema/<domain>.prisma`. Enums go in `enums.prisma`. Ids are `String @id @default(uuid())`. Tables use `@@map("snake_case_plural")`. Every table has `createdAt`/`updatedAt`, and models and unusual fields have `///` doc comments.
- **Money and quantities:** `Decimal @db.Decimal(15, 4)` in the DB and `decimal.js` in code. Never use JS `number` for money. The API sends money as strings.
- **Permissions:** add new names only in `src/common/constants/permissions.constants.ts`, as `resource:action`. Routes use `@RequirePermissions()`. The suggested name for each Laravel permission is in [coverage/permissions.md](coverage/permissions.md).
- **Branches:** every branch-owned table has an indexed `branchId`. Reads use `scope.where()`, writes use `scope.require()`, and loaded records are checked with `scope.canAccess()` (return 404 when it fails).
- **Validation:** copy the rules of the Laravel FormRequest behind each endpoint ([coverage/validation.md](coverage/validation.md)) into the DTO; stricter is fine, looser is not.
- **Frontend:** before building a step, read its "Frontend screens" section and the frontend's types for those screens; where the frontend and Laravel disagree (marked ⚠️ **Conflict**), get the owner's decision first.
- **Writes:** do the change inside `prisma.$transaction` and call `audit.record(…, tx)` in the same transaction.
- **Lists:** `PaginationDto` plus `createPaginatedResult`, with sort fields from an allow-list.
- **Settings:** a module's settings are a group in `src/modules/settings/definitions/` (a Zod schema with a default for every key, and `secretKeys` for credentials). Read them with `SettingsService.get(GROUP)`, passing `tx` inside a transaction.
- **Document numbers:** `DocumentSequenceService.next(tx, DocumentType.X)`, late in the transaction that saves the document. Add new kinds to the `DocumentType` enum and `document-types.ts`.
- **Select boxes:** register a lookup kind with `LookupRegistry` in the owning module's `onModuleInit` (see `payment-methods.lookup.ts`); the step lists which `selected/*` routes it replaces.
- **Files:** every stored file goes through `FilesService` (a row in `files` per object) and the record keeps a `fileId` column with a foreign key; there is no generic attachment table. Use `store()` for uploads the API receives (type from the bytes, malware scan, image copies), `storeImage()` for images the app made, and `url(file)` for links (public, or signed for an hour). Add a purpose to `FilePurpose` and `file-rules.ts` for a new kind of file, and to the nightly cleanup if it can be orphaned. Logos: `PublicImagesService.store()` and `url()`. Never serve user files from another route.
- **Documents:** a PDF, Excel or CSV a user downloads is a `DocumentKind` registered with `DocumentKindRegistry` in the owning module's `onModuleInit` (see `employees/employees-list.document.ts`). It gets Zod `params`, its own permission, `prepare()` to save the requester's reach (branches, what they may see) and `generate()`. Big ones go through `POST /api/documents` (queued); one-record documents use `DocumentJobsService.renderNow()` on the owning route. PDFs use `DocumentLayoutService` (letterhead, footer, `table()`, `formatter()` for money and dates), never their own header. Spreadsheet imports use `ExcelImportService` (Zod row schema plus `failureReport()`), and barcodes use `BarcodeService`.
- **Emails:** each email is a `defineEmailTemplate()` definition in the module that sends it (`<module>/mail/*.mail.ts`), listed with `EmailTemplatesModule.forFeature([...])`, and sent with `mail.send(to, await templates.render(DEFINITION, values))`. Never build email HTML by hand: the template gives the layout, escaping, the text part, and the administrator's own version.
- **Notifications and live updates:** tell people about something with `NotificationsService.notify(userIds, …)` or `notifyPermission(permission, …)`, usually from an `@OnEvent` listener so the module that acts doesn't depend on notifications. Push "something changed" to open screens with `RealtimeService.toUsers()` / `toBranch()` (works in the worker too); add the event name to `RealtimeEvent`. Socket messages carry ids and status, never data the person couldn't read from the API.
- **Contacts:** customers and suppliers are rows of `contacts` (one per phone, with roles); store a `contactId` (a document may also keep the name and phone it printed, as a snapshot). Phone fields use `@IsPhone()` (E.164). Places are `countryId`/`districtId`/`areaId` checked with `GeoService.check()`, printed with `GeoService.addressLine()`; an invoice prints `ContactDetailsService.invoiceAddress()`. A module whose records belong to a contact (sales, purchases, returns, payments, orders) registers a `TimelineSource` with `ContactTimelineRegistry`, giving each event its `dueChange` so the running balance adds up.
- **Errors:** throw Nest's HTTP exceptions; give a machine-readable `code` when the client must react (`PHONE_EXISTS`). Extra fields next to a `code` (`existing`, `missing`) reach the client.
- **Background work:** BullMQ queues for jobs (the processor goes in a `<name>-worker.module.ts` imported by `src/workers.module.ts`, so it runs in the worker process), `@nestjs/schedule` + `@OnOneInstance()` for scheduled jobs, and `@nestjs/event-emitter` for side effects inside the app.
- **Retries:** routes that create records use `@IdempotentRoute()`; routes that move money or stock (payments, sales, returns, purchases, transfers) use `@IdempotentRoute({ required: true })`.
- **Tests:** unit specs go in `test/unit/` (mirroring `src/`). Every module gets an e2e spec. Money and stock rules get table-driven unit tests that copy the Laravel results.
- **Docs:** add one README section per module. Keep Swagger decorators complete.
- **Finishing a step:** typecheck, lint, unit and e2e tests pass; migration and seed are committed; README section written; parity checklist complete.
