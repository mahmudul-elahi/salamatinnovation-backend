# Coverage: Laravel routes → steps

Generated from `php artisan route:list` of salamat-pos: **846 routes**, each in exactly one step.
✅ = a NestJS endpoint already does this (steps 01–08; `selected/*` rows of later steps say which step adds their lookup kind). Tick the rest in the step files as they are built.

## Step 01: Project foundation (1)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ✅ | GET | `/up` | `health` | GET /api/health |

## Step 02: Authentication (4)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ✅ | POST | `/api/admin/logout` | `ProfileController@logout` | POST /api/auth/logout |
| ✅ | POST | `/api/auth/confirm-password` | `ConfirmPasswordController@confirmPassword` | POST /api/auth/reset-password |
| ✅ | POST | `/api/auth/forgot-password` | `ForgotPasswordController@forgotPassword` | POST /api/auth/forgot-password (+ verify-otp) |
| ✅ | POST | `/api/auth/login` | `LoginController@login` | POST /api/auth/login |

## Step 03: Roles, permissions, audit log (8)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ✅ | GET | `/api/admin/landlord/roles` | `RoleController@index` | /api/roles |
| ✅ | POST | `/api/admin/landlord/roles` | `RoleController@store` | /api/roles |
| ✅ | DELETE | `/api/admin/landlord/roles/{role}` | `RoleController@destroy` | /api/roles |
| ✅ | GET | `/api/admin/landlord/roles/{role}` | `RoleController@show` | /api/roles |
| ✅ | PUT\|PATCH | `/api/admin/landlord/roles/{role}` | `RoleController@update` | /api/roles |
| ✅ | GET | `/api/admin/landlord/support/permissions` | `RoleController@permission` | GET /api/permissions |
| ✅ | GET | `/api/admin/landlord/support/role-without-users` | `RoleController@roleWithoutUser` | GET /api/roles/:id/member-candidates |
| ✅ | GET | `/api/admin/landlord/support/roles` | `RoleController@index` | GET /api/roles |

## Step 04: Branches (Laravel shops, warehouses, online stores) (12)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ✅ | GET | `/api/admin/landlord/setting/ecommerces` | `EcommerceController@index` | GET /api/branches?type=ONLINE |
| ✅ | POST | `/api/admin/landlord/setting/ecommerces` | `EcommerceController@store` | POST /api/branches (type ONLINE) |
| ✅ | PATCH | `/api/admin/landlord/setting/ecommerces/change-status/{ecommerce}` | `EcommerceController@updateStatus` | PATCH /api/branches/:id { isActive } |
| ✅ | DELETE | `/api/admin/landlord/setting/ecommerces/{ecommerce}` | `EcommerceController@destroy` | replaced by deactivating (PATCH { isActive: false }) |
| ✅ | GET | `/api/admin/landlord/setting/ecommerces/{ecommerce}` | `EcommerceController@show` | GET /api/branches/:id |
| ✅ | PUT\|PATCH | `/api/admin/landlord/setting/ecommerces/{ecommerce}` | `EcommerceController@update` | PATCH /api/branches/:id |
| ✅ | GET | `/api/admin/landlord/setting/shops` | `ShopController@index` | /api/branches |
| ✅ | POST | `/api/admin/landlord/setting/shops` | `ShopController@store` | /api/branches |
| ✅ | PATCH | `/api/admin/landlord/setting/shops/change-status/{shop}` | `ShopController@updateStatus` | /api/branches |
| ✅ | DELETE | `/api/admin/landlord/setting/shops/{shop}` | `ShopController@destroy` | /api/branches |
| ✅ | GET | `/api/admin/landlord/setting/shops/{shop}` | `ShopController@show` | /api/branches |
| ✅ | PUT\|PATCH | `/api/admin/landlord/setting/shops/{shop}` | `ShopController@update` | /api/branches |

## Step 05: Employees and HR setup (30)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ✅ | GET | `/api/admin/hrm/departments` | `DepartmentController@index` | /api/departments |
| ✅ | POST | `/api/admin/hrm/departments` | `DepartmentController@store` | /api/departments |
| ✅ | DELETE | `/api/admin/hrm/departments/{department}` | `DepartmentController@destroy` | /api/departments |
| ✅ | GET | `/api/admin/hrm/departments/{department}` | `DepartmentController@show` | /api/departments |
| ✅ | PUT\|PATCH | `/api/admin/hrm/departments/{department}` | `DepartmentController@update` | /api/departments |
| ✅ | GET | `/api/admin/hrm/designations` | `DesignationController@index` | /api/designations |
| ✅ | POST | `/api/admin/hrm/designations` | `DesignationController@store` | /api/designations |
| ✅ | DELETE | `/api/admin/hrm/designations/{designation}` | `DesignationController@destroy` | /api/designations |
| ✅ | GET | `/api/admin/hrm/designations/{designation}` | `DesignationController@show` | /api/designations |
| ✅ | PUT\|PATCH | `/api/admin/hrm/designations/{designation}` | `DesignationController@update` | /api/designations |
| ✅ | GET | `/api/admin/hrm/employee-statuses` | `EmployeeStatusController@index` | /api/employee-statuses |
| ✅ | POST | `/api/admin/hrm/employee-statuses` | `EmployeeStatusController@store` | /api/employee-statuses |
| ✅ | DELETE | `/api/admin/hrm/employee-statuses/{employee_status}` | `EmployeeStatusController@destroy` | /api/employee-statuses |
| ✅ | GET | `/api/admin/hrm/employee-statuses/{employee_status}` | `EmployeeStatusController@show` | /api/employee-statuses |
| ✅ | PUT\|PATCH | `/api/admin/hrm/employee-statuses/{employee_status}` | `EmployeeStatusController@update` | /api/employee-statuses |
| ✅ | GET | `/api/admin/hrm/employees` | `EmployeeController@index` | /api/employees |
| ✅ | POST | `/api/admin/hrm/employees` | `EmployeeController@store` | /api/employees |
| ✅ | DELETE | `/api/admin/hrm/employees/{employee}` | `EmployeeController@destroy` | /api/employees |
| ✅ | GET | `/api/admin/hrm/employees/{employee}` | `EmployeeController@show` | /api/employees |
| ✅ | PUT\|PATCH | `/api/admin/hrm/employees/{employee}` | `EmployeeController@update` | /api/employees |
| ✅ | POST | `/api/admin/hrm/employees/{employee}/avatar` | `EmployeeDetailController@uploadAvatar` | /api/employees/:id (photo, invite, isActive) |
| ✅ | GET | `/api/admin/hrm/employees/{employee}/profile` | `EmployeeDetailController@profile` | /api/employees/:id (photo, invite, isActive) |
| ✅ | PATCH | `/api/admin/hrm/employees/{employee}/profile` | `EmployeeDetailController@updateProfile` | /api/employees/:id (photo, invite, isActive) |
| ✅ | POST | `/api/admin/hrm/employees/{employee}/resend-email` | `EmployeeController@resendEmail` | /api/employees/:id (photo, invite, isActive) |
| ✅ | PATCH | `/api/admin/hrm/employees/{employee}/toggle-status` | `EmployeeController@toggleStatus` | /api/employees/:id (photo, invite, isActive) |
| ✅ | GET | `/api/admin/hrm/work-shifts` | `WorkShiftController@index` | /api/work-shifts (regular shifts only; see step 05 gaps) |
| ✅ | POST | `/api/admin/hrm/work-shifts` | `WorkShiftController@store` | /api/work-shifts (regular shifts only; see step 05 gaps) |
| ✅ | DELETE | `/api/admin/hrm/work-shifts/{work_shift}` | `WorkShiftController@destroy` | /api/work-shifts (regular shifts only; see step 05 gaps) |
| ✅ | GET | `/api/admin/hrm/work-shifts/{work_shift}` | `WorkShiftController@show` | /api/work-shifts (regular shifts only; see step 05 gaps) |
| ✅ | PUT\|PATCH | `/api/admin/hrm/work-shifts/{work_shift}` | `WorkShiftController@update` | /api/work-shifts (regular shifts only; see step 05 gaps) |

## Step 06: User accounts, profile, employee details (26)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ✅ | POST | `/api/admin/change-avatar` | `ProfileController@avatar` | PUT /api/employees/me/photo |
| ✅ | PATCH | `/api/admin/change-password` | `ProfilePasswordController@password` | POST /api/auth/change-password |
| ✅ | DELETE | `/api/admin/hrm/employee-documents/{document}` | `EmployeeDocumentController@destroy` | DELETE /api/employees/:id/documents/:documentId |
| ✅ | GET | `/api/admin/hrm/employees/{employee}/contacts` | `EmployeeContactController@index` | GET /api/employees/:id/emergency-contacts |
| ✅ | POST | `/api/admin/hrm/employees/{employee}/contacts` | `EmployeeContactController@update` | POST/PATCH/DELETE /api/employees/:id/emergency-contacts |
| ✅ | GET | `/api/admin/hrm/employees/{employee}/contacts/address` | `EmployeeContactController@indexAddress` | GET /api/employees/:id/addresses |
| ✅ | POST | `/api/admin/hrm/employees/{employee}/contacts/address` | `EmployeeContactController@updateAddress` | PUT /api/employees/:id/addresses |
| ✅ | GET | `/api/admin/hrm/employees/{employee}/documents` | `EmployeeDocumentController@index` | GET /api/employees/:id/documents |
| ✅ | POST | `/api/admin/hrm/employees/{employee}/documents` | `EmployeeDocumentController@store` | POST /api/employees/:id/documents |
| ✅ | GET | `/api/admin/hrm/employees/{employee}/job-history` | `EmployeeDetailController@jobHistory` | GET /api/employees/:id/job-history |
| ✅ | POST | `/api/admin/hrm/employees/{employee}/job-history` | `EmployeeDetailController@updateJobHistory` | POST /api/employees/:id/job-history (can back-date) |
| ✅ | POST | `/api/admin/hrm/employees/{user}/make-employee` | `EmployeeController@makeEmployee` | POST /api/users/:id/employee |
| ✅ | POST | `/api/admin/landlord/attach-user-role/{role}` | `DetachUserRoleController@attach` | POST /api/roles/:id/members |
| ✅ | PATCH | `/api/admin/landlord/detach-user-role/{user}` | `DetachUserRoleController@detach` | replaced by PATCH /api/users/:id or POST /api/roles/:id/members: every account must have a role |
| ✅ | POST | `/api/admin/landlord/user-invite` | `UserInviteController@invite` | POST /api/users (emails a set-password link) |
| ✅ | GET | `/api/admin/landlord/users` | `UserController@index` | GET /api/users |
| ✅ | POST | `/api/admin/landlord/users` | `UserController@store` | POST /api/users (invite instead of an admin-set password) |
| ✅ | DELETE | `/api/admin/landlord/users/{user}` | `UserController@destroy` | DELETE /api/users/:id (+ restore) |
| ✅ | GET | `/api/admin/landlord/users/{user}` | `UserController@show` | GET /api/users/:id |
| ✅ | PUT\|PATCH | `/api/admin/landlord/users/{user}` | `UserController@update` | PATCH /api/users/:id |
| ✅ | GET | `/api/admin/profile` | `ProfileController@index` | GET /api/auth/me |
| ✅ | POST | `/api/admin/profile` | `ProfileController@update` | PATCH /api/me |
| ✅ | PATCH | `/api/admin/profile/timezone` | `ProfileController@updateTimezone` | PATCH /api/me/timezone |
| ✅ | GET | `/api/admin/profile/timezones` | `ProfileController@timezones` | GET /api/timezones |
| ✅ | GET | `/api/auth/available-token/{token}` | `UserJoinController@availableToken` | GET /api/auth/set-password/:token |
| ✅ | POST | `/api/auth/user-join` | `UserJoinController@join` | POST /api/auth/reset-password |

