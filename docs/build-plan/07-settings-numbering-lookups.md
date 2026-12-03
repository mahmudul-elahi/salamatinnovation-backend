# Step 07: Settings, document numbering, payment methods, lookups

**Status:** ✅ Done (completed 2026-12-03; frontend wiring listed below) · **Depends on:** 04

## Goal
Company and branch settings, email settings, policy texts, payment methods (cash, bank, bKash… each optionally owned by a director), safe document numbers, and the framework for the "pick one" dropdown endpoints.

## What exists
- **Settings** (`src/modules/settings/`):
  - **Typed groups** in `definitions/*.ts`: `company`, `branch`, `email`, `hr`, `notifications`, `security`. Each is a Zod schema with a default for every key.
  - **Reading:** `SettingsService.get(group, { branchId }, tx?)` reads company or branch values, cached in-process for 30 s. A stored value that no longer fits its schema falls back to the default for that key only.
  - **Writing:** PATCH writes only the keys sent. Every change is in the audit log (`Setting`, labelled with the group name, or "GUL-01 settings" for a branch).
  - **Secrets** (`smtpPassword`, map and SMS API keys) are sealed with `SecretBox` and read back as `"••••"`. Sending `"••••"` keeps them.
  - **API docs:** the schemas are generated from the Zod schemas (`settings-openapi.ts`).
  - **Routes:** `GET/PATCH /api/settings/{company,email,hr,notifications,security}` (`settings:read` / `settings:write`).
  - **Images** (logo, secondary logo, icon, banner, share image):
    - `PUT/DELETE /api/settings/company/images/:key` takes a multipart `file`: JPEG, PNG, WebP or SVG, up to 5 MB.
    - Each upload is shrunk and stored as WebP in MinIO, under a new name every time.
    - They are served without login, with a year-long cache and `Cross-Origin-Resource-Policy: cross-origin` (since step 08 as `PUBLIC_IMAGE` files under `GET /api/public/files/…`; the setting value is the file id).
    - Responses carry links; `PUBLIC_API_URL` makes them absolute.
  - **Branch settings:** `GET/PATCH /api/branches/:id/settings` and `PUT/DELETE …/settings/images/:key`, for branches you work in only.
    - The response has the branch's own `values` and the `effective` ones.
    - The name, business email, phone, address and logos fall back to the company's.
  - **Public:** `GET /api/public/settings[?storefront=slug]` without login. It returns the company settings, plus an active online store's effective details.
  - **Email:**
    - `GET /api/settings/email/status` answers `settings`, `environment`, `console` or `none`.
    - `POST /api/settings/email/test` sends at once (not queued), so a wrong host or password is reported. Limited to 5 a minute.
- **Mail:**
  - Mail goes through the SMTP server in the email settings when `smtpHost` and `fromEmail` are set; otherwise through `SMTP_*` from the environment.
  - `MailTransportService` now lives in the global `MailModule` and reuses its connection until the settings change.
  - `MailService.isConfigured()` is async and follows the same rule.
- **Policies** (`src/modules/policies/`, table `policy_texts`):
  - Routes: `GET /api/policies[?storefrontId=]` and `GET/PUT/DELETE /api/policies/:key` (`policies:read` / `policies:write`).
  - A text is either shared (`branchId ''`) or one online store's own; a store shows its own instead of the shared one.
  - Public: `GET /api/public/policies` and `GET /api/public/storefronts/:slug/policies[/:key]`.
- **Payment methods** (`src/modules/payment-methods/`):
  - Routes: `/api/payment-methods` CRUD (`payment_methods:read` / `payment_methods:write`) and `PUT/DELETE /api/payment-methods/:id/logo`.
  - Fields:
    - name (unique);
    - type (`CASH`, `BANK`, `MOBILE_WALLET`, `CARD`, `GATEWAY`, `OTHER`);
    - account number;
    - director (a `DIRECTOR` account);
    - active flag;
    - branches (none means every branch).
  - Cash is listed first. The seed creates "Cash", in production too.
