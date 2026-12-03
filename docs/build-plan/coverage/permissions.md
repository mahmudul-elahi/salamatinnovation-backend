# Coverage: Laravel permissions → steps and new names

**558 permissions** in 91 groups from `database/seeders/Permission/PermissionSeeder.php`.
The new name is a suggestion that follows `resource:action` (view → read, create/update → write, delete → delete, download/generate/pdf → export, other verbs kept). Several old permissions can map to one new one; refine the name in the step when a finer split is needed. Step 30 uses this table to convert roles.

## Step 03: Roles, permissions, audit log

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_roles` | roles | `roles:write` |
| `delete_roles` | roles | `roles:delete` |
| `update_roles` | roles | `roles:write` |
| `view_roles` | roles | `roles:read` |

## Step 04: Branches (Laravel shops, warehouses, online stores)

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_ecommerces` | ecommerces | `branches:write` |
| `delete_ecommerces` | ecommerces | `branches:delete` |
| `ecommerce_update_status` | ecommerces | `branches:write` |
| `update_ecommerces` | ecommerces | `branches:write` |
| `update_shop_settings` | ecommerces | `branches:write` |
| `view_ecommerces` | ecommerces | `branches:read` |
| `view_shop_settings` | ecommerces | `branches:read` |
| `create_shops` | shops | `branches:write` |
| `delete_shops` | shops | `branches:delete` |
| `shop_update_status` | shops | `branches:write` |
| `update_shops` | shops | `branches:write` |
| `view_shops` | shops | `branches:read` |

## Step 05: Employees and HR setup

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_departments` | hrm_departments | `departments:write` |
| `delete_departments` | hrm_departments | `departments:delete` |
| `update_departments` | hrm_departments | `departments:write` |
| `view_departments` | hrm_departments | `departments:read` |
| `create_designations` | hrm_designations | `designations:write` |
| `delete_designations` | hrm_designations | `designations:delete` |
| `update_designations` | hrm_designations | `designations:write` |
| `view_designations` | hrm_designations | `designations:read` |
| `create_employee_statuses` | hrm_employee_statuses | `employee_statuses:write` |
| `delete_employee_statuses` | hrm_employee_statuses | `employee_statuses:delete` |
| `update_employee_statuses` | hrm_employee_statuses | `employee_statuses:write` |
| `view_employee_statuses` | hrm_employee_statuses | `employee_statuses:read` |
| `create_employees` | hrm_employees | `employees:write` |
| `delete_employees` | hrm_employees | `employees:delete` |
| `profile_employees` | hrm_employees | `employees:read` |
| `resend_email_employees` | hrm_employees | `employees:write` |
| `update_employees` | hrm_employees | `employees:write` |
| `update_profile_employees` | hrm_employees | `employees:write` |
| `view_employees` | hrm_employees | `employees:read` |

## Step 06: User accounts, profile, employee details

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_employee_documents` | hrm_employees | `employees:write` |
| `delete_employee_documents` | hrm_employees | `employees:delete` |
| `job_history_employees` | hrm_employees | `employees:read` |
| `update_employees_contact_address` | hrm_employees | `employees:write` |
| `update_employees_contacts` | hrm_employees | `employees:write` |
| `view_employee_documents` | hrm_employees | `employees:read` |
| `view_employees_contact_address` | hrm_employees | `employees:read` |
| `view_employees_contacts` | hrm_employees | `employees:read` |
| `create_users` | users | `users:write` |
| `delete_users` | users | `users:delete` |
| `update_users` | users | `users:write` |
| `view_users` | users | `users:read` |

