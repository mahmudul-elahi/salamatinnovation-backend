# Coverage: Laravel tables → steps

**195 tables** used by salamat-pos (migrations + models + raw queries), each in exactly one step.
Created by: `salamat-pos` = its own migrations; `storefront (tekzo-api)` = the storefront's migrations; `legacy (no migration)` = exists in the live DB from an older system, no migration in either app (read its columns from the live DB in step 30).
`not in live DB` = referenced by code but missing from the live database.

## Step 01: Project foundation

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `cache` | salamat-pos | raw query |  |
| `cache_locks` | salamat-pos | raw query |  |
| `job_batches` | salamat-pos | raw query |  |

## Step 02: Authentication

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `password_reset_tokens` | legacy (no migration) | raw query |  |
| `users` | salamat-pos | `User` |  |

## Step 03: Roles, permissions, audit log

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `permission_role` | salamat-pos | raw query |  |
| `permissions` | salamat-pos | `Permission/Permission` |  |
| `role_user` | salamat-pos | raw query |  |
| `roles` | salamat-pos | `Role/Role` |  |

## Step 04: Branches (Laravel shops, warehouses, online stores)

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `tenant_user` | salamat-pos | raw query |  |
| `tenants` | salamat-pos | `Tenant/Tenant` |  |

## Step 05: Employees and HR setup

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `departments` | salamat-pos | `Hrm/Department` |  |
| `designations` | salamat-pos | `Hrm/Designation` |  |
| `employee_departments` | salamat-pos | `Hrm/EmployeeDepartment` |  |
| `employee_designations` | salamat-pos | `Hrm/EmployeeDesignation` |  |
| `employee_profiles` | salamat-pos | `Hrm/EmployeeProfile` |  |
| `employee_salaries` | salamat-pos | `Hrm/EmployeeSalary` |  |
| `employee_status` | salamat-pos | `Hrm/EmployeeStatusHistory` |  |
| `employee_statuses` | salamat-pos | `Hrm/EmployeeStatus` |  |
| `work_shifts` | salamat-pos | `Hrm/WorkShift` |  |

## Step 06: User accounts, profile, employee details

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `customer_profiles` | salamat-pos | raw query |  |
| `employee_contacts` | salamat-pos | `Hrm/EmployeeContact` |  |
| `employee_documents` | salamat-pos | `Hrm/EmployeeDocument` |  |
| `user_profiles` | legacy (no migration) | `Common/User/UserProfile` |  |

## Step 07: Settings, document numbering, payment methods, lookups

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `customizations` | salamat-pos | `Customization/Customization` |  |
| `features` | legacy (no migration) | `Landlord/Feature/Feature` | not in live DB |
| `payment_methods` | salamat-pos | `Pos/PaymentMethod/PaymentMethod`, `Tenant/PaymentMethod/PaymentMethod` |  |
| `settings` | salamat-pos | `Setting/Setting` |  |
| `widgets` | salamat-pos | `Pos/Widget/Widget` |  |

## Step 08: Files and media library

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `attachments` | salamat-pos | `Pos/Attachment/Attachment` | ✅ per-module `fileId` columns (step 30 moves each row) |
| `media` | salamat-pos | raw query | ✅ `files` |
| `media_folders` | salamat-pos | `Ecommerce/MediaFolder/MediaFolder` | ✅ `file_folders` |

## Step 10: Notifications, realtime, email templates, languages

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `notifications` | salamat-pos | raw query |  |
| `template_types` | salamat-pos | `Template/TemplateType` |  |
| `templates` | salamat-pos | `Template/Template` |  |