- **Document numbers** (`src/modules/document-sequences/`, table `document_sequences`):
  - `DocumentSequenceService.next(tx, docType)` returns `{ value, number }`.
  - It runs one `INSERT … ON CONFLICT DO UPDATE … RETURNING` inside the caller's transaction.
  - The prefixes are in `document-types.ts`.
- **Lookups** (`src/modules/lookups/`):
  - `GET /api/lookups` lists the kinds.
  - `GET /api/lookups/:kind?search=&limit=&ids=` returns `{ items: [{ id, label, … }] }`, at most 50.
  - A module adds kinds by registering them with the global `LookupRegistry` in `onModuleInit` (see `payment-methods.lookup.ts`).
  - This step's kinds: `branches`, `stores`, `warehouses`, `online-stores`, `employees`, `sellers`, `directors`, `payment-methods`.
- **Permissions added:** `policies:read`, `policies:write`, `payment_methods:read`, `payment_methods:write`.
  - On a fresh seed, the demo Store Manager gets the read ones and the Accountant gets the payment method ones.
  - Existing roles must be given them through `/api/roles`.

## Mapping
| Laravel | NestJS |
|---|---|
| `settings` (`context = app`), `config/settings.php` keys `company_name`, `company_phone`, `company_address`, `company_email`, `company_tax_id`, `company_website`, `language`, `date_format`, `time_format`, `time_zone`, `currency_symbol`, `decimal_separator`, `thousand_separator`, `number_of_decimal`, `currency_position`, 14 theme colours | group `company`: same keys in camelCase (`taxNumber`, `timeZone`, `decimals`, `primaryColor`…); `date_format` `d-m-Y` → `DD-MM-YYYY`, `time_format` `h`/`H` → `12h`/`24h`; plus `currency`, `taxRate`, `maintenanceMode` (frontend) |
| Media `company_logo`, `company_secondary_logo`, `company_icon`, `company_banner`, `share_icon` | `company` image keys `logo`, `secondaryLogo`, `icon`, `banner`, `shareIcon` (WebP in MinIO) |
| `settings` (`context = tenant`): `company_name`, `business_email`, `support_email`, `primary_/secondary_phone_number`, `primary_/secondary_address`, `meta_title`, `meta_description`, `youtube_link_for_home_section`, `facebook/twitter/youtube/linkedin/instagram/tiktok_link`, `location_link`, `company_logo`, `company_icon`, `share_icon` | group `branch`: `displayName`, `businessEmail`, `supportEmail`, `primaryPhone`, `secondaryPhone`, `primaryAddress`, `secondaryAddress`, `metaTitle`, `metaDescription`, `homeVideoLink`, `*Link`, `locationLink`, `logo`, `icon`, `shareIcon` |
| `settings` (`context = mail`): `provider`, `from_name`, `from_email`, `smtp_host`, `smtp_port`, `smtp_username`, `email_password`, `encryption_type` | group `email`: `fromName`, `fromEmail`, `smtpHost`, `smtpPort`, `smtpUsername`, `smtpPassword` (sealed), `encryption` (`tls`, `ssl`, `none`); `provider` dropped (SMTP only) |
| `widgets` (`type`, `value`, `tenant_id`) | `policy_texts` (`key` = type, `body` = value, `branchId` = tenant or `''`) |
| `payment_methods` (`name`, `logo`, `director_id`, `tenant_id`) | `payment_methods` + `payment_method_branches`; `tenant_id` → branches list |
| `MAX(invoice_number) + 1` with `lockForUpdate` | `document_sequences` row per kind |
| `selected/*` | `GET /api/lookups/:kind` |