## Step 07: Settings, document numbering, payment methods, lookups

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_payment_methods` | payment_methods | `payment_methods:write` |
| `delete_payment_methods` | payment_methods | `payment_methods:write` (no separate delete permission) |
| `update_payment_methods` | payment_methods | `payment_methods:write` |
| `view_payment_methods` | payment_methods | `payment_methods:read` |
| `update_policy_settings` | policy_settings | `policies:write` |
| `view_policy_settings` | policy_settings | `policies:read` |
| `update_settings` | settings | `settings:write` |
| `view_settings` | settings | `settings:read` |

## Step 08: Files and media library

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `bulk_delete_medias` | medias | `files:delete` |
| `create_media_alt_text` | medias | `files:write` |
| `create_media_folders` | medias | `files:write` |
| `delete_medias` | medias | `files:delete` |
| `update_medias` | medias | `files:write` |
| `upload_medias_video` | medias | `files:write` |
| `view_medias` | medias | `files:read` |

## Step 11: Contacts and partners

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_b2b` | b2b | `partners:write` |
| `delete_b2b` | b2b | `partners:delete` |
| `update_b2b` | b2b | `partners:write` |
| `view_b2b` | b2b | `partners:read` |
| `create_customers` | customers | `contacts:write` |
| `delete_customers` | customers | `contacts:delete` |
| `update_customer_notes` | customers | `contacts:write` |
| `update_customer_price_documents` | customers | `contacts:write` |
| `update_customer_ratings` | customers | `contacts:write` |
| `update_customers` | customers | `contacts:write` |
| `view_customers` | customers | `contacts:read` |
| `create_dealers` | dealers | `partners:write` |
| `delete_dealers` | dealers | `partners:delete` |
| `update_dealers` | dealers | `partners:write` |
| `view_dealers` | dealers | `partners:read` |
| `create_franchises` | franchises | `partners:write` |
| `delete_franchises` | franchises | `partners:delete` |
| `update_franchises` | franchises | `partners:write` |
| `view_franchises` | franchises | `partners:read` |
| `delete_online_contacts` | online_contacts | `online_customers:delete` |
| `update_online_contact_price_documents` | online_contacts | `online_customers:write` |
| `update_online_contacts` | online_contacts | `online_customers:write` |
| `view_customer_addresses` | online_contacts | `online_customers:read` |
| `view_customer_elite_histories` | online_contacts | `online_customers:read` |
| `view_customer_orders` | online_contacts | `online_customers:read` |
| `view_customer_reviews` | online_contacts | `online_customers:read` |
| `view_customer_sell_device_requests` | online_contacts | `online_customers:read` |
| `view_customer_shopping_carts` | online_contacts | `online_customers:read` |
| `view_customer_wishlists` | online_contacts | `online_customers:read` |
| `view_online_contacts` | online_contacts | `online_customers:read` |
| `create_partners` | partners | `partners:write` |
| `delete_partners` | partners | `partners:delete` |
| `update_partners` | partners | `partners:write` |
| `view_partners` | partners | `partners:read` |
| `bulk_delete_people` | people | `contacts:delete` |
| `view_people` | people | `contacts:read` |
| `view_timeline_people_history` | people | `contacts:read` |
| `create_retailers` | retailers | `partners:write` |
| `delete_retailers` | retailers | `partners:delete` |
| `update_retailers` | retailers | `partners:write` |
| `view_retailers` | retailers | `partners:read` |
| `create_suppliers` | suppliers | `contacts:write` |
| `delete_suppliers` | suppliers | `contacts:delete` |
| `update_supplier_notes` | suppliers | `contacts:write` |
| `update_supplier_price_documents` | suppliers | `contacts:write` |
| `update_supplier_ratings` | suppliers | `contacts:write` |
| `update_suppliers` | suppliers | `contacts:write` |
| `view_suppliers` | suppliers | `contacts:read` |