## Step 11: Contacts and partners

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `areas` | salamat-pos | `Pos/Address/Area` |  |
| `cart_items` | storefront (tekzo-api) | raw query |  |
| `carts` | storefront (tekzo-api) | raw query |  |
| `contacts` | salamat-pos | `Pos/Contact/Contact` |  |
| `countries` | salamat-pos | `Pos/Country/Country` |  |
| `customer_addresses` | legacy (no migration) | `Pos/Address/CustomerAddress` |  |
| `customers` | salamat-pos | `Customer/Customer` |  |
| `new_districts` | legacy (no migration) | `Pos/Address/NewDistrict` |  |
| `offline_customers` | legacy (no migration) | `Pos/Partners/OfflineCustomer` |  |
| `partners` | legacy (no migration) | `Pos/Partners/Partners` |  |
| `party_mappings` | salamat-pos | `Pos/PartyMapping/PartyMapping` |  |
| `supplier_tenant` | salamat-pos | raw query |  |
| `suppliers` | salamat-pos | `Pos/Supplier/Supplier` |  |
| `wishlist_items` | storefront (tekzo-api) | raw query |  |
| `wishlists` | storefront (tekzo-api) | raw query |  |

## Step 12: Catalog: categories, brands, attributes, products, variants, prices

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `attribute_values` | legacy (no migration) | `Pos/Product/AttributeValue`, `Attribute/AttributeValue` |  |
| `attributes` | legacy (no migration) | `Pos/Product/Attribute`, `Attribute/Attribute` |  |
| `brands` | salamat-pos | `Landlord/Brand/Brand` |  |
| `categories` | salamat-pos | `Landlord/Category/Category` |  |
| `colors` | legacy (no migration) | raw query |  |
| `product_attributes` | legacy (no migration) | `Pos/Product/ProductAttribute` |  |
| `product_variants` | salamat-pos | `Pos/Product/ProductVariant` |  |
| `products` | salamat-pos | `Pos/Product/Product` |  |
| `variant_attribute_values` | legacy (no migration) | raw query |  |
| `variant_inventories` | legacy (no migration) | `Pos/Product/VariantInventory` |  |
| `variant_prices` | legacy (no migration) | `Pos/Product/VariantPrice` |  |

## Step 13: Product content: specs, SEO, images, care, gifts, barcodes

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `barcodes` | legacy (no migration) | `Pos/Product/Barcode` |  |
| `cares` | salamat-pos | `Pos/Care/Care` |  |
| `gift_product_variants` | salamat-pos | `Product/GiftProductVariant` |  |
| `gift_products` | salamat-pos | `Product/GiftProduct` |  |
| `long_descriptions` | salamat-pos | `Pos/Description/LongDescription` |  |
| `product_cares` | salamat-pos | `Pos/Product/ProductCare` |  |
| `product_images` | legacy (no migration) | `Pos/Product/ProductImage` |  |
| `product_specifications` | salamat-pos | `Pos/ProductSpecification/ProductSpecification` |  |
| `product_videos` | salamat-pos | `Pos/Product/ProductVideo` |  |
| `seo` | salamat-pos | `Pos/Seo/Seo` |  |
| `specification_groups` | salamat-pos | `Pos/SpecificationGroup/SpecificationGroup` |  |

## Step 14: Inventory and serials/IMEI

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `damage_product_items` | salamat-pos | `Pos/DamageProduct/DamageProductItem` |  |
| `damage_products` | salamat-pos | `Pos/DamageProduct/DamageProduct` |  |
| `product_serials` | salamat-pos | `Pos/Product/ProductSerial` |  |
| `sale_product_temps` | salamat-pos | `Pos/Sale/SaleProductTemp` |  |
| `stock_transfer_items` | salamat-pos | `Pos/StockTransfer/StockTransferItem` |  |
| `stock_transfers` | salamat-pos | `Pos/StockTransfer/StockTransfer` |  |
| `stocks` | salamat-pos | `Pos/Stock/Stock` |  |
| `tenant_product_serials` | salamat-pos | `Pos/Product/TenantProductSerial` |  |

## Step 15: Accounting core: ledger, transactions, payments, advances

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `ledger_transactions` | salamat-pos | raw query |  |
| `ledgers` | salamat-pos | `Pos/Ledger/Ledger` |  |
| `transactions` | salamat-pos | `Pos/Transaction/Transaction` |  |

