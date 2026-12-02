# Step 07: Settings, document numbering, payment methods, lookups

**Status:** ⬜ · **Depends on:** 04

## Goal
Company and branch settings, email settings, policy texts, payment methods (cash, bank, bKash… each optionally owned by a director), safe document numbers, and the 47 "pick one" dropdown endpoints.

## Laravel code to read
- `Landlord/Setting/General/SettingController.php` (`settings`, `shop-settings/{tenant?}`, public `app/public/settings`, `GET settings`), `Services/Setting/SettingService.php`, `Repositories/Settings/SettingRepository.php`, `Helpers/General/SettingHelper.php`, `Helpers/Global/SettingHelperHelper.php`
- Model `Setting` (polymorphic: `name, value, settingable_type, settingable_id, context`), `Customization` (`name, value, type`: holds attendance and delivery settings), `Widget` (`name, value, type, tenant_id`: holds **policy texts**, served by `WidgetController` at `landlord/setting/policy-settings`)
- Email: `Landlord/Setting/Email/EmailSettingController.php`, `EmailDeliveryCheckController.php` (`exist-mail-setup`, `send-test-mail` + `Mail/Landlord/Test/TestMail.php`), `Services/Setting/EmailSettingService.php`, `Helpers/Setting/SetEmailConfig.php`, `EmailConfigurationCheckMiddleware`
- Payment methods: `Landlord/Setting/PaymentMethod/PaymentMethodController.php`, models `Tenant/PaymentMethod/PaymentMethod` + `Pos/PaymentMethod/PaymentMethod` (has `director_id`, logo)
- Lookups: `Pos/Selected/SelectedController.php` (+ lookup actions in Brand, Customer, Supplier, ExpenseCategory, OrderConfirmationOption, TelesaleResult, PaymentMethod controllers)
- Numbering: `MAX(invoice_number)+1` with `lockForUpdate` in every service; prefixes such as `SLT-`, `PP-`

## Laravel behaviour to match
1. **Company settings** (`context = app`): name, logo, secondary logo, icon, banner, address, phone, email, currency, and the other keys in `database/seeders/Setting/*` and `config/settings.php`. **Branch settings** (`context = tenant`): the same keys overridden per shop or online store.
2. **Public settings** without login (`app/public/settings`): logo, name and the other non-secret keys the login page needs.
3. **Email settings:** SMTP host, port, user, password, encryption, from address/name; "is mail set up" check; send a test mail. Mail is sent with these DB settings (`SetEmailConfig`).
4. **Policy settings:** named texts (return, warranty, privacy, terms…) stored as widgets; list, create, update.
5. **Payment methods:** name, type, logo, account number, active flag, **director (owner)**, branches. The director link drives how payments are booked (steps 15–16).
6. **Lookups (`selected/*`):** small lists for select boxes, all filtered by the current shop where relevant. The full list is in the checklist below. Examples: `search-product` (by name/SKU/barcode with stock), `search-product-serial`, `sale-search-product`, `purchase-search-product`, `stock-transfer-search-serial`, `nested-categories`, `category-directors/{category}`, `withdrawal/category-directors/{category}`, `ledger-contacts/{contact}`, `{id}/districts/areas`, `sellers` (employees), `directors`.