## Step 12: Catalog: categories, brands, attributes, products, variants, prices

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_attributes` | attributes | `attributes:write` |
| `delete_attributes` | attributes | `attributes:delete` |
| `update_attributes` | attributes | `attributes:write` |
| `view_attributes` | attributes | `attributes:read` |
| `create_brands` | brands | `brands:write` |
| `delete_brands` | brands | `brands:delete` |
| `update_brands` | brands | `brands:write` |
| `view_brands` | brands | `brands:read` |
| `create_categories` | categories | `categories:write` |
| `delete_categories` | categories | `categories:delete` |
| `update_categories` | categories | `categories:write` |
| `view_categories` | categories | `categories:read` |
| `create_products` | products | `products:write` |
| `delete_products` | products | `products:delete` |
| `update_product_chinese` | products | `products:write` |
| `update_product_ecommerce` | products | `products:write` |
| `update_product_refurbished` | products | `products:write` |
| `update_product_status` | products | `products:write` |
| `update_product_unofficial` | products | `products:write` |
| `update_product_warranty` | products | `products:write` |
| `update_products` | products | `products:write` |
| `update_products_variant` | products | `products:write` |
| `view_products` | products | `products:read` |

## Step 13: Product content: specs, SEO, images, care, gifts, barcodes

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `delete_product_barcodes` | barcodes | `barcodes:delete` |
| `product_barcode_generate` | barcodes | `barcodes:export` |
| `product_print_barcodes` | barcodes | `barcodes:read` |
| `view_barcode_generates` | barcodes | `barcodes:read` |
| `view_product_barcodes` | barcodes | `barcodes:read` |
| `view_product_serial_history` | barcodes | `barcodes:read` |
| `create_cares` | cares | `care_plans:write` |
| `delete_cares` | cares | `care_plans:delete` |
| `update_cares` | cares | `care_plans:write` |
| `view_cares` | cares | `care_plans:read` |
| `create_gift_products` | gift_products | `gifts:write` |
| `delete_gift_products` | gift_products | `gifts:delete` |
| `update_gift_products` | gift_products | `gifts:write` |
| `view_gift_products` | gift_products | `gifts:read` |
| `create_pre_owned_products_care` | pre_owneds_products | `care_plans:write` |
| `view_pre_owned_products_care` | pre_owneds_products | `care_plans:read` |
| `create_product_specifications` | product_specifications | `specifications:write` |
| `create_scrape_product_specifications` | product_specifications | `specifications:write` |
| `delete_product_specifications` | product_specifications | `specifications:delete` |
| `scrape_product_specifications` | product_specifications | `specifications:write` |
| `update_product_specifications` | product_specifications | `specifications:write` |
| `view_product_specifications` | product_specifications | `specifications:read` |
| `create_products_care` | products | `care_plans:write` |
| `view_products_care` | products | `care_plans:read` |
| `update_brand_seo` | seo | `seo:write` |
| `update_category_seo` | seo | `seo:write` |
| `update_product_seo` | seo | `seo:write` |
| `view_seo` | seo | `seo:read` |
| `create_specification_groups` | specification_groups | `specifications:write` |
| `delete_specification_groups` | specification_groups | `specifications:delete` |
| `update_specification_groups` | specification_groups | `specifications:write` |
| `view_specification_groups` | specification_groups | `specifications:read` |

## Step 14: Inventory and serials/IMEI

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `approve_damage_products` | damage_products | `stock_adjustments:approve` |
| `cancel_damage_products` | damage_products | `stock_adjustments:cancel` |
| `create_damage_products` | damage_products | `stock_adjustments:write` |
| `delete_damage_products` | damage_products | `stock_adjustments:delete` |
| `view_damage_products` | damage_products | `stock_adjustments:read` |
| `approve_stock_transfers` | stock_transfers | `stock_transfers:approve` |
| `cancel_stock_transfers` | stock_transfers | `stock_transfers:cancel` |
| `create_stock_transfers` | stock_transfers | `stock_transfers:write` |
| `delete_stock_transfers` | stock_transfers | `stock_transfers:delete` |
| `view_stock_transfers` | stock_transfers | `stock_transfers:read` |

## Step 15: Accounting core: ledger, transactions, payments, advances

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `download_customer_ledger_reports` | ledgers | `ledgers:export` |
| `view_customer_ledger_reports` | ledgers | `ledgers:read` |
| `view_ledgers` | ledgers | `ledgers:read` |
| `view_expense_transactions` | payment_records | `payments:read` |
| `view_purchase_return_transactions` | payment_records | `payments:read` |
| `view_purchase_transactions` | payment_records | `payments:read` |
| `view_sale_return_transactions` | payment_records | `payments:read` |
| `view_sale_transactions` | payment_records | `payments:read` |
| `delete_payment_history` | payments | `payments:delete` |
| `receive_customer_payment` | payments | `payments:receive` |
| `send_supplier_payment` | payments | `payments:send` |
| `view_credit_voucher` | payments | `payments:read` |
| `view_debit_voucher` | payments | `payments:read` |
| `view_payment_history` | payments | `payments:read` |
| `view_payments` | payments | `payments:read` |

## Step 16: Income, expense, investment, directors, cash transfers

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `approve_cash_transfers` | cash_transfers | `cash_transfers:approve` |
| `cancel_cash_transfers` | cash_transfers | `cash_transfers:cancel` |
| `create_cash_transfers` | cash_transfers | `cash_transfers:write` |
| `delete_cash_transfers` | cash_transfers | `cash_transfers:delete` |
| `view_cash_transfers` | cash_transfers | `cash_transfers:read` |
| `create_directors` | directors | `directors:write` |
| `generate_director_profile_pdf` | directors | `directors:export` |
| `generate_director_shop_profile_pdf` | directors | `directors:export` |
| `update_directors` | directors | `directors:write` |
| `view_directors` | directors | `directors:read` |
| `create_expense_categories` | expense_categories | `expense_categories:write` |
| `delete_expense_categories` | expense_categories | `expense_categories:delete` |
| `update_expense_categories` | expense_categories | `expense_categories:write` |
| `view_expense_categories` | expense_categories | `expense_categories:read` |
| `create_expenses` | expenses | `expenses:write` |
| `delete_expenses` | expenses | `expenses:delete` |
| `update_expenses` | expenses | `expenses:write` |
| `view_expense_voucher` | expenses | `expenses:read` |
| `view_expenses` | expenses | `expenses:read` |
| `create_income_categories` | income_categories | `income_categories:write` |
| `delete_income_categories` | income_categories | `income_categories:delete` |
| `update_income_categories` | income_categories | `income_categories:write` |
| `view_income_categories` | income_categories | `income_categories:read` |
| `create_income_payment` | incomes | `incomes:write` |
| `create_incomes` | incomes | `incomes:write` |
| `delete_incomes` | incomes | `incomes:delete` |
| `update_incomes` | incomes | `incomes:write` |
| `view_incomes` | incomes | `incomes:read` |
| `create_investment_categories` | investment_categories | `investment_categories:write` |
| `delete_investment_categories` | investment_categories | `investment_categories:delete` |
| `update_investment_categories` | investment_categories | `investment_categories:write` |
| `view_investment_categories` | investment_categories | `investment_categories:read` |
| `create_investments` | investments | `investments:write` |
| `delete_investments` | investments | `investments:delete` |
| `update_investments` | investments | `investments:write` |
| `view_investments` | investments | `investments:read` |

## Step 17: Purchases and purchase returns

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_purchase_returns` | purchase_returns | `purchase_returns:write` |
| `delete_purchase_returns` | purchase_returns | `purchase_returns:delete` |
| `download_purchase_return_details` | purchase_returns | `purchase_returns:export` |
| `update_purchase_returns` | purchase_returns | `purchase_returns:write` |
| `view_purchase_returns` | purchase_returns | `purchase_returns:read` |
| `create_purchases` | purchases | `purchases:write` |
| `delete_purchases` | purchases | `purchases:delete` |
| `download_purchase_details` | purchases | `purchases:export` |
| `update_purchases` | purchases | `purchases:write` |
| `view_purchases` | purchases | `purchases:read` |