## Step 07: Settings, document numbering, payment methods, lookups (68)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ✅ | GET | `/api/admin/email-settings` | `EmailSettingController@index` | GET /api/settings/email |
| ✅ | POST | `/api/admin/email-settings` | `EmailSettingController@update` | PATCH /api/settings/email |
| ✅ | GET | `/api/admin/hrm/support/employees` | `SupportController@employees` | GET /api/lookups/employees (or sellers) |
| ✅ | GET | `/api/admin/landlord/setting/email-settings` | `EmailSettingController@index` | GET /api/settings/email |
| ✅ | POST | `/api/admin/landlord/setting/email-settings` | `EmailSettingController@update` | PATCH /api/settings/email |
| ✅ | GET | `/api/admin/landlord/setting/payment-methods` | `PaymentMethodController@index` | GET /api/payment-methods |
| ✅ | POST | `/api/admin/landlord/setting/payment-methods` | `PaymentMethodController@store` | POST /api/payment-methods (logo: PUT /api/payment-methods/:id/logo) |
| ✅ | DELETE | `/api/admin/landlord/setting/payment-methods/{payment_method}` | `PaymentMethodController@destroy` | DELETE /api/payment-methods/:id |
| ✅ | GET | `/api/admin/landlord/setting/payment-methods/{payment_method}` | `PaymentMethodController@show` | GET /api/payment-methods/:id |
| ✅ | PUT\|PATCH | `/api/admin/landlord/setting/payment-methods/{payment_method}` | `PaymentMethodController@update` | PATCH /api/payment-methods/:id |
| ✅ | GET | `/api/admin/landlord/setting/policy-settings` | `WidgetController@index` | GET /api/policies |
| ✅ | POST | `/api/admin/landlord/setting/policy-settings/update` | `WidgetController@store` | PUT /api/policies/:key |
| ✅ | POST | `/api/admin/landlord/setting/policy-settings/update/{id}` | `WidgetController@update` | PUT /api/policies/:key |
| ✅ | GET | `/api/admin/landlord/setting/settings` | `SettingController@index` | GET /api/settings/company |
| ✅ | POST | `/api/admin/landlord/setting/settings` | `SettingController@update` | PATCH /api/settings/company + PUT /api/settings/company/images/:key |
| ✅ | GET | `/api/admin/landlord/setting/shop-settings/{tenant?}` | `SettingController@index` | GET /api/branches/:id/settings |
| ✅ | POST | `/api/admin/landlord/setting/shop-settings/{tenant?}` | `SettingController@update` | PATCH /api/branches/:id/settings + PUT …/settings/images/:key |
| ✅ | GET | `/api/admin/landlord/support/exist-mail-setup` | `EmailDeliveryCheckController@isExists` | GET /api/settings/email/status |
| ✅ | POST | `/api/admin/landlord/support/send-test-mail` | `EmailDeliveryCheckController@sendTestMail` | POST /api/settings/email/test |
| ✅ | GET | `/api/admin/selected/all-specifications` | `SelectedController@allSpecifications` | moved: lookup kind added in step 13 |
| ✅ | GET | `/api/admin/selected/all-specifications/{id}` | `SelectedController@getSpecification` | moved: lookup kind added in step 13 |
| ✅ | GET | `/api/admin/selected/attribute-values/{attributeId}` | `SelectedController@attributeValue` | moved: lookup kind added in step 12 |
| ✅ | GET | `/api/admin/selected/attributes` | `SelectedController@attribute` | moved: lookup kind added in step 12 |
| ✅ | GET | `/api/admin/selected/brands` | `BrandController@index` | moved: lookup kind added in step 12 |
| ✅ | GET | `/api/admin/selected/cares` | `SelectedController@care` | moved: lookup kind added in step 13 |
| ✅ | GET | `/api/admin/selected/categories` | `SelectedController@category` | moved: lookup kind added in step 12 |
| ✅ | GET | `/api/admin/selected/category-directors/{category}` | `SelectedController@categoryDirectors` | moved: lookup kind added in step 16 |
| ✅ | GET | `/api/admin/selected/colors` | `SelectedController@color` | moved: lookup kind added in step 12 |
| ✅ | GET | `/api/admin/selected/contacts` | `SelectedController@contact` | moved: lookup kind added in step 11 |
| ✅ | GET | `/api/admin/selected/countries` | `SelectedController@country` | moved: lookup kind added in step 11 |
| ✅ | GET | `/api/admin/selected/customer-levels` | `SelectedController@customerLevel` | moved: lookup kind added in step 26 |
| ✅ | GET | `/api/admin/selected/customers` | `CustomerController@customerList` | moved: lookup kind added in step 11 |
| ✅ | GET | `/api/admin/selected/directors` | `SelectedController@director` | GET /api/lookups/directors |
| ✅ | GET | `/api/admin/selected/districts` | `SelectedController@district` | moved: lookup kind added in step 11 |
| ✅ | GET | `/api/admin/selected/ecommerces` | `SelectedController@ecommerce` | GET /api/lookups/online-stores |
| ✅ | GET | `/api/admin/selected/employees` | `SelectedController@employee` | GET /api/lookups/employees |
| ✅ | GET | `/api/admin/selected/expense-categories` | `ExpenseCategoryController@index` | moved: lookup kind added in step 16 |
| ✅ | GET | `/api/admin/selected/income-categories` | `SelectedController@incomeCategory` | moved: lookup kind added in step 16 |
| ✅ | GET | `/api/admin/selected/investment-categories` | `SelectedController@investmentCategory` | moved: lookup kind added in step 16 |
| ✅ | GET | `/api/admin/selected/ledger-contacts/{contact}` | `SelectedController@ledgerContact` | moved: lookup kind added in step 15 |
| ✅ | GET | `/api/admin/selected/nested-categories` | `SelectedController@nestedCategories` | moved: lookup kind added in step 12 |
| ✅ | GET | `/api/admin/selected/order-confirmation-options` | `OrderConfirmationOptionController@index` | moved: lookup kind added in step 25 |
| ✅ | GET | `/api/admin/selected/payment-methods` | `PaymentMethodController@index` | GET /api/lookups/payment-methods |
| ✅ | GET | `/api/admin/selected/pre-owned-products` | `SelectedController@preOwnedProducts` | moved: lookup kind added in step 26 |
| ✅ | GET | `/api/admin/selected/product-lists` | `SelectedController@productList` | moved: lookup kind added in step 12 |
| ✅ | GET | `/api/admin/selected/product/variant-serial/{variantId}` | `SelectedController@productVariantSerial` | moved: lookup kind added in step 14 |
| ✅ | GET | `/api/admin/selected/products` | `SelectedController@product` | moved: lookup kind added in step 12 |
| ✅ | GET | `/api/admin/selected/products-variant` | `SelectedController@productVariant` | moved: lookup kind added in step 12 |
| ✅ | GET | `/api/admin/selected/products/variant/attributes/{id}` | `SelectedController@productAttribute` | moved: lookup kind added in step 12 |
| ✅ | GET | `/api/admin/selected/purchase-return-search-product` | `SelectedController@purchaseReturnSearchProduct` | moved: lookup kind added in step 17 |
| ✅ | GET | `/api/admin/selected/purchase-search-product` | `SelectedController@purchaseSearchProduct` | moved: lookup kind added in step 17 |
| ✅ | GET | `/api/admin/selected/sale-return-search-product` | `SelectedController@saleReturnSearchProduct` | moved: lookup kind added in step 19 |
| ✅ | GET | `/api/admin/selected/sale-search-product` | `SelectedController@saleSearchProduct` | moved: lookup kind added in step 18 |
| ✅ | GET | `/api/admin/selected/search-product` | `SelectedController@searchProduct` | moved: lookup kind added in step 18 |
| ✅ | GET | `/api/admin/selected/search-product-serial` | `SelectedController@searchProductSerial` | moved: lookup kind added in step 14 |
| ✅ | GET | `/api/admin/selected/sellers` | `SelectedController@seller` | GET /api/lookups/sellers |
| ✅ | GET | `/api/admin/selected/shops` | `SelectedController@shop` | GET /api/lookups/stores |
| ✅ | GET | `/api/admin/selected/specifications` | `SelectedController@parentSpecification` | moved: lookup kind added in step 13 |
| ✅ | GET | `/api/admin/selected/stock-transfer-search-serial` | `SelectedController@stockTransferSearchSerial` | moved: lookup kind added in step 14 |
| ✅ | GET | `/api/admin/selected/suppliers` | `SupplierController@supplierList` | moved: lookup kind added in step 11 |
| ✅ | GET | `/api/admin/selected/telesale-customers` | `SelectedController@telesaleCustomer` | moved: lookup kind added in step 11 |
| ✅ | GET | `/api/admin/selected/telesale-results` | `TelesaleResultController@index` | moved: lookup kind added in step 28 |
| ✅ | GET | `/api/admin/selected/warehouses` | `SelectedController@warehouse` | GET /api/lookups/warehouses |
| ✅ | GET | `/api/admin/selected/withdrawal/category-directors/{category}` | `SelectedController@withdrawalCategoryDirector` | moved: lookup kind added in step 16 |
| ✅ | GET | `/api/admin/selected/{id}/districts/areas` | `SelectedController@area` | moved: lookup kind added in step 11 |
| ✅ | GET | `/api/admin/selected/{id}/products/variants` | `SelectedController@productSku` | moved: lookup kind added in step 12 |
| ✅ | GET | `/api/admin/settings` | `SettingController@index` | GET /api/settings/company |
| ✅ | GET | `/api/app/public/settings` | `SettingController@index` | GET /api/public/settings |

## Step 08: Files and media library (8)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ✅ | POST | `/api/admin/ecommerce/folder-create` | `MediaController@folderCreate` | POST /api/file-folders |
| ✅ | GET | `/api/admin/ecommerce/media-folders` | `MediaController@allFolders` | GET /api/file-folders |
| ✅ | GET | `/api/admin/ecommerce/medias` | `MediaController@allMedias` | GET /api/files |
| ✅ | PATCH | `/api/admin/ecommerce/medias/alt-text/{media}` | `MediaController@updateAltText` | PATCH /api/files/:id |
| ✅ | POST | `/api/admin/ecommerce/medias/bulk-delete` | `MediaController@bulkDelete` | POST /api/files/bulk-delete |
| ✅ | DELETE | `/api/admin/ecommerce/medias/{media}` | `MediaController@delete` | DELETE /api/files/:id |
| ✅ | POST | `/api/admin/ecommerce/upload-medias-chunk/{folderId?}` | `MediaController@uploadMediaChunk` | POST /api/files/uploads + PUT + POST /api/files/:id/confirm |
| ✅ | POST | `/api/admin/ecommerce/upload-medias/{folderId?}` | `MediaController@updateMedia` | POST /api/files?folderId= |