## Decisions
- ⭐ **Numbers stay company-wide**, as in Laravel: one series per kind of document, not per branch. Migrated numbers continue, because step 30 sets each `lastValue` to the highest migrated number.
  - Numbers have six digits.
  - The prefixes are Laravel's:
    - `PS-` sale;
    - `SR-` sale return;
    - `SRT-` sale return refund;
    - `PP-` purchase;
    - `PR-` purchase return;
    - `CLT-` customer payment;
    - `SLT-` supplier payment;
    - `ADV-` / `SADV-` customer / supplier advance;
    - `ST-` stock transfer;
    - `DMG-` damage;
    - `CT-` cash transfer;
    - `EXP-` expense;
    - `WTH-` withdrawal;
    - `INV-` investment;
    - `ORD-YYYYMMDD-` order.
  - New series: `UP-` unrecorded purchase and `WR-` warranty request.
  - Correction: the plan said `INV-` for sales. Laravel's `Sale` model uses `PS-`; `INV-` is the investment id.
- ⭐ **No gaps, and no waiting on a table scan.** The number is taken inside the document's transaction, so a rolled-back sale gives it back. Call `next()` late in the transaction, because the row stays locked until commit.
- **Settings are read through the caller's transaction** when there is one (`get(group, target, tx)`).
  - A transaction that borrows a second pool connection can, with enough of them running at once, leave no connection free.
  - The 50-parallel-numbers test found this.
- **Images are public files, not presigned links.** Logos appear on the login page and the storefronts, which cache them, and presigned links expire within 7 days. Each upload gets a new random name, so a link can be cached for a year.
- **SVG uploads are drawn into WebP**, so no script in an SVG survives.
- **Policy HTML is stored as sent** (only staff with `policies:write` write it). The storefronts must sanitise it before showing it.
- **Payment methods need no permission to pick** (`GET /lookups/payment-methods`). Listing them with their owners, and managing them, does need one.
- **Lookups check branch access.**
  - `stores`, `branches`, `employees` and `sellers` show only your branches, unless you work in all of them.
  - `warehouses` and `online-stores` show every active one, as in Laravel, because stock can go to any warehouse.
- **The frontend's "email gateway key"** (Settings › Notifications) is replaced by the email settings.
- **The SMS provider is an owner decision**, so `smsProvider` stays free text until one is chosen. Step 10 sends SMS.
- **Fixed in passing:** PATCH on a settings group also wrote the default of every key not sent, because Zod's `partial()` fills in defaults. Changing the idle timeout therefore turned required two-step sign-in off. Only the keys sent are written now.

## Tests
- **Unit tests:**
  - Settings service: only the keys sent are written; per-key fallback; secrets sealed and masked; branch scope; image keys.
  - Every group has defaults and valid secret and image keys; field formats; branch fallbacks; API docs schemas.
  - Mail routing: settings, then environment, then console; none in production.
  - Document number formats and use of the transaction client.
  - Merging shared and per-store policies.
- **E2e** (`test/settings.e2e-spec.ts`, `test/payment-methods-lookups.e2e-spec.ts`):
  - Company PATCH keeps the other keys and refuses bad ones with reasons.
  - A logo upload is served publicly at 1024px with CORP `cross-origin`, then removed again.
  - Public settings with a storefront; branch fallbacks.
  - The SMTP password is never returned or stored in clear; a failing test mail is reported at once.
  - HR settings check employee statuses.
  - Payment methods with a director and branches, Cash first; a cashier picks only methods of their own branch.
  - Policies per storefront, with the shared text as fallback.
  - Lookups: branch limits, unknown kinds, unknown parameters.
  - 50 parallel `next()` calls give 50 consecutive numbers, and a rollback gives its number back.

## Done when
- [ ] Every setting key used by Laravel is defined.
  - Done for every key in the code: `config/settings.php`, and the tenant and mail forms.
  - Step 30 checks the live data (`SELECT DISTINCT name, context FROM settings` and `SELECT DISTINCT type, name FROM customizations`) and adds any stray key.
  - The `customizations` keys (attendance, delivery) come with steps 22–24 and 28.
- [x] All `selected/*` routes have a lookup kind, or are listed in the step that owns their data (see the checklist below).