## Step 18: Sales checkout (POS)

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_sales` | sales | `sales:write` |
| `delete_sales` | sales | `sales:delete` |
| `download_sale_details` | sales | `sales:export` |
| `update_sales` | sales | `sales:write` |
| `update_seller_sales` | sales | `sales:write` |
| `view_sales` | sales | `sales:read` |

## Step 19: Sale returns, exchanges, warranty, product verification

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `status_update_product_verifies` | product_verifies | `product_verifications:write` |
| `view_product_verifies` | product_verifies | `product_verifications:read` |
| `create_sale_returns` | sale_returns | `sale_returns:write` |
| `delete_sale_returns` | sale_returns | `sale_returns:delete` |
| `download_sale_return_details` | sale_returns | `sale_returns:export` |
| `update_sale_returns` | sale_returns | `sale_returns:write` |
| `view_sale_returns` | sale_returns | `sale_returns:read` |
| `create_warranty_claims` | warranties | `warranties:write` |
| `delete_warranties` | warranties | `warranties:delete` |
| `status_update_warranties` | warranties | `warranties:write` |
| `status_update_warranty_claims` | warranties | `warranties:write` |
| `update_warranties` | warranties | `warranties:write` |
| `view_warranties` | warranties | `warranties:read` |
| `view_warranty_claims` | warranties | `warranties:read` |

## Step 20: Reports and statements

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `generate_deposit_statement_pdf` | closing_statements | `statements:export` |
| `generate_expense_statement_pdf` | closing_statements | `statements:export` |
| `generate_purchase_return_statement_pdf` | closing_statements | `statements:export` |
| `generate_purchase_statement_pdf` | closing_statements | `statements:export` |
| `generate_sale_return_statement_pdf` | closing_statements | `statements:export` |
| `generate_sale_statement_pdf` | closing_statements | `statements:export` |
| `generate_stock_statement_pdf` | closing_statements | `statements:export` |
| `generate_withdrawal_statement_pdf` | closing_statements | `statements:export` |
| `view_deposit_statements` | closing_statements | `statements:read` |
| `view_expense_statements` | closing_statements | `statements:read` |
| `view_purchase_return_statements` | closing_statements | `statements:read` |
| `view_purchase_statements` | closing_statements | `statements:read` |
| `view_sale_return_statements` | closing_statements | `statements:read` |
| `view_sale_statements` | closing_statements | `statements:read` |
| `view_stock_statements` | closing_statements | `statements:read` |
| `view_withdrawal_statements` | closing_statements | `statements:read` |
| `download_deposit_report_pdf` | report_downloads | `reports:export` |
| `download_expense_report_pdf` | report_downloads | `reports:export` |
| `download_purchase_report_pdf` | report_downloads | `reports:export` |
| `download_purchase_return_report_pdf` | report_downloads | `reports:export` |
| `download_sale_report_pdf` | report_downloads | `reports:export` |
| `download_sale_return_report_pdf` | report_downloads | `reports:export` |
| `download_stock_report_pdf` | report_downloads | `reports:export` |
| `download_transaction_report_pdf` | report_downloads | `reports:export` |
| `download_withdrawal_report_pdf` | report_downloads | `reports:export` |
| `pdf_cash_transfer_reports` | reports | `reports:export` |
| `pdf_damage_product_reports` | reports | `reports:export` |
| `pdf_stock_transfer_reports` | reports | `reports:export` |
| `view_cash_transfer_reports` | reports | `reports:read` |
| `view_damage_product_reports` | reports | `reports:read` |
| `view_deposit_reports` | reports | `reports:read` |
| `view_expense_reports` | reports | `reports:read` |
| `view_purchase_reports` | reports | `reports:read` |
| `view_purchase_return_reports` | reports | `reports:read` |
| `view_sale_reports` | reports | `reports:read` |
| `view_sale_return_reports` | reports | `reports:read` |
| `view_stock_reports` | reports | `reports:read` |
| `view_stock_transfer_reports` | reports | `reports:read` |
| `view_transaction_reports` | reports | `reports:read` |
| `view_withdrawal_reports` | reports | `reports:read` |

## Step 21: Dashboard, daily closing, profit and loss

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `download_daily_closings` | closing_statements | `closing:export` |
| `generate_daily_closing_profit_loss_pdf` | closing_statements | `profit:export` |
| `view_balance_sheets` | closing_statements | `closing:read` |
| `view_daily_closing_balance` | closing_statements | `closing:read` |
| `view_daily_closing_profit_loss` | closing_statements | `profit:read` |
| `view_daily_closings` | closing_statements | `closing:read` |
| `view_dashboard_purchase_sale_and_return_overviews` | dashboards | `dashboard:read` |
| `view_dashboard_purchases_and_sales_graph` | dashboards | `dashboard:read` |
| `view_dashboard_sent_and_received_graph` | dashboards | `dashboard:read` |
| `view_dashboard_statistics` | dashboards | `dashboard:read` |
| `view_dashboard_top_sell_customer_graph` | dashboards | `dashboard:read` |
| `view_dashboard_top_sell_products_graph` | dashboards | `dashboard:read` |
| `generate_profit_loss_pdf` | reports | `profit:export` |
| `view_profit_loss_reports` | reports | `profit:read` |

## Step 22: Attendance

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_break_times` | hrm_attendance | `attendance:write` |
| `create_work_shifts` | hrm_attendance | `attendance:write` |
| `delete_break_times` | hrm_attendance | `attendance:delete` |
| `delete_work_shifts` | hrm_attendance | `attendance:delete` |
| `update_break_times` | hrm_attendance | `attendance:write` |
| `update_work_shifts` | hrm_attendance | `attendance:write` |
| `view_break_times` | hrm_attendance | `attendance:read` |
| `view_work_shifts` | hrm_attendance | `attendance:read` |
| `create_attendance_requests` | hrm_attendances | `attendance:write` |
| `create_attendances` | hrm_attendances | `attendance:write` |
| `delete_attendance_requests` | hrm_attendances | `attendance:delete` |
| `delete_attendances` | hrm_attendances | `attendance:delete` |
| `punch_details_attendances` | hrm_attendances | `attendance:read` |
| `report_attendances` | hrm_attendances | `attendance:read` |
| `update_attendance_requests` | hrm_attendances | `attendance:write` |
| `update_attendance_requests_status` | hrm_attendances | `attendance:write` |
| `update_attendances` | hrm_attendances | `attendance:write` |
| `view_attendance_requests` | hrm_attendances | `attendance:read` |
| `view_attendances` | hrm_attendances | `attendance:read` |
| `attendance_stats_employees` | hrm_employees | `attendance:read` |
| `leave_summary_employees` | hrm_employees | `attendance:read` |
| `summary_employees` | hrm_employees | `attendance:read` |
| `update_attendance_settings` | settings | `attendance:write` |
| `view_attendance_settings` | settings | `attendance:read` |