## Step 16: Income, expense, investment, directors, cash transfers

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `advance_credits` | salamat-pos | `Tenant/Balance/AdvanceCredit` |  |
| `cash_transfers` | salamat-pos | `Pos/CashTransfer/CashTransfer` |  |
| `expense_categories` | salamat-pos | `Pos/Expense/ExpenseCategory` |  |
| `expenses` | salamat-pos | `Pos/Expense/Expense` |  |
| `income_categories` | salamat-pos | `Pos/Income/IncomeCategory` |  |
| `incomes` | salamat-pos | `Pos/Income/Income` |  |
| `investment_categories` | salamat-pos | `Pos/Investment/InvestmentCategory` |  |
| `investments` | salamat-pos | `Pos/Investment/Investment` |  |

## Step 17: Purchases and purchase returns

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `purchase_items` | salamat-pos | `Pos/Purchase/PurchaseItem` |  |
| `purchase_return_items` | salamat-pos | `Pos/PurchaseReturn/PurchaseReturnItem` |  |
| `purchase_returns` | salamat-pos | `Pos/PurchaseReturn/PurchaseReturn` |  |
| `purchases` | salamat-pos | `Pos/Purchase/Purchase` |  |

## Step 18: Sales checkout (POS)

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `sale_items` | salamat-pos | `Pos/Sale/SaleItem` |  |
| `sales` | salamat-pos | `Pos/Sale/Sale` |  |

## Step 19: Sale returns, exchanges, warranty, product verification

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `claims` | legacy (no migration) | `Ecommerce/Warranty/Warranty` |  |
| `product_verifies` | legacy (no migration) | `Ecommerce/ProductVerify/ProductVerify` |  |
| `sale_return_items` | salamat-pos | `Pos/SaleReturn/SaleReturnItem` |  |
| `sale_returns` | salamat-pos | `Pos/SaleReturn/SaleReturn` |  |
| `warranty_claims` | salamat-pos | `Ecommerce/Warranty/WarrantyClaim` |  |

## Step 21: Dashboard, daily closing, profit and loss

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `profit_loss_summaries` | salamat-pos | `Pos/ProfitLoss/ProfitLossSummary` |  |

## Step 22: Attendance

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `attendance_breaks` | salamat-pos | `Hrm/AttendanceBreak` |  |
| `attendance_details` | salamat-pos | `Hrm/AttendanceDetail` |  |
| `attendance_requests` | salamat-pos | `Hrm/AttendanceRequest` |  |
| `attendances` | salamat-pos | `Hrm/Attendance` |  |
| `break_times` | salamat-pos | `Hrm/BreakTime` |  |
| `work_shift_break_time` | salamat-pos | raw query |  |
| `work_shift_department` | salamat-pos | raw query |  |
| `work_shift_schedules` | salamat-pos | `Hrm/WorkShiftSchedule` |  |
| `work_shift_user` | salamat-pos | raw query |  |

## Step 23: Leave, holidays, events, announcements, assets

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `announcement_department` | salamat-pos | raw query |  |
| `announcements` | salamat-pos | `Hrm/Announcement` |  |
| `asset_assignments` | salamat-pos | `Hrm/AssetAssignment` |  |
| `asset_categories` | salamat-pos | `Hrm/AssetCategory` |  |
| `assets` | salamat-pos | `Hrm/Asset` |  |
| `employee_leaves` | salamat-pos | `Hrm/EmployeeLeave` |  |
| `event_department` | salamat-pos | raw query |  |
| `event_user` | salamat-pos | raw query |  |
| `events` | salamat-pos | `Hrm/Event` |  |
| `holidays` | salamat-pos | `Hrm/Holiday` |  |
| `leave_requests` | salamat-pos | `Hrm/LeaveRequest` |  |
| `leave_types` | salamat-pos | `Hrm/LeaveType` |  |