## Frontend screens (checked 2026-12-02)
_Frontend work: the API for each item is built and tested._
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] `general/settings/general`: wire `GET/PATCH /settings/company` and `PUT /settings/company/images/:key`. Some field names and values differ from the frontend's:
  - `brandColor` becomes `primaryColor`; the tax number is `taxNumber`.
  - `currencyPosition` uses values like `prefix_with_space`.
  - `decimalSeparator` is `.` or `,`; `thousandSeparator` is `,`, `.`, `space` or `none`.
  - `dateFormat` uses values like `DD-MM-YYYY`.
- [ ] `general/settings/hr-attendance`: wire `GET/PATCH /settings/hr`.
  - `payrunPeriod` is `MONTHLY` or `WEEKLY`; `payrunBasis` is `HOURLY`, `DAILY_LOG` or `NONE`.
  - `leaveYearStartMonth` is 1–12; leave eligibility is a list of employee status IDs.
  - `geolocationProvider` picks the provider; the API keys are write-only.
- [ ] `general/settings/notifications`: wire `GET/PATCH /settings/notifications`. The email gateway key field goes away: email lives in Settings › Email (`GET/PATCH /settings/email`), with a "send test" button on `POST /settings/email/test`.
- [ ] Settings › Email screen (**New** in this frontend; Laravel had one): host, port, user, password, encryption and sender; status from `GET /settings/email/status`.
- [ ] `general/settings/store-financials` payment methods table and drawer: wire `/payment-methods`, with the director picker from `GET /lookups/directors` and a logo upload.
- [ ] Shop and online store drawers: their details from `GET/PATCH /branches/:id/settings`.
- [ ] `ecommerce/policy/{salamat,tekzo}`: wire `GET /policies?storefrontId=` and `PUT /policies/:key` with `storefrontId`.
- [ ] Login page and storefronts: logo, name and colours from `GET /public/settings` (`?storefront=tekzo`).
- [ ] Select boxes: wire `GET /lookups/:kind`.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (68)