## Step 23: Leave, holidays, events, announcements, assets

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_announcements` | hrm_announcements | `announcements:write` |
| `delete_announcements` | hrm_announcements | `announcements:delete` |
| `update_announcements` | hrm_announcements | `announcements:write` |
| `view_announcements` | hrm_announcements | `announcements:read` |
| `assign_assets` | hrm_assets | `assets:assign` |
| `create_asset_categories` | hrm_assets | `assets:write` |
| `create_assets` | hrm_assets | `assets:write` |
| `delete_asset_categories` | hrm_assets | `assets:delete` |
| `delete_assets` | hrm_assets | `assets:delete` |
| `history_assets` | hrm_assets | `assets:read` |
| `return_assets` | hrm_assets | `assets:read` |
| `update_asset_categories` | hrm_assets | `assets:write` |
| `update_assets` | hrm_assets | `assets:write` |
| `view_asset_categories` | hrm_assets | `assets:read` |
| `view_assets` | hrm_assets | `assets:read` |
| `leave_allowances_employees` | hrm_employees | `leave:read` |
| `create_events` | hrm_events | `events:write` |
| `delete_events` | hrm_events | `events:delete` |
| `update_events` | hrm_events | `events:write` |
| `view_events` | hrm_events | `events:read` |
| `create_holidays` | hrm_holidays | `holidays:write` |
| `delete_holidays` | hrm_holidays | `holidays:delete` |
| `update_holidays` | hrm_holidays | `holidays:write` |
| `view_holidays` | hrm_holidays | `holidays:read` |
| `create_leave_requests` | hrm_leaves | `leave:write` |
| `create_leave_types` | hrm_leaves | `leave:write` |
| `delete_leave_requests` | hrm_leaves | `leave:delete` |
| `delete_leave_types` | hrm_leaves | `leave:delete` |
| `update_leave_requests` | hrm_leaves | `leave:write` |
| `update_leave_types` | hrm_leaves | `leave:write` |
| `view_leave_requests` | hrm_leaves | `leave:read` |
| `view_leave_types` | hrm_leaves | `leave:read` |
| `assign_leave_settings` | settings | `leave:assign` |
| `update_leave_settings` | settings | `leave:write` |
| `view_leave_settings` | settings | `leave:read` |

## Step 24: Payroll and payslips

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `default_payrun_types` | hrm_payrun | `payroll:write` |
| `update_default_payrun_types` | hrm_payrun | `payroll:write` |
| `create_beneficiaries` | payroll | `payroll:write` |
| `default_beneficiary_values` | payroll | `payroll:write` |
| `default_preview_payruns` | payroll | `payroll:write` |
| `delete_beneficiaries` | payroll | `payroll:delete` |
| `download_payslips` | payroll | `payroll:export` |
| `progress_payruns` | payroll | `payroll:read` |
| `run_default_payruns` | payroll | `payroll:write` |
| `send_all_payruns` | payroll | `payroll:send` |
| `send_payslips` | payroll | `payroll:send` |
| `update_beneficiaries` | payroll | `payroll:write` |
| `update_default_beneficiary_values` | payroll | `payroll:write` |
| `view_beneficiaries` | payroll | `payroll:read` |
| `view_payruns` | payroll | `payroll:read` |
| `view_payslips` | payroll | `payroll:read` |
| `update_payrun_settings` | settings | `payroll:write` |
| `view_payrun_settings` | settings | `payroll:read` |

## Step 25: Online orders, online payments, order confirmation

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_order_confirmation_options` | order_confirmation_options | `order_confirmations:write` |
| `delete_order_confirmation_options` | order_confirmation_options | `order_confirmations:delete` |
| `update_order_confirmation_options` | order_confirmation_options | `order_confirmations:write` |
| `view_order_confirmation_options` | order_confirmation_options | `order_confirmations:read` |
| `create_order_confirmations` | order_confirmations | `order_confirmations:write` |
| `delete_order_confirmations` | order_confirmations | `order_confirmations:delete` |
| `update_order_confirmation_deliveries` | order_confirmations | `order_confirmations:write` |
| `update_order_confirmations` | order_confirmations | `order_confirmations:write` |
| `view_order_confirmations` | order_confirmations | `order_confirmations:read` |
| `approved_order_status` | orders | `orders:approve` |
| `create_order_items` | orders | `orders:write` |
| `delete_order_items` | orders | `orders:delete` |
| `received_order_amount` | orders | `orders:receive` |
| `status_orders_check_sslcommerz` | orders | `orders:write` |
| `update_order_gift_item_variant` | orders | `orders:write` |
| `update_order_item_variant` | orders | `orders:write` |
| `update_order_status` | orders | `orders:write` |
| `view_order_details` | orders | `orders:read` |
| `view_orders` | orders | `orders:read` |