## Step 10: Notifications, realtime, email templates, languages (14)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/` | `LandingController@index` |  |
| ⬜ | POST | `/api/admin/broadcasting/auth` | `BroadcastController@authenticate` |  |
| ⬜ | GET | `/api/admin/landlord/email-template-types` | `TemplateController@index` |  |
| ⬜ | POST | `/api/admin/landlord/templates/{template}` | `TemplateController@update` |  |
| ⬜ | GET | `/api/admin/landlord/templates/{typeId}` | `TemplateController@showTemplate` |  |
| ⬜ | GET | `/api/admin/template-types` | `TemplateController@index` |  |
| ⬜ | PATCH | `/api/admin/templates/{template}` | `TemplateController@update` |  |
| ⬜ | GET | `/api/app/notifications` | `NotificationController@index` |  |
| ⬜ | PATCH | `/api/app/notifications/read-all` | `NotificationController@markAllAsRead` |  |
| ⬜ | PATCH | `/api/app/read-notifications/{id}` | `NotificationController@markAsRead` |  |
| ⬜ | GET | `/languages/{locale}` | `LanguageController@index` |  |
| ⬜ | GET | `/login` | `Closure` |  |
| ⬜ | GET | `/register` | `Closure` |  |
| ⬜ | GET | `/{any}` | `Closure` |  |

## Step 11: Contacts and partners (65)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/landlord/contacts` | `ContactController@index` |  |
| ⬜ | POST | `/api/admin/landlord/contacts` | `ContactController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/contacts/{contact}` | `ContactController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/contacts/{contact}` | `ContactController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/contacts/{contact}` | `ContactController@update` |  |
| ⬜ | GET | `/api/admin/landlord/customers` | `CustomerController@index` |  |
| ⬜ | POST | `/api/admin/landlord/customers` | `CustomerController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/customers/{customer}` | `CustomerController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/customers/{customer}` | `CustomerController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/customers/{customer}` | `CustomerController@update` |  |
| ⬜ | PATCH | `/api/admin/landlord/customers/{customer}/note` | `CustomerController@note` |  |
| ⬜ | POST | `/api/admin/landlord/customers/{customer}/price-document` | `CustomerController@priceDocument` |  |
| ⬜ | POST | `/api/admin/landlord/customers/{customer}/price-document-chunk` | `CustomerController@priceDocumentChunk` |  |
| ⬜ | PATCH | `/api/admin/landlord/customers/{customer}/rating` | `CustomerController@rating` |  |
| ⬜ | GET | `/api/admin/landlord/online-contacts` | `OnlineContactController@index` |  |
| ⬜ | POST | `/api/admin/landlord/online-contacts` | `OnlineContactController@store` |  |
| ⬜ | GET | `/api/admin/landlord/online-contacts/{onlineContact}/addresses` | `OnlineContactController@addresses` |  |
| ⬜ | GET | `/api/admin/landlord/online-contacts/{onlineContact}/cart` | `OnlineContactController@cart` |  |
| ⬜ | GET | `/api/admin/landlord/online-contacts/{onlineContact}/elite-histories` | `OnlineContactController@eliteHistories` |  |
| ⬜ | GET | `/api/admin/landlord/online-contacts/{onlineContact}/orders` | `OnlineContactController@orders` |  |
| ⬜ | POST | `/api/admin/landlord/online-contacts/{onlineContact}/price-document` | `OnlineContactController@priceDocument` |  |
| ⬜ | POST | `/api/admin/landlord/online-contacts/{onlineContact}/price-document-chunk` | `OnlineContactController@priceDocumentChunk` |  |
| ⬜ | GET | `/api/admin/landlord/online-contacts/{onlineContact}/reviews` | `OnlineContactController@reviews` |  |
| ⬜ | GET | `/api/admin/landlord/online-contacts/{onlineContact}/sell-device-requests` | `OnlineContactController@sellDeviceRequests` |  |
| ⬜ | GET | `/api/admin/landlord/online-contacts/{onlineContact}/wishlist` | `OnlineContactController@wishlist` |  |
| ⬜ | DELETE | `/api/admin/landlord/online-contacts/{online_contact}` | `OnlineContactController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/online-contacts/{online_contact}` | `OnlineContactController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/online-contacts/{online_contact}` | `OnlineContactController@update` |  |
| ⬜ | GET | `/api/admin/landlord/people` | `PeopleController@index` |  |
| ⬜ | POST | `/api/admin/landlord/people/bulk-delete` | `PeopleController@bulkDelete` |  |
| ⬜ | GET | `/api/admin/landlord/suppliers` | `SupplierController@index` |  |
| ⬜ | POST | `/api/admin/landlord/suppliers` | `SupplierController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/suppliers/{supplier}` | `SupplierController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/suppliers/{supplier}` | `SupplierController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/suppliers/{supplier}` | `SupplierController@update` |  |
| ⬜ | PATCH | `/api/admin/landlord/suppliers/{supplier}/note` | `SupplierController@note` |  |
| ⬜ | POST | `/api/admin/landlord/suppliers/{supplier}/price-document` | `SupplierController@priceDocument` |  |
| ⬜ | POST | `/api/admin/landlord/suppliers/{supplier}/price-document-chunk` | `SupplierController@priceDocumentChunk` |  |
| ⬜ | PATCH | `/api/admin/landlord/suppliers/{supplier}/rating` | `SupplierController@rating` |  |
| ⬜ | GET | `/api/admin/pos/b2b` | `B2bController@index` |  |
| ⬜ | POST | `/api/admin/pos/b2b` | `B2bController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/b2b/{b2b}` | `B2bController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/b2b/{b2b}` | `B2bController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/b2b/{b2b}` | `B2bController@update` |  |
| ⬜ | GET | `/api/admin/pos/contact-history/{contact}/timeline` | `ContactHistoryController@timeline` |  |
| ⬜ | GET | `/api/admin/pos/dealers` | `DealersController@index` |  |
| ⬜ | POST | `/api/admin/pos/dealers` | `DealersController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/dealers/{dealer}` | `DealersController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/dealers/{dealer}` | `DealersController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/dealers/{dealer}` | `DealersController@update` |  |
| ⬜ | GET | `/api/admin/pos/franchises` | `FranchiseController@index` |  |
| ⬜ | POST | `/api/admin/pos/franchises` | `FranchiseController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/franchises/{franchise}` | `FranchiseController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/franchises/{franchise}` | `FranchiseController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/franchises/{franchise}` | `FranchiseController@update` |  |
| ⬜ | GET | `/api/admin/pos/partners` | `PartnerController@index` |  |
| ⬜ | POST | `/api/admin/pos/partners` | `PartnerController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/partners/{partner}` | `PartnerController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/partners/{partner}` | `PartnerController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/partners/{partner}` | `PartnerController@update` |  |
| ⬜ | GET | `/api/admin/pos/retailers` | `RetailersController@index` |  |
| ⬜ | POST | `/api/admin/pos/retailers` | `RetailersController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/retailers/{retailer}` | `RetailersController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/retailers/{retailer}` | `RetailersController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/retailers/{retailer}` | `RetailersController@update` |  |

## Step 12: Catalog: categories, brands, attributes, products, variants, prices (32)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/landlord/attributes` | `AttributeController@index` |  |
| ⬜ | POST | `/api/admin/landlord/attributes` | `AttributeController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/attributes/{attribute}` | `AttributeController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/attributes/{attribute}` | `AttributeController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/attributes/{attribute}` | `AttributeController@update` |  |
| ⬜ | GET | `/api/admin/landlord/brands` | `BrandController@index` |  |
| ⬜ | POST | `/api/admin/landlord/brands` | `BrandController@store` |  |
| ⬜ | POST | `/api/admin/landlord/brands/update-order` | `BrandController@updateOrder` |  |
| ⬜ | DELETE | `/api/admin/landlord/brands/{brand}` | `BrandController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/brands/{brand}` | `BrandController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/brands/{brand}` | `BrandController@update` |  |
| ⬜ | PATCH | `/api/admin/landlord/brands/{brand}/status` | `BrandController@toggleStatus` |  |
| ⬜ | GET | `/api/admin/landlord/categories` | `CategoryController@index` |  |
| ⬜ | POST | `/api/admin/landlord/categories` | `CategoryController@store` |  |
| ⬜ | POST | `/api/admin/landlord/categories/update-order` | `CategoryController@updateOrder` |  |
| ⬜ | DELETE | `/api/admin/landlord/categories/{category}` | `CategoryController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/categories/{category}` | `CategoryController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/categories/{category}` | `CategoryController@update` |  |
| ⬜ | PATCH | `/api/admin/landlord/categories/{category}/status` | `CategoryController@toggleStatus` |  |
| ⬜ | POST | `/api/admin/landlord/product-chinese/{product}` | `ProductController@toggleChinese` |  |
| ⬜ | POST | `/api/admin/landlord/product-ecommerce/{product}` | `ProductController@toggleEcommerce` |  |
| ⬜ | POST | `/api/admin/landlord/product-refurbished/{product}` | `ProductController@toggleRefurbished` |  |
| ⬜ | POST | `/api/admin/landlord/product-status/{product}` | `ProductController@status` |  |
| ⬜ | POST | `/api/admin/landlord/product-unofficial/{product}` | `ProductController@toggleUnofficial` |  |
| ⬜ | POST | `/api/admin/landlord/product-warranty/{product}` | `ProductController@toggleOfficialWarranty` |  |
| ⬜ | GET | `/api/admin/landlord/products` | `ProductController@index` |  |
| ⬜ | POST | `/api/admin/landlord/products` | `ProductController@store` |  |
| ⬜ | GET | `/api/admin/landlord/products/variant-show/{product}` | `ProductController@showVariant` |  |
| ⬜ | POST | `/api/admin/landlord/products/variant-update` | `ProductController@updateVariant` |  |
| ⬜ | DELETE | `/api/admin/landlord/products/{product}` | `ProductController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/products/{product}` | `ProductController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/products/{product}` | `ProductController@update` |  |