## Step 24: Payroll and payslips

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `beneficiaries` | salamat-pos | `Hrm/Beneficiary` |  |
| `beneficiary_values` | salamat-pos | `Hrm/BeneficiaryValue` |  |
| `payrun_types` | salamat-pos | `Hrm/PayrunType` |  |
| `payruns` | salamat-pos | `Hrm/Payrun` |  |
| `payslip_items` | salamat-pos | `Hrm/PayslipItem` |  |
| `payslips` | salamat-pos | `Hrm/Payslip` |  |

## Step 25: Online orders, online payments, order confirmation

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `order_confirmation_items` | salamat-pos | `Pos/OrderConfirmation/OrderConfirmationItem` |  |
| `order_confirmation_options` | salamat-pos | `Pos/OrderConfirmation/OrderConfirmationOption` |  |
| `order_confirmations` | salamat-pos | `Pos/OrderConfirmation/OrderConfirmation` |  |
| `order_lists` | salamat-pos | `Ecommerce/Order/OrderList` |  |
| `order_payment_histories` | storefront (tekzo-api) | `Ecommerce/Order/OrderPaymentHistory` |  |
| `orders` | legacy (no migration) | `Ecommerce/Order/Order` |  |

## Step 26: Coupons, offers, loyalty (elite), EMI, pre-owned, sell-device requests

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `contact_elite_histories` | storefront (tekzo-api) | `Ecommerce/Elite/ContactEliteHistory` |  |
| `coupon_customer_scopes` | salamat-pos | `Coupon/CouponCustomerScope` |  |
| `coupon_product` | salamat-pos | raw query |  |
| `coupon_product_scopes` | salamat-pos | `Coupon/CouponProductScope` |  |
| `coupon_products` | legacy (no migration) | `Coupon/CouponProduct` | not in live DB |
| `customer_coupon_logs` | salamat-pos | `Coupon/CustomerCouponLog` |  |
| `customer_levels` | salamat-pos | `Coupon/CustomerLevel` |  |
| `elites` | salamat-pos | `Ecommerce/Elite/Elite` |  |
| `emi_banks` | salamat-pos | `Ecommerce/Emi/EmiBank` |  |
| `emi_tenures` | salamat-pos | `Ecommerce/Emi/EmiTenure` |  |
| `new_coupons` | salamat-pos | `Coupon/NewCoupon` |  |
| `offer_products` | salamat-pos | `Ecommerce/Offer/OfferProduct` |  |
| `offers` | salamat-pos | `Ecommerce/Offer/Offer` |  |
| `point_transactions` | storefront (tekzo-api) | `Ecommerce/Elite/PointTransaction` |  |
| `pre_owned_attributes` | salamat-pos | `PreOwned/PreOwnedAttribute` |  |
| `pre_owned_cares` | salamat-pos | `PreOwned/PreOwnedCare` |  |
| `pre_owned_images` | salamat-pos | `PreOwned/PreOwnedImage` |  |
| `pre_owned_product_seos` | salamat-pos | `PreOwned/PreOwnedProductSeo` |  |
| `pre_owneds` | salamat-pos | `PreOwned/PreOwned` |  |
| `sell_device_request_features` | storefront (tekzo-api) | `SellDeviceRequest/SellDeviceRequestFeature` |  |
| `sell_device_request_images` | storefront (tekzo-api) | `SellDeviceRequest/SellDeviceRequestImage` |  |
| `sell_device_requests` | storefront (tekzo-api) | `SellDeviceRequest/SellDeviceRequest` |  |