## Step 26: Coupons, offers, loyalty (elite), EMI, pre-owned, sell-device requests

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_coupons` | coupons | `coupons:write` |
| `delete_coupons` | coupons | `coupons:delete` |
| `status_update_coupons` | coupons | `coupons:write` |
| `update_coupons` | coupons | `coupons:write` |
| `view_coupons` | coupons | `coupons:read` |
| `create_elites` | elites | `elites:write` |
| `delete_elites` | elites | `elites:delete` |
| `update_elites` | elites | `elites:write` |
| `view_elites` | elites | `elites:read` |
| `create_emi_banks` | emi_banks | `emi_banks:write` |
| `delete_emi_banks` | emi_banks | `emi_banks:delete` |
| `update_emi_banks` | emi_banks | `emi_banks:write` |
| `view_emi_banks` | emi_banks | `emi_banks:read` |
| `create_offers` | offers | `offers:write` |
| `delete_offers` | offers | `offers:delete` |
| `update_offers` | offers | `offers:write` |
| `view_offers` | offers | `offers:read` |
| `create_pre_owned_products` | pre_owneds_products | `pre_owned:write` |
| `delete_pre_owned_products` | pre_owneds_products | `pre_owned:delete` |
| `update_pre_owned_products` | pre_owneds_products | `pre_owned:write` |
| `update_status_pre_owned_products` | pre_owneds_products | `pre_owned:write` |
| `view_pre_owned_products` | pre_owneds_products | `pre_owned:read` |
| `delete_sell_device_requests` | sell_device_requests | `sell_device_requests:delete` |
| `update_sell_device_requests` | sell_device_requests | `sell_device_requests:write` |
| `view_sell_device_requests` | sell_device_requests | `sell_device_requests:read` |

## Step 27: Storefront content (CMS), recruitment, search index, cache refresh

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_blog_categories` | blog_categories | `blog_categories:write` |
| `delete_blog_categories` | blog_categories | `blog_categories:delete` |
| `update_blog_categories` | blog_categories | `blog_categories:write` |
| `view_blog_categories` | blog_categories | `blog_categories:read` |
| `create_blog_posts` | blog_posts | `blog_posts:write` |
| `delete_blog_posts` | blog_posts | `blog_posts:delete` |
| `toggle_blog_posts` | blog_posts | `blog_posts:write` |
| `update_blog_posts` | blog_posts | `blog_posts:write` |
| `view_blog_posts` | blog_posts | `blog_posts:read` |
| `create_blog_tags` | blog_tags | `blog_tags:write` |
| `delete_blog_tags` | blog_tags | `blog_tags:delete` |
| `update_blog_tags` | blog_tags | `blog_tags:write` |
| `view_blog_tags` | blog_tags | `blog_tags:read` |
| `create_blogs` | blogs | `blogs:write` |
| `delete_blogs` | blogs | `blogs:delete` |
| `update_blogs` | blogs | `blogs:write` |
| `view_blogs` | blogs | `blogs:read` |
| `create_careers` | careers | `careers:write` |
| `delete_careers` | careers | `careers:delete` |
| `update_career_status` | careers | `careers:write` |
| `update_careers` | careers | `careers:write` |
| `view_career_applicants` | careers | `careers:read` |
| `view_careers` | careers | `careers:read` |
| `active_faq_categories` | faq_categories | `faq_categories:read` |
| `create_faq_categories` | faq_categories | `faq_categories:write` |
| `delete_faq_categories` | faq_categories | `faq_categories:delete` |
| `update_faq_categories` | faq_categories | `faq_categories:write` |
| `view_faq_categories` | faq_categories | `faq_categories:read` |
| `create_faqs` | faqs | `faqs:write` |
| `delete_faqs` | faqs | `faqs:delete` |
| `update_faqs` | faqs | `faqs:write` |
| `view_faqs` | faqs | `faqs:read` |
| `create_news` | news | `news:write` |
| `delete_news` | news | `news:delete` |
| `update_news` | news | `news:write` |
| `view_news` | news | `news:read` |
| `create_our_teams` | our_teams | `our_teams:write` |
| `delete_our_teams` | our_teams | `our_teams:delete` |
| `update_our_teams` | our_teams | `our_teams:write` |
| `view_our_teams` | our_teams | `our_teams:read` |
| `create_outlets` | outlets | `outlets:write` |
| `delete_outlets` | outlets | `outlets:delete` |
| `update_outlets` | outlets | `outlets:write` |
| `view_outlets` | outlets | `outlets:read` |
| `update_all_pages` | pages | `pages:write` |
| `view_all_pages` | pages | `pages:read` |
| `create_popup_dialogs` | popup_dialogs | `popup_dialogs:write` |
| `delete_popup_dialogs` | popup_dialogs | `popup_dialogs:delete` |
| `update_popup_dialogs` | popup_dialogs | `popup_dialogs:write` |
| `view_popup_dialogs` | popup_dialogs | `popup_dialogs:read` |
| `create_reels_videos` | reels_videos | `reels_videos:write` |
| `delete_reels_videos` | reels_videos | `reels_videos:delete` |
| `update_reels_videos` | reels_videos | `reels_videos:write` |
| `view_reels_videos` | reels_videos | `reels_videos:read` |
| `create_reviews` | reviews | `reviews:write` |
| `delete_reviews` | reviews | `reviews:delete` |
| `update_reviews` | reviews | `reviews:write` |
| `view_reviews` | reviews | `reviews:read` |
| `create_pages` | seo | `pages:write` |
| `create_tekzo_pages` | seo | `pages:write` |
| `delete_pages` | seo | `pages:delete` |
| `delete_tekzo_pages` | seo | `pages:delete` |
| `update_page_blocks` | seo | `pages:write` |
| `update_pages` | seo | `pages:write` |
| `update_tekzo_pages` | seo | `pages:write` |
| `view_page_blocks` | seo | `pages:read` |
| `view_pages` | seo | `pages:read` |
| `view_tekzo_pages` | seo | `pages:read` |
| `create_sliders` | sliders | `sliders:write` |
| `delete_sliders` | sliders | `sliders:delete` |
| `status_update_sliders` | sliders | `sliders:write` |
| `update_sliders` | sliders | `sliders:write` |
| `view_sliders` | sliders | `sliders:read` |