## NestJS design
```prisma
model Setting {
  id        String       @id @default(uuid())
  scope     SettingScope /// COMPANY or BRANCH
  branchId  String?
  group     String       /// "company", "email", "attendance", "delivery", "leave", "payroll", "storefront"...
  key       String
  value     Json
  isSecret  Boolean      @default(false) /// stored encrypted, never returned
  updatedBy String?
  updatedAt DateTime     @updatedAt
  @@unique([scope, branchId, group, key])
  @@map("settings")
}
model PolicyText { id String @id @default(uuid())  key String @unique /// RETURN, WARRANTY, PRIVACY, TERMS, SHIPPING...
  title String  body String  updatedAt DateTime @updatedAt  @@map("policy_texts") }
model PaymentMethod {
  id         String   @id @default(uuid())
  name       String
  type       PaymentMethodType /// CASH, BANK, MOBILE_WALLET, CARD, GATEWAY, OTHER
  accountNo  String?
  logoFileId String?
  directorId String?  /// owner; see steps 15-16
  isActive   Boolean  @default(true)
  branches   PaymentMethodBranch[]
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
  @@map("payment_methods")
}
model DocumentSequence { branchId String  docType DocumentType  year Int  lastValue Int @default(0)  @@id([branchId, docType, year])  @@map("document_sequences") }
```
- ⭐ **Typed settings:** each group has a Zod schema in code (`settings/definitions/*.ts`) with defaults, so bad values can't be saved and the frontend gets defaults. Laravel's `Setting`, `Customization` and `Widget` stores become one table (policies get their own small table).
- ⭐ **Secrets encrypted** (AES-256-GCM, key from `ENCRYPTION_KEY`): SMTP password, map API keys, courier and gateway credentials. They are returned as `"••••"`.
- ⭐ **Document numbers** from `DocumentSequenceService.next(tx, branchId, docType, date)` (`INSERT … ON CONFLICT DO UPDATE … RETURNING`). Keep Laravel's prefixes so staff recognise them (`SLT-`, `PP-`…); the formats are in each step. Laravel numbered globally, not per branch: ⚠️ Owner decision whether numbers stay global (one sequence with `branchId = null`) or become per branch (`SLT-GUL01-000123`).
- **Mail transport:** `MailTransportService` uses the DB SMTP settings when set, otherwise `.env`.

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET/PATCH /api/settings/:group` | `settings:read`, `settings:write` | `landlord/setting/settings`, `GET settings` |
| `GET/PATCH /api/branches/:id/settings/:group` | same + branch access | `shop-settings/{tenant?}` |
| `GET /api/public/settings` | public | `app/public/settings` |
| `GET/PATCH /api/settings/email`, `GET /api/settings/email/status`, `POST /api/settings/email/test` | `settings:write` | `email-settings` (both copies), `exist-mail-setup`, `send-test-mail` |
| `GET /api/policies`, `PUT /api/policies/:key` | `policies:read`, `policies:write` | `policy-settings` (3 routes) |
| `/api/payment-methods` CRUD | `payment_methods:read`, `payment_methods:write` | `landlord/setting/payment-methods` |
| `GET /api/lookups/:kind?search=&limit=` | signed in; each kind also checks the read permission of its module | `selected/*` |

Lookups are added by the step that owns the data. This step builds the framework plus `branches`, `employees`/`sellers`, `directors`, `payment-methods`, `countries`, `districts`, `areas`. Each later step lists the lookups it must add (see each checklist's `selected/*` rows).

## Tests
- Unit: settings schemas and defaults; secret masking; sequence formatting.
- E2e: 50 parallel `next()` calls → 50 unique numbers; branch settings override company settings; public settings never include secrets; test mail goes through the DB SMTP settings (MailHog in docker compose).

## Done when
- [ ] Every setting key used by Laravel is defined (export them in step 30: `SELECT DISTINCT name, context FROM settings` and `SELECT DISTINCT type, name FROM customizations`).
- [ ] All `selected/*` routes have a lookup kind (some are added in later steps; tick them there).

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] `general/settings/general`: company name, address, phone, email, website, currency, date format, **New** decimal and thousand separators, currency symbol position, tax rate and tax number, brand colour, maintenance mode (the storefront shows a maintenance page; staff can still sign in), logo, icon and banner.
- [ ] `general/settings/hr-attendance` (read by steps 22–24): payrun period (monthly/weekly), payrun basis (hours, daily log, none), overtime on/off, leave year start month, statuses eligible for paid and unpaid leave, punch tolerance minutes, work availability %, geolocation provider (`google`, `mapbox`, `ip`, `none`) and its API keys (secrets: write-only, never returned).
- [ ] `general/settings/notifications`: email gateway key, **New** SMS gateway key (pick a Bangladeshi SMS provider, owner decision), and toggles such as "notify on new shop" and "notify on payrun".
- [ ] **New** `ecommerce/policy/{salamat,tekzo}`: policy texts per storefront. `PolicyText` gets a `storefrontId` (null = shared) and is unique on `(storefrontId, key)`.

- [ ] Document number prefixes: Laravel uses `INV-` (sale), `SLT-` (sale payment), `PP-` (purchase), `PR-` (purchase return), `SR-`/`SRT-` (sale return), `ST-` (stock transfer), `DMG-` (damage), `CT-` (cash transfer), `PMT-` (payment), `EXP-` (expense), `WTH-` (withdrawal), `ADV-`/`SADV-` (customer/supplier advance), `ORD-` (order). The frontend shows `PS-` for sales and `PAY-` for payments and adds `UP-` (unrecorded purchase), `WR-` (warranty request). Keep Laravel's prefixes (migrated records keep their numbers); add `UP-` and `WR-` as new series.

- [x] Started in step 02: the `settings` table (`branchId` is `''` for company settings, never NULL, so the unique index holds), `SettingsService` with typed groups (`src/modules/settings/definitions/`), the `security` group and its routes, `SecretBox` (AES-256-GCM, `ENCRYPTION_KEY`), and the `settings:read` / `settings:write` permissions. This step adds the other groups, branch scope, and the SMTP settings that `MailService.isConfigured()` should read.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (68)

- [ ] `GET /api/admin/email-settings` (EmailSettingController@index)
- [ ] `POST /api/admin/email-settings` (EmailSettingController@update)
- [ ] `GET /api/admin/hrm/support/employees` (SupportController@employees)
- [ ] `GET /api/admin/landlord/setting/email-settings` (EmailSettingController@index)
- [ ] `POST /api/admin/landlord/setting/email-settings` (EmailSettingController@update)
- [ ] `GET /api/admin/landlord/setting/payment-methods` (PaymentMethodController@index)
- [ ] `POST /api/admin/landlord/setting/payment-methods` (PaymentMethodController@store)
- [ ] `DELETE /api/admin/landlord/setting/payment-methods/{payment_method}` (PaymentMethodController@destroy)
- [ ] `GET /api/admin/landlord/setting/payment-methods/{payment_method}` (PaymentMethodController@show)
- [ ] `PUT|PATCH /api/admin/landlord/setting/payment-methods/{payment_method}` (PaymentMethodController@update)
- [ ] `GET /api/admin/landlord/setting/policy-settings` (WidgetController@index)
- [ ] `POST /api/admin/landlord/setting/policy-settings/update` (WidgetController@store)
- [ ] `POST /api/admin/landlord/setting/policy-settings/update/{id}` (WidgetController@update)
- [ ] `GET /api/admin/landlord/setting/settings` (SettingController@index)
- [ ] `POST /api/admin/landlord/setting/settings` (SettingController@update)
- [ ] `GET /api/admin/landlord/setting/shop-settings/{tenant?}` (SettingController@index)
- [ ] `POST /api/admin/landlord/setting/shop-settings/{tenant?}` (SettingController@update)
- [ ] `GET /api/admin/landlord/support/exist-mail-setup` (EmailDeliveryCheckController@isExists)
- [ ] `POST /api/admin/landlord/support/send-test-mail` (EmailDeliveryCheckController@sendTestMail)
- [ ] `GET /api/admin/selected/all-specifications` (SelectedController@allSpecifications)
- [ ] `GET /api/admin/selected/all-specifications/{id}` (SelectedController@getSpecification)
- [ ] `GET /api/admin/selected/attribute-values/{attributeId}` (SelectedController@attributeValue)
- [ ] `GET /api/admin/selected/attributes` (SelectedController@attribute)
- [ ] `GET /api/admin/selected/brands` (BrandController@index)
- [ ] `GET /api/admin/selected/cares` (SelectedController@care)
- [ ] `GET /api/admin/selected/categories` (SelectedController@category)
- [ ] `GET /api/admin/selected/category-directors/{category}` (SelectedController@categoryDirectors)
- [ ] `GET /api/admin/selected/colors` (SelectedController@color)
- [ ] `GET /api/admin/selected/contacts` (SelectedController@contact)
- [ ] `GET /api/admin/selected/countries` (SelectedController@country)
- [ ] `GET /api/admin/selected/customer-levels` (SelectedController@customerLevel)
- [ ] `GET /api/admin/selected/customers` (CustomerController@customerList)
- [ ] `GET /api/admin/selected/directors` (SelectedController@director)
- [ ] `GET /api/admin/selected/districts` (SelectedController@district)
- [ ] `GET /api/admin/selected/ecommerces` (SelectedController@ecommerce)
- [ ] `GET /api/admin/selected/employees` (SelectedController@employee)
- [ ] `GET /api/admin/selected/expense-categories` (ExpenseCategoryController@index)
- [ ] `GET /api/admin/selected/income-categories` (SelectedController@incomeCategory)
- [ ] `GET /api/admin/selected/investment-categories` (SelectedController@investmentCategory)
- [ ] `GET /api/admin/selected/ledger-contacts/{contact}` (SelectedController@ledgerContact)
- [ ] `GET /api/admin/selected/nested-categories` (SelectedController@nestedCategories)
- [ ] `GET /api/admin/selected/order-confirmation-options` (OrderConfirmationOptionController@index)
- [ ] `GET /api/admin/selected/payment-methods` (PaymentMethodController@index)
- [ ] `GET /api/admin/selected/pre-owned-products` (SelectedController@preOwnedProducts)
- [ ] `GET /api/admin/selected/product-lists` (SelectedController@productList)
- [ ] `GET /api/admin/selected/product/variant-serial/{variantId}` (SelectedController@productVariantSerial)
- [ ] `GET /api/admin/selected/products` (SelectedController@product)
- [ ] `GET /api/admin/selected/products-variant` (SelectedController@productVariant)
- [ ] `GET /api/admin/selected/products/variant/attributes/{id}` (SelectedController@productAttribute)
- [ ] `GET /api/admin/selected/purchase-return-search-product` (SelectedController@purchaseReturnSearchProduct)
- [ ] `GET /api/admin/selected/purchase-search-product` (SelectedController@purchaseSearchProduct)
- [ ] `GET /api/admin/selected/sale-return-search-product` (SelectedController@saleReturnSearchProduct)
- [ ] `GET /api/admin/selected/sale-search-product` (SelectedController@saleSearchProduct)
- [ ] `GET /api/admin/selected/search-product` (SelectedController@searchProduct)
- [ ] `GET /api/admin/selected/search-product-serial` (SelectedController@searchProductSerial)
- [ ] `GET /api/admin/selected/sellers` (SelectedController@seller)
- [ ] `GET /api/admin/selected/shops` (SelectedController@shop)
- [ ] `GET /api/admin/selected/specifications` (SelectedController@parentSpecification)
- [ ] `GET /api/admin/selected/stock-transfer-search-serial` (SelectedController@stockTransferSearchSerial)
- [ ] `GET /api/admin/selected/suppliers` (SupplierController@supplierList)
- [ ] `GET /api/admin/selected/telesale-customers` (SelectedController@telesaleCustomer)
- [ ] `GET /api/admin/selected/telesale-results` (TelesaleResultController@index)
- [ ] `GET /api/admin/selected/warehouses` (SelectedController@warehouse)
- [ ] `GET /api/admin/selected/withdrawal/category-directors/{category}` (SelectedController@withdrawalCategoryDirector)
- [ ] `GET /api/admin/selected/{id}/districts/areas` (SelectedController@area)
- [ ] `GET /api/admin/selected/{id}/products/variants` (SelectedController@productSku)
- [ ] `GET /api/admin/settings` (SettingController@index)
- [ ] `GET /api/app/public/settings` (SettingController@index)

### Tables (5)

- [ ] `customizations`: Customization/Customization
- [ ] `features` (legacy (no migration), not in live DB): Landlord/Feature/Feature
- [ ] `payment_methods`: Pos/PaymentMethod/PaymentMethod, Tenant/PaymentMethod/PaymentMethod
- [ ] `settings`: Setting/Setting
- [ ] `widgets`: Pos/Widget/Widget

### Permissions (8)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `create_payment_methods` → `payment_methods:write`
- [ ] `delete_payment_methods` → `payment_methods:delete`
- [ ] `update_payment_methods` → `payment_methods:write`
- [ ] `update_policy_settings` → `policies:write`
- [ ] `update_settings` → `settings:write`
- [ ] `view_payment_methods` → `payment_methods:read`
- [ ] `view_policy_settings` → `policies:read`
- [ ] `view_settings` → `settings:read`

</details>