## Step 13: Product content: specs, SEO, images, care, gifts, barcodes (38)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/ecommerce/gift-products` | `GiftProductController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/gift-products` | `GiftProductController@store` |  |
| ⬜ | GET | `/api/admin/ecommerce/gift-products-by-pre-owned/{preOwnedId}` | `GiftProductController@getByPreOwned` |  |
| ⬜ | GET | `/api/admin/ecommerce/gift-products-by-product/{productId}` | `GiftProductController@getByProduct` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/gift-products/{giftProduct}/status` | `GiftProductController@statusToggle` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/gift-products/{gift_product}` | `GiftProductController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/gift-products/{gift_product}` | `GiftProductController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/gift-products/{gift_product}` | `GiftProductController@update` |  |
| ⬜ | POST | `/api/admin/landlord/barcode-generated-pdf` | `ProductBarcodeController@barcodeGeneratedPdf` |  |
| ⬜ | GET | `/api/admin/landlord/barcode-generates` | `ProductBarcodeController@generatedBarcode` |  |
| ⬜ | POST | `/api/admin/landlord/barcode-multi-pdf` | `ProductBarcodeController@multiBarcodePdf` |  |
| ⬜ | POST | `/api/admin/landlord/barcode-single-pdf` | `ProductBarcodeController@barcodeSinglePdf` |  |
| ⬜ | PATCH | `/api/admin/landlord/ecommerce/seo/brand/{id}` | `SeoController@brandSeoUpdate` |  |
| ⬜ | PATCH | `/api/admin/landlord/ecommerce/seo/category/{id}` | `SeoController@categorySeoUpdate` |  |
| ⬜ | PATCH | `/api/admin/landlord/ecommerce/seo/product/{id}` | `SeoController@productSeoUpdate` |  |
| ⬜ | GET | `/api/admin/landlord/ecommerce/seo/{model}/{id}` | `SeoController@show` |  |
| ⬜ | POST | `/api/admin/landlord/product-barcode-generate` | `ProductBarcodeController@barcodeGenerate` |  |
| ⬜ | GET | `/api/admin/landlord/product-barcodes` | `ProductBarcodeController@barcodeList` |  |
| ⬜ | POST | `/api/admin/landlord/product-print-barcodes` | `ProductBarcodeController@printBarcode` |  |
| ⬜ | DELETE | `/api/admin/landlord/product/barcodes/{barcode}` | `ProductBarcodeController@destroy` |  |
| ⬜ | POST | `/api/admin/landlord/products/scrape-specs` | `ProductSpecScrapeController@scrape` |  |
| ⬜ | GET | `/api/admin/landlord/products/{product}/care` | `ProductCareController@index` |  |
| ⬜ | POST | `/api/admin/landlord/products/{product}/care` | `ProductCareController@store` |  |
| ⬜ | POST | `/api/admin/landlord/products/{product}/save-specs` | `ProductSpecScrapeController@saveSpecs` |  |
| ⬜ | GET | `/api/admin/landlord/products/{product}/specifications` | `ProductSpecificationController@index` |  |
| ⬜ | POST | `/api/admin/landlord/products/{product}/specifications` | `ProductSpecificationController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/products/{product}/specifications/{specification}` | `ProductSpecificationController@destroy` |  |
| ⬜ | PUT | `/api/admin/landlord/products/{product}/specifications/{specification}` | `ProductSpecificationController@update` |  |
| ⬜ | GET | `/api/admin/landlord/specification-groups` | `SpecificationGroupController@index` |  |
| ⬜ | POST | `/api/admin/landlord/specification-groups` | `SpecificationGroupController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/specification-groups/{specification_group}` | `SpecificationGroupController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/specification-groups/{specification_group}` | `SpecificationGroupController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/specification-groups/{specification_group}` | `SpecificationGroupController@update` |  |
| ⬜ | GET | `/api/admin/pos/cares` | `CareController@index` |  |
| ⬜ | POST | `/api/admin/pos/cares` | `CareController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/cares/{care}` | `CareController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/cares/{care}` | `CareController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/cares/{care}` | `CareController@update` |  |

## Step 14: Inventory and serials/IMEI (15)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/landlord/damage-products` | `DamageProductController@index` |  |
| ⬜ | POST | `/api/admin/landlord/damage-products` | `DamageProductController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/damage-products/{damageProduct}` | `DamageProductController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/damage-products/{damageProduct}` | `DamageProductController@show` |  |
| ⬜ | POST | `/api/admin/landlord/damage-products/{damageProduct}/approve` | `DamageProductController@approve` |  |
| ⬜ | POST | `/api/admin/landlord/damage-products/{damageProduct}/cancel` | `DamageProductController@cancel` |  |
| ⬜ | GET | `/api/admin/landlord/product-serial-history` | `ProductBarcodeController@productSerialHistory` |  |
| ⬜ | GET | `/api/admin/landlord/stock-transfers` | `StockTransferController@index` |  |
| ⬜ | POST | `/api/admin/landlord/stock-transfers` | `StockTransferController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/stock-transfers/{stockTransfer}` | `StockTransferController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/stock-transfers/{stockTransfer}` | `StockTransferController@show` |  |
| ⬜ | POST | `/api/admin/landlord/stock-transfers/{stockTransfer}/approve` | `StockTransferController@approve` |  |
| ⬜ | POST | `/api/admin/landlord/stock-transfers/{stockTransfer}/cancel` | `StockTransferController@cancel` |  |
| ⬜ | GET | `/api/admin/pos/product-stock-calculations` | `PurchasesStockController@stockCalculation` |  |
| ⬜ | GET | `/api/admin/pos/purchase-stocks` | `PurchasesStockController@purchaseStock` |  |

## Step 15: Accounting core: ledger, transactions, payments, advances (15)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/landlord/credit-vouchers/{ledger}` | `PaymentHistoryController@creditVoucher` |  |
| ⬜ | POST | `/api/admin/landlord/customers-payment` | `CustomerPaymentController@store` |  |
| ⬜ | GET | `/api/admin/landlord/debit-vouchers/{ledger}` | `PaymentHistoryController@debitVoucher` |  |
| ⬜ | GET | `/api/admin/landlord/payment-history` | `PaymentHistoryController@index` |  |
| ⬜ | DELETE | `/api/admin/landlord/payment-history/{ledgerId}` | `PaymentHistoryController@delete` |  |
| ⬜ | GET | `/api/admin/landlord/payments` | `CustomerPaymentController@index` |  |
| ⬜ | GET | `/api/admin/pos/customer-ledger-reports-download/{contactId}` | `CustomerReportDownloadController@download` |  |
| ⬜ | GET | `/api/admin/pos/customer-ledger-reports/{contactId}` | `CustomerReportController@ledgerReport` |  |
| ⬜ | DELETE | `/api/admin/pos/ledger-reports/{ledgerId}` | `CustomerReportController@delete` |  |
| ⬜ | GET | `/api/admin/pos/ledgers` | `CustomerReportController@index` |  |
| ⬜ | GET | `/api/admin/pos/payables` | `DailyPayReceivableController@payAble` |  |
| ⬜ | GET | `/api/admin/pos/receivables` | `DailyPayReceivableController@receivedAble` |  |
| ⬜ | GET | `/api/admin/pos/supplier-ledger-reports-download/{id}` | `SupplierReportDownloadController@download` |  |
| ⬜ | GET | `/api/admin/pos/supplier-ledger-reports/{id}` | `SupplierReportController@supplierLedgerDetail` |  |
| ⬜ | GET | `/api/admin/pos/transactions` | `StatementController@transaction` |  |

## Step 16: Income, expense, investment, directors, cash transfers (54)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | POST | `/api/admin/landlord/advance-credit/store` | `AdvanceCreditController@store` |  |
| ⬜ | GET | `/api/admin/landlord/cash-transfers` | `CashTransferController@index` |  |
| ⬜ | POST | `/api/admin/landlord/cash-transfers` | `CashTransferController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/cash-transfers/{cashTransfer}` | `CashTransferController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/cash-transfers/{cashTransfer}` | `CashTransferController@show` |  |
| ⬜ | POST | `/api/admin/landlord/cash-transfers/{cashTransfer}/approve` | `CashTransferController@approve` |  |
| ⬜ | POST | `/api/admin/landlord/cash-transfers/{cashTransfer}/cancel` | `CashTransferController@cancel` |  |
| ⬜ | DELETE | `/api/admin/landlord/director-profile-pdf-cleanup/{token}` | `DirectorController@pdfCleanup` |  |
| ⬜ | GET | `/api/admin/landlord/director-profile-pdf-status/{token}` | `DirectorController@pdfStatus` |  |
| ⬜ | GET | `/api/admin/landlord/directors` | `DirectorController@index` |  |
| ⬜ | POST | `/api/admin/landlord/directors` | `DirectorController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/directors/{director}` | `DirectorController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/directors/{director}` | `DirectorController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/directors/{director}` | `DirectorController@update` |  |
| ⬜ | GET | `/api/admin/landlord/directors/{director}/deposits` | `DirectorController@deposit` |  |
| ⬜ | POST | `/api/admin/landlord/directors/{director}/profile-pdf` | `DirectorController@generatePdf` |  |
| ⬜ | GET | `/api/admin/landlord/directors/{director}/shop-balances` | `DirectorController@shopBalances` |  |
| ⬜ | POST | `/api/admin/landlord/directors/{director}/shop-balances/{tenant}/profile-pdf` | `DirectorController@generateShopPdf` |  |
| ⬜ | GET | `/api/admin/landlord/directors/{director}/statistics` | `DirectorController@statistics` |  |
| ⬜ | GET | `/api/admin/landlord/directors/{director}/withdrawals` | `DirectorController@withdrawals` |  |
| ⬜ | GET | `/api/admin/pos/expense-categories` | `ExpenseCategoryController@index` |  |
| ⬜ | POST | `/api/admin/pos/expense-categories` | `ExpenseCategoryController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/expense-categories/{expense_category}` | `ExpenseCategoryController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/expense-categories/{expense_category}` | `ExpenseCategoryController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/expense-categories/{expense_category}` | `ExpenseCategoryController@update` |  |
| ⬜ | POST | `/api/admin/pos/expense-payment/{expense}` | `PurchasePaymentController@expensePayment` |  |
| ⬜ | GET | `/api/admin/pos/expense-transactions` | `TransactionController@expenseTransaction` |  |
| ⬜ | GET | `/api/admin/pos/expenses` | `ExpenseController@index` |  |
| ⬜ | POST | `/api/admin/pos/expenses` | `ExpenseController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/expenses/{expense}` | `ExpenseController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/expenses/{expense}` | `ExpenseController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/expenses/{expense}` | `ExpenseController@update` |  |
| ⬜ | GET | `/api/admin/pos/expenses/{expense}/voucher` | `ExpenseController@voucherData` |  |
| ⬜ | GET | `/api/admin/pos/income-categories` | `IncomeCategoryController@index` |  |
| ⬜ | POST | `/api/admin/pos/income-categories` | `IncomeCategoryController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/income-categories/{income_category}` | `IncomeCategoryController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/income-categories/{income_category}` | `IncomeCategoryController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/income-categories/{income_category}` | `IncomeCategoryController@update` |  |
| ⬜ | POST | `/api/admin/pos/income-payment/{income}` | `PurchasePaymentController@incomePayment` |  |
| ⬜ | GET | `/api/admin/pos/incomes` | `IncomeController@index` |  |
| ⬜ | POST | `/api/admin/pos/incomes` | `IncomeController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/incomes/{income}` | `IncomeController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/incomes/{income}` | `IncomeController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/incomes/{income}` | `IncomeController@update` |  |
| ⬜ | GET | `/api/admin/pos/investment-categories` | `InvestmentCategoryController@index` |  |
| ⬜ | POST | `/api/admin/pos/investment-categories` | `InvestmentCategoryController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/investment-categories/{investment_category}` | `InvestmentCategoryController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/investment-categories/{investment_category}` | `InvestmentCategoryController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/investment-categories/{investment_category}` | `InvestmentCategoryController@update` |  |
| ⬜ | GET | `/api/admin/pos/investments` | `InvestmentController@index` |  |
| ⬜ | POST | `/api/admin/pos/investments` | `InvestmentController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/investments/{investment}` | `InvestmentController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/investments/{investment}` | `InvestmentController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/investments/{investment}` | `InvestmentController@update` |  |