## Step 28: Couriers, fraud check, delivery charges, telesales

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `create_pathao_order` | couriers | `couriers:write` |
| `create_redx_order` | couriers | `couriers:write` |
| `create_steadfast_order` | couriers | `couriers:write` |
| `import_steadfast_orders` | couriers | `couriers:import` |
| `sync_pathao_orders` | couriers | `couriers:sync` |
| `view_bdcourier_check_fraud` | couriers | `couriers:read` |
| `view_bdcourier_check_fraud_api` | couriers | `couriers:read` |
| `view_courier_orders` | couriers | `couriers:read` |
| `view_pathao_areas` | couriers | `couriers:read` |
| `view_pathao_cities` | couriers | `couriers:read` |
| `view_pathao_orders` | couriers | `couriers:read` |
| `view_pathao_stores` | couriers | `couriers:read` |
| `view_pathao_trackings` | couriers | `couriers:read` |
| `view_pathao_zones` | couriers | `couriers:read` |
| `view_redx_areas` | couriers | `couriers:read` |
| `view_redx_orders` | couriers | `couriers:read` |
| `view_redx_stores` | couriers | `couriers:read` |
| `view_redx_trackings` | couriers | `couriers:read` |
| `view_steadfast_districts` | couriers | `couriers:read` |
| `view_steadfast_orders` | couriers | `couriers:read` |
| `view_steadfast_thanas` | couriers | `couriers:read` |
| `view_steadfast_trackings` | couriers | `couriers:read` |
| `update_area_shipping_charges` | settings | `delivery:write` |
| `update_delivery_charge_settings` | settings | `delivery:write` |
| `view_area_shipping_charges` | settings | `delivery:read` |
| `view_delivery_charge_settings` | settings | `delivery:read` |
| `create_telesale_results` | telesale_results | `telesale_results:write` |
| `delete_telesale_results` | telesale_results | `telesale_results:delete` |
| `update_telesale_results` | telesale_results | `telesale_results:write` |
| `view_telesale_results` | telesale_results | `telesale_results:read` |
| `create_telesales` | telesales | `telesales:write` |
| `delete_telesales` | telesales | `telesales:delete` |
| `update_telesales` | telesales | `telesales:write` |
| `view_telesales` | telesales | `telesales:read` |