- [x] `GET /api/admin/email-settings` (EmailSettingController@index) → GET /api/settings/email
- [x] `POST /api/admin/email-settings` (EmailSettingController@update) → PATCH /api/settings/email
- [x] `GET /api/admin/hrm/support/employees` (SupportController@employees) → GET /api/lookups/employees (or sellers)
- [x] `GET /api/admin/landlord/setting/email-settings` (EmailSettingController@index) → GET /api/settings/email
- [x] `POST /api/admin/landlord/setting/email-settings` (EmailSettingController@update) → PATCH /api/settings/email
- [x] `GET /api/admin/landlord/setting/payment-methods` (PaymentMethodController@index) → GET /api/payment-methods
- [x] `POST /api/admin/landlord/setting/payment-methods` (PaymentMethodController@store) → POST /api/payment-methods (logo: PUT /api/payment-methods/:id/logo)
- [x] `DELETE /api/admin/landlord/setting/payment-methods/{payment_method}` (PaymentMethodController@destroy) → DELETE /api/payment-methods/:id
- [x] `GET /api/admin/landlord/setting/payment-methods/{payment_method}` (PaymentMethodController@show) → GET /api/payment-methods/:id
- [x] `PUT|PATCH /api/admin/landlord/setting/payment-methods/{payment_method}` (PaymentMethodController@update) → PATCH /api/payment-methods/:id
- [x] `GET /api/admin/landlord/setting/policy-settings` (WidgetController@index) → GET /api/policies
- [x] `POST /api/admin/landlord/setting/policy-settings/update` (WidgetController@store) → PUT /api/policies/:key
- [x] `POST /api/admin/landlord/setting/policy-settings/update/{id}` (WidgetController@update) → PUT /api/policies/:key
- [x] `GET /api/admin/landlord/setting/settings` (SettingController@index) → GET /api/settings/company
- [x] `POST /api/admin/landlord/setting/settings` (SettingController@update) → PATCH /api/settings/company + PUT /api/settings/company/images/:key
- [x] `GET /api/admin/landlord/setting/shop-settings/{tenant?}` (SettingController@index) → GET /api/branches/:id/settings
- [x] `POST /api/admin/landlord/setting/shop-settings/{tenant?}` (SettingController@update) → PATCH /api/branches/:id/settings + PUT …/settings/images/:key
- [x] `GET /api/admin/landlord/support/exist-mail-setup` (EmailDeliveryCheckController@isExists) → GET /api/settings/email/status
- [x] `POST /api/admin/landlord/support/send-test-mail` (EmailDeliveryCheckController@sendTestMail) → POST /api/settings/email/test
- [x] `GET /api/admin/selected/all-specifications` (SelectedController@allSpecifications) → moved: lookup kind added in step 13
- [x] `GET /api/admin/selected/all-specifications/{id}` (SelectedController@getSpecification) → moved: lookup kind added in step 13
- [x] `GET /api/admin/selected/attribute-values/{attributeId}` (SelectedController@attributeValue) → moved: lookup kind added in step 12
- [x] `GET /api/admin/selected/attributes` (SelectedController@attribute) → moved: lookup kind added in step 12
- [x] `GET /api/admin/selected/brands` (BrandController@index) → moved: lookup kind added in step 12
- [x] `GET /api/admin/selected/cares` (SelectedController@care) → moved: lookup kind added in step 13
- [x] `GET /api/admin/selected/categories` (SelectedController@category) → moved: lookup kind added in step 12
- [x] `GET /api/admin/selected/category-directors/{category}` (SelectedController@categoryDirectors) → moved: lookup kind added in step 16
- [x] `GET /api/admin/selected/colors` (SelectedController@color) → moved: lookup kind added in step 12
- [x] `GET /api/admin/selected/contacts` (SelectedController@contact) → moved: lookup kind added in step 11
- [x] `GET /api/admin/selected/countries` (SelectedController@country) → moved: lookup kind added in step 11
- [x] `GET /api/admin/selected/customer-levels` (SelectedController@customerLevel) → moved: lookup kind added in step 26
- [x] `GET /api/admin/selected/customers` (CustomerController@customerList) → moved: lookup kind added in step 11
- [x] `GET /api/admin/selected/directors` (SelectedController@director) → GET /api/lookups/directors
- [x] `GET /api/admin/selected/districts` (SelectedController@district) → moved: lookup kind added in step 11
- [x] `GET /api/admin/selected/ecommerces` (SelectedController@ecommerce) → GET /api/lookups/online-stores
- [x] `GET /api/admin/selected/employees` (SelectedController@employee) → GET /api/lookups/employees
- [x] `GET /api/admin/selected/expense-categories` (ExpenseCategoryController@index) → moved: lookup kind added in step 16
- [x] `GET /api/admin/selected/income-categories` (SelectedController@incomeCategory) → moved: lookup kind added in step 16
- [x] `GET /api/admin/selected/investment-categories` (SelectedController@investmentCategory) → moved: lookup kind added in step 16
- [x] `GET /api/admin/selected/ledger-contacts/{contact}` (SelectedController@ledgerContact) → moved: lookup kind added in step 15
- [x] `GET /api/admin/selected/nested-categories` (SelectedController@nestedCategories) → moved: lookup kind added in step 12
- [x] `GET /api/admin/selected/order-confirmation-options` (OrderConfirmationOptionController@index) → moved: lookup kind added in step 25
- [x] `GET /api/admin/selected/payment-methods` (PaymentMethodController@index) → GET /api/lookups/payment-methods
- [x] `GET /api/admin/selected/pre-owned-products` (SelectedController@preOwnedProducts) → moved: lookup kind added in step 26
- [x] `GET /api/admin/selected/product-lists` (SelectedController@productList) → moved: lookup kind added in step 12
- [x] `GET /api/admin/selected/product/variant-serial/{variantId}` (SelectedController@productVariantSerial) → moved: lookup kind added in step 14
- [x] `GET /api/admin/selected/products` (SelectedController@product) → moved: lookup kind added in step 12
- [x] `GET /api/admin/selected/products-variant` (SelectedController@productVariant) → moved: lookup kind added in step 12
- [x] `GET /api/admin/selected/products/variant/attributes/{id}` (SelectedController@productAttribute) → moved: lookup kind added in step 12
- [x] `GET /api/admin/selected/purchase-return-search-product` (SelectedController@purchaseReturnSearchProduct) → moved: lookup kind added in step 17
- [x] `GET /api/admin/selected/purchase-search-product` (SelectedController@purchaseSearchProduct) → moved: lookup kind added in step 17
- [x] `GET /api/admin/selected/sale-return-search-product` (SelectedController@saleReturnSearchProduct) → moved: lookup kind added in step 19
- [x] `GET /api/admin/selected/sale-search-product` (SelectedController@saleSearchProduct) → moved: lookup kind added in step 18
- [x] `GET /api/admin/selected/search-product` (SelectedController@searchProduct) → moved: lookup kind added in step 18
- [x] `GET /api/admin/selected/search-product-serial` (SelectedController@searchProductSerial) → moved: lookup kind added in step 14
- [x] `GET /api/admin/selected/sellers` (SelectedController@seller) → GET /api/lookups/sellers
- [x] `GET /api/admin/selected/shops` (SelectedController@shop) → GET /api/lookups/stores
- [x] `GET /api/admin/selected/specifications` (SelectedController@parentSpecification) → moved: lookup kind added in step 13
- [x] `GET /api/admin/selected/stock-transfer-search-serial` (SelectedController@stockTransferSearchSerial) → moved: lookup kind added in step 14
- [x] `GET /api/admin/selected/suppliers` (SupplierController@supplierList) → moved: lookup kind added in step 11
- [x] `GET /api/admin/selected/telesale-customers` (SelectedController@telesaleCustomer) → moved: lookup kind added in step 11
- [x] `GET /api/admin/selected/telesale-results` (TelesaleResultController@index) → moved: lookup kind added in step 28
- [x] `GET /api/admin/selected/warehouses` (SelectedController@warehouse) → GET /api/lookups/warehouses
- [x] `GET /api/admin/selected/withdrawal/category-directors/{category}` (SelectedController@withdrawalCategoryDirector) → moved: lookup kind added in step 16
- [x] `GET /api/admin/selected/{id}/districts/areas` (SelectedController@area) → moved: lookup kind added in step 11
- [x] `GET /api/admin/selected/{id}/products/variants` (SelectedController@productSku) → moved: lookup kind added in step 12
- [x] `GET /api/admin/settings` (SettingController@index) → GET /api/settings/company
- [x] `GET /api/app/public/settings` (SettingController@index) → GET /api/public/settings

### Tables (5)

- [x] `customizations`: Customization/Customization → replaced by `settings` groups; their attendance and delivery keys come with steps 22–24 and 28
- [x] `features` (legacy (no migration), not in live DB): Landlord/Feature/Feature → dropped: legacy, not in the live database
- [x] `payment_methods`: Pos/PaymentMethod/PaymentMethod, Tenant/PaymentMethod/PaymentMethod → `payment_methods` + `payment_method_branches`
- [x] `settings`: Setting/Setting → `settings` (typed groups)
- [x] `widgets`: Pos/Widget/Widget → `policy_texts`

### Permissions (8)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_payment_methods` → `payment_methods:write` → payment_methods:write
- [x] `delete_payment_methods` → `payment_methods:delete` → payment_methods:write (no separate delete permission)
- [x] `update_payment_methods` → `payment_methods:write` → payment_methods:write
- [x] `update_policy_settings` → `policies:write` → policies:write
- [x] `update_settings` → `settings:write` → settings:write
- [x] `view_payment_methods` → `payment_methods:read` → payment_methods:read
- [x] `view_policy_settings` → `policies:read` → policies:read
- [x] `view_settings` → `settings:read` → settings:read

</details>