## Step 17: Purchases and purchase returns (19)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | POST | `/api/admin/landlord/supplier-payment-send` | `CustomerPaymentController@supplierPaymentSend` |  |
| ⬜ | GET | `/api/admin/pos/purchase-invoice-data/{purchase}` | `PurchaseDownloadController@invoiceData` |  |
| ⬜ | POST | `/api/admin/pos/purchase-payment/{purchase}` | `PurchasePaymentController@payment` |  |
| ⬜ | GET | `/api/admin/pos/purchase-return-invoice-data/{purchaseReturn}` | `PurchaseReturnDownloadController@invoiceData` |  |
| ⬜ | POST | `/api/admin/pos/purchase-return-payment/{purchaseReturn}` | `PurchasePaymentController@purchaseReturnPayment` |  |
| ⬜ | GET | `/api/admin/pos/purchase-return-transactions` | `TransactionController@purchaseReturnTransaction` |  |
| ⬜ | DELETE | `/api/admin/pos/purchase-return-transactions/{purchaseReturn}` | `PurchaseReturnController@transactionDelete` |  |
| ⬜ | GET | `/api/admin/pos/purchase-returns` | `PurchaseReturnController@index` |  |
| ⬜ | POST | `/api/admin/pos/purchase-returns` | `PurchaseReturnController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/purchase-returns/{purchase_return}` | `PurchaseReturnController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/purchase-returns/{purchase_return}` | `PurchaseReturnController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/purchase-returns/{purchase_return}` | `PurchaseReturnController@update` |  |
| ⬜ | GET | `/api/admin/pos/purchase-transactions` | `TransactionController@purchaseTransaction` |  |
| ⬜ | GET | `/api/admin/pos/purchases` | `PurchaseController@index` |  |
| ⬜ | POST | `/api/admin/pos/purchases` | `PurchaseController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/purchases/{purchase}` | `PurchaseController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/purchases/{purchase}` | `PurchaseController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/purchases/{purchase}` | `PurchaseController@update` |  |
| ⬜ | GET | `/api/admin/pos/purchases/{purchase}/transactions` | `PurchaseTransactionController@index` |  |

## Step 18: Sales checkout (POS) (9)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/pos/sale-invoice-data/{sale}` | `SaleDownloadController@invoiceData` |  |
| ⬜ | POST | `/api/admin/pos/sale-payment/{sale}` | `PurchasePaymentController@salePayment` |  |
| ⬜ | GET | `/api/admin/pos/sale-transactions` | `TransactionController@saleTransaction` |  |
| ⬜ | GET | `/api/admin/pos/sales` | `SaleController@index` |  |
| ⬜ | POST | `/api/admin/pos/sales` | `SaleController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/sales/{sale}` | `SaleController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/sales/{sale}` | `SaleController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/sales/{sale}` | `SaleController@update` |  |
| ⬜ | PATCH | `/api/admin/pos/sales/{sale}/update-seller` | `SaleController@updateSeller` |  |

## Step 19: Sale returns, exchanges, warranty, product verification (23)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/ecommerce/product-verifies` | `ProductVerifyController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/product-verifies` | `ProductVerifyController@store` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/product-verifies/{productVerify}/{action}` | `ProductVerifyController@productVerifyStatus` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/product-verifies/{product_verify}` | `ProductVerifyController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/product-verifies/{product_verify}` | `ProductVerifyController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/product-verifies/{product_verify}` | `ProductVerifyController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/warranties` | `WarrantyController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/warranties` | `WarrantyController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/warranties/{warranty}` | `WarrantyController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/warranties/{warranty}` | `WarrantyController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/warranties/{warranty}` | `WarrantyController@update` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/warranties/{warranty}/{action}` | `WarrantyController@warrantyStatus` |  |
| ⬜ | GET | `/api/admin/ecommerce/warranty-claims` | `WarrantyClaimController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/warranty-claims` | `WarrantyClaimController@store` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/warranty-claims/{warrantyClaim}/{action}` | `WarrantyClaimController@warrantyClaimStatus` |  |
| ⬜ | GET | `/api/admin/pos/sale-return-invoice-data/{saleReturn}` | `SaleReturnDownloadController@invoiceData` |  |
| ⬜ | POST | `/api/admin/pos/sale-return-payment/{saleReturn}` | `PurchasePaymentController@saleReturnPayment` |  |
| ⬜ | GET | `/api/admin/pos/sale-return-transactions` | `TransactionController@saleReturnTransaction` |  |
| ⬜ | GET | `/api/admin/pos/sale-returns` | `SaleReturnController@index` |  |
| ⬜ | POST | `/api/admin/pos/sale-returns` | `SaleReturnController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/sale-returns/{sale_return}` | `SaleReturnController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/sale-returns/{sale_return}` | `SaleReturnController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/sale-returns/{sale_return}` | `SaleReturnController@update` |  |

## Step 20: Reports and statements (53)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/pos/brand-sale-reports` | `BrandSaleReportController@index` |  |
| ⬜ | POST | `/api/admin/pos/cash-transfer-report-pdf` | `CashTransferReportController@pdf` |  |
| ⬜ | GET | `/api/admin/pos/cash-transfer-reports` | `CashTransferReportController@index` |  |
| ⬜ | GET | `/api/admin/pos/category-sale-reports` | `CategorySaleReportController@index` |  |
| ⬜ | POST | `/api/admin/pos/damage-product-report-pdf` | `DamageProductReportController@pdf` |  |
| ⬜ | GET | `/api/admin/pos/damage-product-reports` | `DamageProductReportController@index` |  |
| ⬜ | POST | `/api/admin/pos/deposit-report-pdf` | `DepositReportController@depositReportPdf` |  |
| ⬜ | GET | `/api/admin/pos/deposit-reports` | `DepositReportController@index` |  |
| ⬜ | POST | `/api/admin/pos/deposit-statement-pdf` | `DepositStatementController@depositStatementPdf` |  |
| ⬜ | GET | `/api/admin/pos/deposit-statements` | `DepositStatementController@index` |  |
| ⬜ | POST | `/api/admin/pos/expense-report-pdf` | `ExpenseReportController@expenseReportPdf` |  |
| ⬜ | DELETE | `/api/admin/pos/expense-report-pdf-cleanup/{token}` | `ExpenseReportController@expenseReportPdfCleanup` |  |
| ⬜ | GET | `/api/admin/pos/expense-report-pdf-status/{token}` | `ExpenseReportController@expenseReportPdfStatus` |  |
| ⬜ | GET | `/api/admin/pos/expense-reports` | `ExpenseReportController@index` |  |
| ⬜ | POST | `/api/admin/pos/expense-statement-pdf` | `ExpenseStatementController@expenseStatementPdf` |  |
| ⬜ | GET | `/api/admin/pos/expense-statements` | `ExpenseStatementController@index` |  |
| ⬜ | POST | `/api/admin/pos/purchase-report-pdf` | `PurchaseReportController@purchaseReportPdf` |  |
| ⬜ | GET | `/api/admin/pos/purchase-reports` | `PurchaseReportController@index` |  |
| ⬜ | POST | `/api/admin/pos/purchase-return-report-pdf` | `PurchaseReturnReportController@purchaseReturnReportPdf` |  |
| ⬜ | GET | `/api/admin/pos/purchase-return-reports` | `PurchaseReturnReportController@index` |  |
| ⬜ | POST | `/api/admin/pos/purchase-return-statement-pdf` | `PurchaseReturnStatementController@purchaseReturnStatementPdf` |  |
| ⬜ | GET | `/api/admin/pos/purchase-return-statements` | `PurchaseReturnStatementController@index` |  |
| ⬜ | POST | `/api/admin/pos/purchase-statement-pdf` | `PurchaseStatementController@purchaseStatementPdf` |  |
| ⬜ | GET | `/api/admin/pos/purchase-statements` | `PurchaseStatementController@index` |  |
| ⬜ | GET | `/api/admin/pos/sale-by-product-reports` | `StockReportController@saleByProduct` |  |
| ⬜ | POST | `/api/admin/pos/sale-report-pdf` | `SalesReportController@saleReportPdf` |  |
| ⬜ | GET | `/api/admin/pos/sale-reports` | `SalesReportController@index` |  |
| ⬜ | POST | `/api/admin/pos/sale-return-report-pdf` | `SaleReturnReportController@saleReturnReportPdf` |  |
| ⬜ | GET | `/api/admin/pos/sale-return-reports` | `SaleReturnReportController@index` |  |
| ⬜ | POST | `/api/admin/pos/sale-return-statement-pdf` | `SaleReturnStatementController@saleReturnStatementPdf` |  |
| ⬜ | GET | `/api/admin/pos/sale-return-statements` | `SaleReturnStatementController@index` |  |
| ⬜ | POST | `/api/admin/pos/sale-statement-pdf` | `SaleStatementController@saleStatementPdf` |  |
| ⬜ | GET | `/api/admin/pos/sale-statements` | `SaleStatementController@index` |  |
| ⬜ | POST | `/api/admin/pos/stock-report-pdf` | `StatementPDFController@stockReportPdf` |  |
| ⬜ | DELETE | `/api/admin/pos/stock-report-pdf-cleanup/{token}` | `StatementPDFController@stockReportPdfCleanup` |  |
| ⬜ | GET | `/api/admin/pos/stock-report-pdf-status/{token}` | `StatementPDFController@stockReportPdfStatus` |  |
| ⬜ | GET | `/api/admin/pos/stock-reports` | `StockReportController@index` |  |
| ⬜ | POST | `/api/admin/pos/stock-statement-pdf` | `StatementPDFController@stockStatementPdf` |  |
| ⬜ | DELETE | `/api/admin/pos/stock-statement-pdf-cleanup/{token}` | `StatementPDFController@stockStatementPdfCleanup` |  |
| ⬜ | GET | `/api/admin/pos/stock-statement-pdf-status/{token}` | `StatementPDFController@stockStatementPdfStatus` |  |
| ⬜ | POST | `/api/admin/pos/stock-transfer-report-pdf` | `StockTransferReportController@pdf` |  |
| ⬜ | GET | `/api/admin/pos/stock-transfer-reports` | `StockTransferReportController@index` |  |
| ⬜ | GET | `/api/admin/pos/supplier-purchase-reports/{id}` | `SupplierReportController@supplierPurchases` |  |
| ⬜ | GET | `/api/admin/pos/supplier-purchase-return-reports/{id}` | `SupplierReportController@supplierPurchaseReturns` |  |
| ⬜ | GET | `/api/admin/pos/supplier-purchase-return-transaction-reports/{id}` | `SupplierReportController@purchaseReturnTransactionBySupplier` |  |
| ⬜ | GET | `/api/admin/pos/supplier-purchase-transaction-reports/{id}` | `SupplierReportController@purchaseTransactionBySupplier` |  |
| ⬜ | GET | `/api/admin/pos/supplier-reports` | `SupplierReportController@index` |  |
| ⬜ | GET | `/api/admin/pos/supplier-reports/{id}` | `SupplierReportController@supplierDetails` |  |
| ⬜ | POST | `/api/admin/pos/transaction-report-pdf` | `StatementController@transactionStatementPdf` |  |
| ⬜ | POST | `/api/admin/pos/withdrawal-report-pdf` | `WithdrawalReportController@withdrawalReportPdf` |  |
| ⬜ | GET | `/api/admin/pos/withdrawal-reports` | `WithdrawalReportController@index` |  |
| ⬜ | POST | `/api/admin/pos/withdrawal-statement-pdf` | `WithdrawalStatementController@withdrawalStatementPdf` |  |
| ⬜ | GET | `/api/admin/pos/withdrawal-statements` | `WithdrawalStatementController@index` |  |