## Step 29: Chat inbox (WhatsApp, Messenger, Instagram)

| Laravel permission | Laravel group | Suggested NestJS permission |
|---|---|---|
| `assign_chat_conversations` | chat | `chat:assign` |
| `assign_team_chat_conversations` | chat | `chat:assign` |
| `attach_contact_chat_conversations` | chat | `chat:write` |
| `claim_chat_conversations` | chat | `chat:assign` |
| `close_chat_conversations` | chat | `chat:close` |
| `create_chat_labels` | chat | `chat:write` |
| `create_chat_messages` | chat | `chat:write` |
| `create_chat_teams` | chat | `chat:write` |
| `delete_chat_teams` | chat | `chat:delete` |
| `labels_chat_conversations` | chat | `chat:write` |
| `priority_chat_conversations` | chat | `chat:write` |
| `reassign_chat_conversations` | chat | `chat:assign` |
| `reopen_chat_conversations` | chat | `chat:close` |
| `sync_whatsapp_templates` | chat | `chat:sync` |
| `update_chat_teams` | chat | `chat:write` |
| `view_chat_conversations` | chat | `chat:read` |
| `view_chat_labels` | chat | `chat:read` |
| `view_chat_messages` | chat | `chat:read` |
| `view_chat_teams` | chat | `chat:read` |
| `view_whatsapp_templates` | chat | `chat:read` |