## Step 27: Storefront content (CMS), recruitment, search index, cache refresh

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `blog_categories` | salamat-pos | `Pos/Blog/BlogCategory` |  |
| `blog_post_tags` | salamat-pos | raw query |  |
| `blog_post_views` | salamat-pos | `Pos/Blog/BlogPostView` |  |
| `blog_posts` | salamat-pos | `Pos/Blog/BlogPost` |  |
| `blog_tags` | salamat-pos | `Pos/Blog/BlogTag` |  |
| `career_applies` | legacy (no migration) | `Ecommerce/Career/CareerApplie` |  |
| `careers` | legacy (no migration) | `Ecommerce/Career/Career` |  |
| `entry_jobs` | legacy (no migration) | `Pos/EntryJob` | not in live DB |
| `faq_categories` | salamat-pos | `Ecommerce/Faq/FaqCategory` |  |
| `faqs` | salamat-pos | `Ecommerce/Faq/Faq` |  |
| `job_applications` | legacy (no migration) | `Pos/JobApplication` | not in live DB |
| `news` | salamat-pos | `Pos/News/News` |  |
| `news_and_faqs` | salamat-pos | raw query | not in live DB |
| `our_teams` | salamat-pos | `Ecommerce/OurTeam/OurTeam` |  |
| `outlet_images` | salamat-pos | `Ecommerce/Outlet/OutletImage` |  |
| `outlets` | salamat-pos | `Ecommerce/Outlet/Outlet` |  |
| `page_blocks` | salamat-pos | `Pos/Page/PageBlock` |  |
| `pages` | salamat-pos | `Pos/Page/Page` |  |
| `popup_dialogs` | salamat-pos | `Ecommerce/PopupDialog/PopupDialog` |  |
| `reels_videos` | salamat-pos | `Ecommerce/Reels/ReelsVideo` |  |
| `reviews` | storefront (tekzo-api) | `Ecommerce/Review/Review` |  |
| `sliders` | salamat-pos | `Ecommerce/Slider/Slider` |  |

## Step 28: Couriers, fraud check, delivery charges, telesales

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `courier_orders` | salamat-pos | `Pos/Courier/CourierOrder` |  |
| `fraud_check_records` | salamat-pos | `Pos/Courier/FraudCheckRecord` |  |
| `telesale_results` | salamat-pos | `Pos/Telesale/TelesaleResult` |  |
| `telesales` | salamat-pos | `Pos/Telesale/Telesale` |  |

## Step 29: Chat inbox (WhatsApp, Messenger, Instagram)

| Table | Created by | Laravel models | Note |
|---|---|---|---|
| `chat_conversation_assignments` | salamat-pos | `Pos/Chat/ChatConversationAssignment` |  |
| `chat_conversation_label` | salamat-pos | raw query |  |
| `chat_conversations` | salamat-pos | `Pos/Chat/ChatConversation` |  |
| `chat_labels` | salamat-pos | `Pos/Chat/ChatLabel` |  |
| `chat_messages` | salamat-pos | `Pos/Chat/ChatMessage` |  |
| `team_user` | salamat-pos | raw query |  |
| `teams` | salamat-pos | `Pos/Chat/Team` |  |
| `whatsapp_conversation_assignments` | salamat-pos | raw query | old name; renamed to chat_* |
| `whatsapp_conversations` | salamat-pos | raw query | old name; renamed to chat_* |
| `whatsapp_messages` | salamat-pos | raw query | old name; renamed to chat_* |
| `whatsapp_templates` | salamat-pos | raw query | old name; renamed to chat_* |

## Live tables not used by salamat-pos

These exist in the live database but no salamat-pos code reads them (legacy system or storefront-only). Not ported; step 30 decides whether to archive them or hand them to the storefront plan.

`agent_conversation_messages`, `agent_conversations`, `bkash_tokens`, `blocked_numbers`, `bulk_variant_children`, `bulk_variants`, `contact_social_accounts`, `contact_us`, `content_blocks`, `corporate_orders`, `coupons`, `custom_shippings`, `dealer_prices`, `dealer_ships`, `districts`, `divisions`, `general_settings`, `inventories`, `main_carts`, `offline_order_lists`, `offline_orders`, `order`, `product_colors`, `product_views`, `regular_prices`, `reply_supports`, `shippings`, `sizes`, `stock_outs`, `sub_categories`, `supports`, `synonyms`, `tags`, `taxes`, `unions`, `upazilas`, `utils`, `variants`, `verification_codes`, `visitors`

Framework tables (`migrations`, `jobs`, `failed_jobs`, `personal_access_tokens`, `cache`, `cache_locks`, `job_batches`) are replaced by Prisma migrations, BullMQ and Redis.