## Step 21: Dashboard, daily closing, profit and loss (19)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/pos/balance-sheets` | `DailyPayReceivableController@contactBalanceSheet` |  |
| ⬜ | GET | `/api/admin/pos/closing-statements` | `StatementController@index` |  |
| ⬜ | GET | `/api/admin/pos/daily-closing-balance` | `DailyClosingController@todayClosingBalance` |  |
| ⬜ | GET | `/api/admin/pos/daily-closing-balance-download` | `DailyClosingController@todayClosingBalanceDownload` |  |
| ⬜ | GET | `/api/admin/pos/daily-closing-pdf-download` | `DailyClosingController@downloadPdf` |  |
| ⬜ | GET | `/api/admin/pos/daily-closing-profit-loss` | `ProfitLossController@todayIndex` |  |
| ⬜ | POST | `/api/admin/pos/daily-closing-profit-loss-pdf` | `ProfitLossController@generateTodayPdf` |  |
| ⬜ | GET | `/api/admin/pos/daily-closings` | `DailyClosingController@index` |  |
| ⬜ | GET | `/api/admin/pos/dashboard/payment-sent-and-received/{range_type?}` | `DashboardController@paymentSentAndReceived` |  |
| ⬜ | GET | `/api/admin/pos/dashboard/purchase-sale-and-return-overviews/{range_type?}` | `DashboardController@purchaseSaleAndReturnOverview` |  |
| ⬜ | GET | `/api/admin/pos/dashboard/purchases-and-sales/{range_type?}` | `DashboardController@purchasesAndSales` |  |
| ⬜ | GET | `/api/admin/pos/dashboard/statistics` | `DashboardController@statistic` |  |
| ⬜ | GET | `/api/admin/pos/dashboard/top-sell-customers` | `DashboardController@topSellCustomer` |  |
| ⬜ | GET | `/api/admin/pos/dashboard/top-sell-products` | `DashboardController@topSellProduct` |  |
| ⬜ | POST | `/api/admin/pos/profit-loss-pdf` | `ProfitLossController@generatePdf` |  |
| ⬜ | DELETE | `/api/admin/pos/profit-loss-pdf-cleanup/{token}` | `ProfitLossController@pdfCleanup` |  |
| ⬜ | GET | `/api/admin/pos/profit-loss-pdf-status/{token}` | `ProfitLossController@pdfStatus` |  |
| ⬜ | GET | `/api/admin/pos/profit-loss-reports` | `ProfitLossController@index` |  |
| ⬜ | GET | `/api/admin/pos/profit-loss-statistic/{range_type?}` | `ProfitLossController@statistic` |  |

## Step 22: Attendance (29)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/hrm/attendance-requests` | `AttendanceRequestController@index` |  |
| ⬜ | POST | `/api/admin/hrm/attendance-requests` | `AttendanceRequestController@store` |  |
| ⬜ | DELETE | `/api/admin/hrm/attendance-requests/{attendance_request}` | `AttendanceRequestController@destroy` |  |
| ⬜ | GET | `/api/admin/hrm/attendance-requests/{attendance_request}` | `AttendanceRequestController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/hrm/attendance-requests/{attendance_request}` | `AttendanceRequestController@update` |  |
| ⬜ | PATCH | `/api/admin/hrm/attendance-requests/{attendance_request}/status` | `AttendanceRequestController@updateStatus` |  |
| ⬜ | GET | `/api/admin/hrm/attendances` | `AttendanceController@index` |  |
| ⬜ | POST | `/api/admin/hrm/attendances` | `AttendanceController@store` |  |
| ⬜ | POST | `/api/admin/hrm/attendances/end-break` | `AttendanceController@endBreak` |  |
| ⬜ | GET | `/api/admin/hrm/attendances/geo-settings` | `AttendanceController@geoSettings` |  |
| ⬜ | POST | `/api/admin/hrm/attendances/punch-in` | `AttendanceController@punchIn` |  |
| ⬜ | POST | `/api/admin/hrm/attendances/punch-out` | `AttendanceController@punchOut` |  |
| ⬜ | GET | `/api/admin/hrm/attendances/report` | `AttendanceController@report` |  |
| ⬜ | POST | `/api/admin/hrm/attendances/start-break` | `AttendanceController@startBreak` |  |
| ⬜ | GET | `/api/admin/hrm/attendances/today` | `AttendanceController@today` |  |
| ⬜ | DELETE | `/api/admin/hrm/attendances/{attendance}` | `AttendanceController@destroy` |  |
| ⬜ | GET | `/api/admin/hrm/attendances/{attendance}` | `AttendanceController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/hrm/attendances/{attendance}` | `AttendanceController@update` |  |
| ⬜ | GET | `/api/admin/hrm/attendances/{attendance}/punch-details` | `AttendanceController@punchDetails` |  |
| ✅ | GET | `/api/admin/hrm/break-times` | `BreakTimeController@index` | GET /api/break-times (step 05) |
| ✅ | POST | `/api/admin/hrm/break-times` | `BreakTimeController@store` | POST /api/break-times (step 05) |
| ✅ | DELETE | `/api/admin/hrm/break-times/{break_time}` | `BreakTimeController@destroy` | DELETE /api/break-times/:id (step 05) |
| ✅ | GET | `/api/admin/hrm/break-times/{break_time}` | `BreakTimeController@show` | GET /api/break-times/:id (step 05) |
| ✅ | PUT\|PATCH | `/api/admin/hrm/break-times/{break_time}` | `BreakTimeController@update` | PATCH /api/break-times/:id (step 05) |
| ⬜ | GET | `/api/admin/hrm/employees/{employee}/attendance-calendar` | `EmployeeDetailController@attendanceCalendar` |  |
| ⬜ | GET | `/api/admin/hrm/employees/{employee}/attendance-stats` | `EmployeeDetailController@attendanceStats` |  |
| ⬜ | GET | `/api/admin/hrm/employees/{employee}/summary` | `EmployeeDetailController@summary` |  |
| ⬜ | GET | `/api/admin/landlord/setting/attendance-settings` | `AttendanceSettingController@index` |  |
| ⬜ | POST | `/api/admin/landlord/setting/attendance-settings` | `AttendanceSettingController@update` |  |

## Step 23: Leave, holidays, events, announcements, assets (46)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/hrm/announcements` | `AnnouncementController@index` |  |
| ⬜ | POST | `/api/admin/hrm/announcements` | `AnnouncementController@store` |  |
| ⬜ | DELETE | `/api/admin/hrm/announcements/{announcement}` | `AnnouncementController@destroy` |  |
| ⬜ | GET | `/api/admin/hrm/announcements/{announcement}` | `AnnouncementController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/hrm/announcements/{announcement}` | `AnnouncementController@update` |  |
| ⬜ | GET | `/api/admin/hrm/asset-categories` | `AssetCategoryController@index` |  |
| ⬜ | POST | `/api/admin/hrm/asset-categories` | `AssetCategoryController@store` |  |
| ⬜ | DELETE | `/api/admin/hrm/asset-categories/{asset_category}` | `AssetCategoryController@destroy` |  |
| ⬜ | GET | `/api/admin/hrm/asset-categories/{asset_category}` | `AssetCategoryController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/hrm/asset-categories/{asset_category}` | `AssetCategoryController@update` |  |
| ⬜ | GET | `/api/admin/hrm/assets` | `AssetController@index` |  |
| ⬜ | POST | `/api/admin/hrm/assets` | `AssetController@store` |  |
| ⬜ | DELETE | `/api/admin/hrm/assets/{asset}` | `AssetController@destroy` |  |
| ⬜ | GET | `/api/admin/hrm/assets/{asset}` | `AssetController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/hrm/assets/{asset}` | `AssetController@update` |  |
| ⬜ | POST | `/api/admin/hrm/assets/{asset}/assign` | `AssetController@assign` |  |
| ⬜ | GET | `/api/admin/hrm/assets/{asset}/history` | `AssetController@history` |  |
| ⬜ | POST | `/api/admin/hrm/assets/{asset}/return` | `AssetController@returnAsset` |  |
| ⬜ | GET | `/api/admin/hrm/employees/{employee}/leave-allowances` | `EmployeeDetailController@leaveAllowances` |  |
| ⬜ | GET | `/api/admin/hrm/employees/{employee}/leave-summary` | `EmployeeDetailController@leaveSummary` |  |
| ⬜ | GET | `/api/admin/hrm/events` | `EventController@index` |  |
| ⬜ | POST | `/api/admin/hrm/events` | `EventController@store` |  |
| ⬜ | DELETE | `/api/admin/hrm/events/{event}` | `EventController@destroy` |  |
| ⬜ | GET | `/api/admin/hrm/events/{event}` | `EventController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/hrm/events/{event}` | `EventController@update` |  |
| ⬜ | GET | `/api/admin/hrm/holidays` | `HolidayController@index` |  |
| ⬜ | POST | `/api/admin/hrm/holidays` | `HolidayController@store` |  |
| ⬜ | GET | `/api/admin/hrm/holidays-calendar` | `HolidayController@calendar` |  |
| ⬜ | DELETE | `/api/admin/hrm/holidays/{holiday}` | `HolidayController@destroy` |  |
| ⬜ | GET | `/api/admin/hrm/holidays/{holiday}` | `HolidayController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/hrm/holidays/{holiday}` | `HolidayController@update` |  |
| ⬜ | GET | `/api/admin/hrm/leave-requests` | `LeaveRequestController@index` |  |
| ⬜ | POST | `/api/admin/hrm/leave-requests` | `LeaveRequestController@store` |  |
| ⬜ | DELETE | `/api/admin/hrm/leave-requests/{leave_request}` | `LeaveRequestController@destroy` |  |
| ⬜ | GET | `/api/admin/hrm/leave-requests/{leave_request}` | `LeaveRequestController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/hrm/leave-requests/{leave_request}` | `LeaveRequestController@update` |  |
| ⬜ | GET | `/api/admin/hrm/leave-types` | `LeaveTypeController@index` |  |
| ⬜ | POST | `/api/admin/hrm/leave-types` | `LeaveTypeController@store` |  |
| ⬜ | DELETE | `/api/admin/hrm/leave-types/{leave_type}` | `LeaveTypeController@destroy` |  |
| ⬜ | GET | `/api/admin/hrm/leave-types/{leave_type}` | `LeaveTypeController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/hrm/leave-types/{leave_type}` | `LeaveTypeController@update` |  |
| ⬜ | GET | `/api/admin/hrm/support/employees/{employee}/leave-allowances` | `EmployeeDetailController@leaveAllowances` |  |
| ⬜ | GET | `/api/admin/hrm/support/leave-types` | `SupportController@leaveTypes` |  |
| ⬜ | GET | `/api/admin/landlord/setting/leave-settings` | `LeaveSettingController@index` |  |
| ⬜ | POST | `/api/admin/landlord/setting/leave-settings` | `LeaveSettingController@update` |  |
| ⬜ | POST | `/api/admin/landlord/setting/leave-settings/assign` | `LeaveSettingController@assign` |  |

## Step 24: Payroll and payslips (23)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/hrm/beneficiaries` | `BeneficiaryController@index` |  |
| ⬜ | POST | `/api/admin/hrm/beneficiaries` | `BeneficiaryController@store` |  |
| ⬜ | DELETE | `/api/admin/hrm/beneficiaries/{beneficiary}` | `BeneficiaryController@destroy` |  |
| ⬜ | GET | `/api/admin/hrm/beneficiaries/{beneficiary}` | `BeneficiaryController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/hrm/beneficiaries/{beneficiary}` | `BeneficiaryController@update` |  |
| ⬜ | GET | `/api/admin/hrm/beneficiary-values/default` | `BeneficiaryValueController@showDefault` |  |
| ⬜ | POST | `/api/admin/hrm/beneficiary-values/default` | `BeneficiaryValueController@updateDefault` |  |
| ⬜ | GET | `/api/admin/hrm/payrun-settings` | `PayrunSettingController@index` |  |
| ⬜ | POST | `/api/admin/hrm/payrun-settings` | `PayrunSettingController@update` |  |
| ⬜ | GET | `/api/admin/hrm/payrun-types/default` | `PayrunTypeController@showDefault` |  |
| ⬜ | POST | `/api/admin/hrm/payrun-types/default` | `PayrunTypeController@updateDefault` |  |
| ⬜ | GET | `/api/admin/hrm/payruns` | `PayrunController@index` |  |
| ⬜ | GET | `/api/admin/hrm/payruns/default-preview` | `PayrunController@defaultPreview` |  |
| ⬜ | POST | `/api/admin/hrm/payruns/run-default` | `PayrunController@runDefault` |  |
| ⬜ | POST | `/api/admin/hrm/payruns/run-manual` | `PayrunController@runManual` |  |
| ⬜ | DELETE | `/api/admin/hrm/payruns/{payrun}` | `PayrunController@destroy` |  |
| ⬜ | GET | `/api/admin/hrm/payruns/{payrun}` | `PayrunController@show` |  |
| ⬜ | GET | `/api/admin/hrm/payruns/{payrun}/progress` | `PayrunController@progress` |  |
| ⬜ | POST | `/api/admin/hrm/payruns/{payrun}/send-all` | `PayslipController@sendAll` |  |
| ⬜ | GET | `/api/admin/hrm/payslips` | `PayslipController@index` |  |
| ⬜ | GET | `/api/admin/hrm/payslips/{payslip}` | `PayslipController@show` |  |
| ⬜ | GET | `/api/admin/hrm/payslips/{payslip}/download` | `PayslipController@download` |  |
| ⬜ | POST | `/api/admin/hrm/payslips/{payslip}/send` | `PayslipController@send` |  |

## Step 25: Online orders, online payments, order confirmation (26)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/ecommerce/order-invoice-data/{order}` | `OrderController@orderInvoiceData` |  |
| ⬜ | GET | `/api/admin/ecommerce/orders` | `OrderController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/orders/order-status/{order}/approved` | `OrderController@approveOrderWithSerials` |  |
| ⬜ | GET | `/api/admin/ecommerce/orders/sslcommerz/check-status` | `OrderController@checkTransactionStatus` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/orders/{order}` | `OrderController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/orders/{order}` | `OrderController@edit` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/orders/{order}` | `OrderController@update` |  |
| ⬜ | POST | `/api/admin/ecommerce/orders/{order}/add-item` | `OrderController@addItem` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/orders/{order}/items/{itemId}` | `OrderController@deleteItem` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/orders/{order}/receive-amount` | `OrderController@receiveAmount` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/orders/{order}/update-gift-item` | `OrderController@updateGiftItem` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/orders/{order}/update-item-variant` | `OrderController@updateItemVariant` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/orders/{order}/{action}` | `OrderController@orderStatus` |  |
| ⬜ | GET | `/api/admin/landlord/order-confirmation-options` | `OrderConfirmationOptionController@index` |  |
| ⬜ | POST | `/api/admin/landlord/order-confirmation-options` | `OrderConfirmationOptionController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/order-confirmation-options/{order_confirmation_option}` | `OrderConfirmationOptionController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/order-confirmation-options/{order_confirmation_option}` | `OrderConfirmationOptionController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/order-confirmation-options/{order_confirmation_option}` | `OrderConfirmationOptionController@update` |  |
| ⬜ | GET | `/api/admin/landlord/order-confirmations` | `OrderConfirmationController@index` |  |
| ⬜ | POST | `/api/admin/landlord/order-confirmations` | `OrderConfirmationController@store` |  |
| ⬜ | PATCH | `/api/admin/landlord/order-confirmations/{orderConfirmation}/confirm` | `OrderConfirmationController@confirm` |  |
| ⬜ | PATCH | `/api/admin/landlord/order-confirmations/{orderConfirmation}/delivery` | `OrderConfirmationController@delivery` |  |
| ⬜ | DELETE | `/api/admin/landlord/order-confirmations/{order_confirmation}` | `OrderConfirmationController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/order-confirmations/{order_confirmation}` | `OrderConfirmationController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/order-confirmations/{order_confirmation}` | `OrderConfirmationController@update` |  |
| ⬜ | POST | `/api/ipn` | `SslCommerzController@ipn` |  |

## Step 26: Coupons, offers, loyalty (elite), EMI, pre-owned, sell-device requests (42)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/ecommerce/coupons` | `CouponController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/coupons` | `CouponController@store` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/coupons/status-update/{coupon}` | `CouponController@statusUpdate` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/coupons/{coupon}` | `CouponController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/coupons/{coupon}` | `CouponController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/coupons/{coupon}` | `CouponController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/elites` | `EliteController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/elites` | `EliteController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/elites/{elite}` | `EliteController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/elites/{elite}` | `EliteController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/elites/{elite}` | `EliteController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/emi-banks` | `EmiBankController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/emi-banks` | `EmiBankController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/emi-banks/{emi_bank}` | `EmiBankController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/emi-banks/{emi_bank}` | `EmiBankController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/emi-banks/{emi_bank}` | `EmiBankController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/offer-products` | `OfferProductController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/offer-products` | `OfferProductController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/offer-products/{offer_product}` | `OfferProductController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/offer-products/{offer_product}` | `OfferProductController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/offer-products/{offer_product}` | `OfferProductController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/offers` | `OfferController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/offers` | `OfferController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/offers/{offer}` | `OfferController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/offers/{offer}` | `OfferController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/offers/{offer}` | `OfferController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/pre-owned-product-seos` | `PreOwnedProductSeoController@index` |  |
| ⬜ | GET | `/api/admin/ecommerce/pre-owned-product-seos/{product}` | `PreOwnedProductSeoController@show` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/pre-owned-product-seos/{product}` | `PreOwnedProductSeoController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/pre-owned-products` | `PreOwnedProductController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/pre-owned-products` | `PreOwnedProductController@store` |  |
| ⬜ | GET | `/api/admin/ecommerce/pre-owned-products/{preOwned}/care` | `PreOwnedCareController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/pre-owned-products/{preOwned}/care` | `PreOwnedCareController@store` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/pre-owned-products/{preOwned}/price` | `PreOwnedProductController@updatePrice` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/pre-owned-products/{preOwned}/status` | `PreOwnedProductController@statusUpdate` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/pre-owned-products/{pre_owned_product}` | `PreOwnedProductController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/pre-owned-products/{pre_owned_product}` | `PreOwnedProductController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/pre-owned-products/{pre_owned_product}` | `PreOwnedProductController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/sell-device-requests` | `SellDeviceRequestController@index` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/sell-device-requests/{sellDeviceRequest}` | `SellDeviceRequestController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/sell-device-requests/{sellDeviceRequest}` | `SellDeviceRequestController@show` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/sell-device-requests/{sellDeviceRequest}` | `SellDeviceRequestController@update` |  |

## Step 27: Storefront content (CMS), recruitment, search index, cache refresh (103)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/ecommerce/all-pages` | `PageController@allPage` |  |
| ⬜ | POST | `/api/admin/ecommerce/all-pages/{page}/update` | `PageController@allPageUpdate` |  |
| ⬜ | GET | `/api/admin/ecommerce/applicants` | `CareerController@applicants` |  |
| ⬜ | GET | `/api/admin/ecommerce/applicants/{applicant}` | `CareerController@showApplicant` |  |
| ⬜ | GET | `/api/admin/ecommerce/blog-categories` | `BlogCategoryController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/blog-categories` | `BlogCategoryController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/blog-categories/{blog_category}` | `BlogCategoryController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/blog-categories/{blog_category}` | `BlogCategoryController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/blog-categories/{blog_category}` | `BlogCategoryController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/blog-posts` | `BlogPostController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/blog-posts` | `BlogPostController@store` |  |
| ⬜ | GET | `/api/admin/ecommerce/blog-posts/pinned` | `BlogPostController@pinned` |  |
| ⬜ | POST | `/api/admin/ecommerce/blog-posts/pinned-order` | `BlogPostController@updatePinnedOrder` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/blog-posts/{blog_post}` | `BlogPostController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/blog-posts/{blog_post}` | `BlogPostController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/blog-posts/{blog_post}` | `BlogPostController@update` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/blog-posts/{blog_post}/toggle/{field}` | `BlogPostController@toggle` |  |
| ⬜ | GET | `/api/admin/ecommerce/blog-tags` | `BlogTagController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/blog-tags` | `BlogTagController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/blog-tags/{blog_tag}` | `BlogTagController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/blog-tags/{blog_tag}` | `BlogTagController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/blog-tags/{blog_tag}` | `BlogTagController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/blogs` | `BlogController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/blogs` | `BlogController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/blogs/{blog}` | `BlogController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/blogs/{blog}` | `BlogController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/blogs/{blog}` | `BlogController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/careers` | `CareerController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/careers` | `CareerController@store` |  |
| ⬜ | POST | `/api/admin/ecommerce/careers/status/{career}` | `CareerController@updateStatus` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/careers/{career}` | `CareerController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/careers/{career}` | `CareerController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/careers/{career}` | `CareerController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/faq-categories` | `FaqCategoryController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/faq-categories` | `FaqCategoryController@store` |  |
| ⬜ | GET | `/api/admin/ecommerce/faq-categories-active` | `FaqCategoryController@allActive` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/faq-categories/{faq_category}` | `FaqCategoryController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/faq-categories/{faq_category}` | `FaqCategoryController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/faq-categories/{faq_category}` | `FaqCategoryController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/faqs` | `FaqController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/faqs` | `FaqController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/faqs/{faq}` | `FaqController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/faqs/{faq}` | `FaqController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/faqs/{faq}` | `FaqController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/news` | `NewsController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/news` | `NewsController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/news/{news}` | `NewsController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/news/{news}` | `NewsController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/news/{news}` | `NewsController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/our-teams` | `OurTeamController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/our-teams` | `OurTeamController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/our-teams/{our_team}` | `OurTeamController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/our-teams/{our_team}` | `OurTeamController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/our-teams/{our_team}` | `OurTeamController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/outlets` | `OutletController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/outlets` | `OutletController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/outlets/{outlet}` | `OutletController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/outlets/{outlet}` | `OutletController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/outlets/{outlet}` | `OutletController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/pages` | `PageController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/pages` | `PageController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/pages/{page}` | `PageController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/pages/{page}` | `PageController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/pages/{page}` | `PageController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/pages/{page}/blocks` | `PageBlockController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/pages/{page}/blocks` | `PageBlockController@saveTree` |  |
| ⬜ | GET | `/api/admin/ecommerce/popup-dialogs` | `PopupDialogController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/popup-dialogs` | `PopupDialogController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/popup-dialogs/{popup_dialog}` | `PopupDialogController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/popup-dialogs/{popup_dialog}` | `PopupDialogController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/popup-dialogs/{popup_dialog}` | `PopupDialogController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/reels-videos` | `ReelsVideoController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/reels-videos` | `ReelsVideoController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/reels-videos/{reels_video}` | `ReelsVideoController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/reels-videos/{reels_video}` | `ReelsVideoController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/reels-videos/{reels_video}` | `ReelsVideoController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/reviews` | `ReviewController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/reviews` | `ReviewController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/reviews/{review}` | `ReviewController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/reviews/{review}` | `ReviewController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/reviews/{review}` | `ReviewController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/sliders` | `SliderController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/sliders` | `SliderController@store` |  |
| ⬜ | PATCH | `/api/admin/ecommerce/sliders/status-update/{slider}` | `SliderController@statusUpdate` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/sliders/{slider}` | `SliderController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/sliders/{slider}` | `SliderController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/sliders/{slider}` | `SliderController@update` |  |
| ⬜ | GET | `/api/admin/ecommerce/tekzo-pages` | `TekzoPageController@index` |  |
| ⬜ | POST | `/api/admin/ecommerce/tekzo-pages` | `TekzoPageController@store` |  |
| ⬜ | DELETE | `/api/admin/ecommerce/tekzo-pages/{tekzo_page}` | `TekzoPageController@destroy` |  |
| ⬜ | GET | `/api/admin/ecommerce/tekzo-pages/{tekzo_page}` | `TekzoPageController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/ecommerce/tekzo-pages/{tekzo_page}` | `TekzoPageController@update` |  |
| ⬜ | GET | `/api/admin/pos/applicants` | `JobApplicationController@index` |  |
| ⬜ | POST | `/api/admin/pos/applicants` | `JobApplicationController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/applicants/{applicant}` | `JobApplicationController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/applicants/{applicant}` | `JobApplicationController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/applicants/{applicant}` | `JobApplicationController@update` |  |
| ⬜ | GET | `/api/admin/pos/entry-jobs` | `EntryJobController@index` |  |
| ⬜ | POST | `/api/admin/pos/entry-jobs` | `EntryJobController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/entry-jobs/{entry_job}` | `EntryJobController@destroy` |  |
| ⬜ | GET | `/api/admin/pos/entry-jobs/{entry_job}` | `EntryJobController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/pos/entry-jobs/{entry_job}` | `EntryJobController@update` |  |
| ⬜ | GET | `/api/app/public/pages/{tenantSlug}/{pageSlug}/blocks` | `PageBlockController@publicShow` |  |

## Step 28: Couriers, fraud check, delivery charges, telesales (41)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/landlord/setting/area-shipping-charges` | `AreaShippingChargeController@index` |  |
| ⬜ | PATCH | `/api/admin/landlord/setting/area-shipping-charges/{area}` | `AreaShippingChargeController@update` |  |
| ⬜ | GET | `/api/admin/landlord/setting/delivery-charge-settings` | `DeliveryChargeSettingController@index` |  |
| ⬜ | POST | `/api/admin/landlord/setting/delivery-charge-settings` | `DeliveryChargeSettingController@update` |  |
| ⬜ | GET | `/api/admin/landlord/telesale-results` | `TelesaleResultController@index` |  |
| ⬜ | POST | `/api/admin/landlord/telesale-results` | `TelesaleResultController@store` |  |
| ⬜ | DELETE | `/api/admin/landlord/telesale-results/{telesale_result}` | `TelesaleResultController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/telesale-results/{telesale_result}` | `TelesaleResultController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/telesale-results/{telesale_result}` | `TelesaleResultController@update` |  |
| ⬜ | GET | `/api/admin/landlord/telesales` | `TelesaleController@index` |  |
| ⬜ | POST | `/api/admin/landlord/telesales` | `TelesaleController@store` |  |
| ⬜ | GET | `/api/admin/landlord/telesales/check-number` | `TelesaleController@checkNumber` |  |
| ⬜ | DELETE | `/api/admin/landlord/telesales/{telesale}` | `TelesaleController@destroy` |  |
| ⬜ | GET | `/api/admin/landlord/telesales/{telesale}` | `TelesaleController@show` |  |
| ⬜ | PUT\|PATCH | `/api/admin/landlord/telesales/{telesale}` | `TelesaleController@update` |  |
| ⬜ | PATCH | `/api/admin/landlord/telesales/{telesale}/result` | `TelesaleController@result` |  |
| ⬜ | GET | `/api/admin/pos/bdcourier/check-fraud` | `BdCourierController@checkFraud` |  |
| ⬜ | GET | `/api/admin/pos/bdcourier/check-fraud-api` | `BdCourierController@checkFraudViaBdCourierApi` |  |
| ⬜ | GET | `/api/admin/pos/courier-orders` | `CourierOrderController@index` |  |
| ⬜ | GET | `/api/admin/pos/pathao-orders` | `PathaoController@index` |  |
| ⬜ | POST | `/api/admin/pos/pathao-orders/sync` | `PathaoController@syncOrders` |  |
| ⬜ | GET | `/api/admin/pos/pathao/cities` | `PathaoController@cities` |  |
| ⬜ | GET | `/api/admin/pos/pathao/cities/{cityId}/zones` | `PathaoController@zones` |  |
| ⬜ | GET | `/api/admin/pos/pathao/stores` | `PathaoController@stores` |  |
| ⬜ | GET | `/api/admin/pos/pathao/track/{consignmentId}` | `PathaoController@track` |  |
| ⬜ | GET | `/api/admin/pos/pathao/zones/{zoneId}/areas` | `PathaoController@areas` |  |
| ⬜ | GET | `/api/admin/pos/redx-orders` | `RedxController@index` |  |
| ⬜ | GET | `/api/admin/pos/redx/areas` | `RedxController@areas` |  |
| ⬜ | GET | `/api/admin/pos/redx/stores` | `RedxController@stores` |  |
| ⬜ | GET | `/api/admin/pos/redx/track/{trackingId}` | `RedxController@track` |  |
| ⬜ | POST | `/api/admin/pos/sales/{sale}/pathao-order` | `PathaoController@storeOrder` |  |
| ⬜ | POST | `/api/admin/pos/sales/{sale}/redx-order` | `RedxController@storeOrder` |  |
| ⬜ | POST | `/api/admin/pos/sales/{sale}/steadfast-order` | `SteadfastController@storeOrder` |  |
| ⬜ | GET | `/api/admin/pos/steadfast-orders` | `SteadfastController@index` |  |
| ⬜ | POST | `/api/admin/pos/steadfast-orders/import` | `SteadfastController@importOrders` |  |
| ⬜ | GET | `/api/admin/pos/steadfast/districts` | `SteadfastController@districts` |  |
| ⬜ | GET | `/api/admin/pos/steadfast/districts/{districtId}/thanas` | `SteadfastController@thanas` |  |
| ⬜ | GET | `/api/admin/pos/steadfast/track/{consignmentId}` | `SteadfastController@track` |  |
| ⬜ | POST | `/api/webhooks/pathao` | `PathaoController@webhook` |  |
| ⬜ | POST | `/api/webhooks/redx` | `RedxController@webhook` |  |
| ⬜ | POST | `/api/webhooks/steadfast` | `SteadfastController@webhook` |  |

## Step 29: Chat inbox (WhatsApp, Messenger, Instagram) (23)

| | Method | Laravel URI | Laravel action | NestJS |
|---|---|---|---|---|
| ⬜ | GET | `/api/admin/pos/chat-conversations` | `ChatConversationController@index` |  |
| ⬜ | GET | `/api/admin/pos/chat-conversations/{chat_conversation}` | `ChatConversationController@show` |  |
| ⬜ | POST | `/api/admin/pos/chat-conversations/{chat_conversation}/assign` | `ChatConversationController@assign` |  |
| ⬜ | POST | `/api/admin/pos/chat-conversations/{chat_conversation}/assign-team` | `ChatConversationController@assignTeam` |  |
| ⬜ | PATCH | `/api/admin/pos/chat-conversations/{chat_conversation}/attach-contact` | `ChatConversationController@attachContact` |  |
| ⬜ | POST | `/api/admin/pos/chat-conversations/{chat_conversation}/claim` | `ChatConversationController@claim` |  |
| ⬜ | POST | `/api/admin/pos/chat-conversations/{chat_conversation}/close` | `ChatConversationController@close` |  |
| ⬜ | PUT | `/api/admin/pos/chat-conversations/{chat_conversation}/labels` | `ChatConversationController@syncLabels` |  |
| ⬜ | GET | `/api/admin/pos/chat-conversations/{chat_conversation}/messages` | `ChatConversationController@messages` |  |
| ⬜ | POST | `/api/admin/pos/chat-conversations/{chat_conversation}/messages` | `ChatMessageController@store` |  |
| ⬜ | PATCH | `/api/admin/pos/chat-conversations/{chat_conversation}/priority` | `ChatConversationController@updatePriority` |  |
| ⬜ | POST | `/api/admin/pos/chat-conversations/{chat_conversation}/reassign` | `ChatConversationController@reassign` |  |
| ⬜ | POST | `/api/admin/pos/chat-conversations/{chat_conversation}/reopen` | `ChatConversationController@reopen` |  |
| ⬜ | GET | `/api/admin/pos/chat-labels` | `ChatLabelController@index` |  |
| ⬜ | POST | `/api/admin/pos/chat-labels` | `ChatLabelController@store` |  |
| ⬜ | GET | `/api/admin/pos/chat-teams` | `TeamController@index` |  |
| ⬜ | POST | `/api/admin/pos/chat-teams` | `TeamController@store` |  |
| ⬜ | DELETE | `/api/admin/pos/chat-teams/{chat_team}` | `TeamController@destroy` |  |
| ⬜ | PUT | `/api/admin/pos/chat-teams/{chat_team}` | `TeamController@update` |  |
| ⬜ | GET | `/api/admin/pos/whatsapp-templates` | `WhatsAppTemplateController@index` |  |
| ⬜ | POST | `/api/admin/pos/whatsapp-templates/sync` | `WhatsAppTemplateController@sync` |  |
| ⬜ | GET | `/api/webhooks/meta` | `MetaWebhookController@verify` |  |
| ⬜ | POST | `/api/webhooks/meta` | `MetaWebhookController@handle` |  |
