# Coverage: Laravel background work and support code → steps

Every class in salamat-pos that isn't a route or a table, and where it goes. Taken from `app/Console`, `app/Jobs`, `app/Mail`, `app/Notifications`, `app/Events`, `app/Observers`, `app/Http/Middleware`, `app/Helpers`, `app/Providers`, `routes/console.php`, `routes/channels.php` and `resources/views`.

## Scheduled tasks (`routes/console.php`)
| Laravel | Step | NestJS |
|---|---|---|
| `queue:work --queue=high-priority,high,default` every minute | 01 | BullMQ workers run all the time (worker container) |
| `products:sync-search-index --minutes=15` every 10 min | 27 | not needed: no Meilisearch, the API searches its own list |
| `coupons:expire` daily 00:01 | 26 | dropped: dates decide |
| `AssignEmployeeLeavesJob` monthly (commented out) | 23 | `@Cron('5 0 1 * *')` + manual endpoint |

## Console commands
| Laravel | Step | NestJS |
|---|---|---|
| `stock:recalculate` | 14 | `POST /api/stock/verify` (levels vs movements) |
| `profit-loss:rebuild [--full]` | 21 | not needed: cost stored on each sale line; summary table rebuildable from events |
| `ledger:reconcile-missing-transactions` | 15 | not needed: double-entry journal |
| `products:sync-search-index` | 27 | `POST /api/search/reindex` |
| `coupons:expire` | 26 | dropped |
| `app:online-customer` | 11 | one-off data fix for online customers; port only if still needed (read it in step 30) |
| `app:michael-japan-shift-command` | 30 | one-off purchase with hard-coded serials; **not ported** |

## Queued jobs
| Laravel | Step | NestJS |
|---|---|---|
| `Auth/ForgotPasswordJob`, `Auth/PasswordChangeConfirmationJob` | 02 | `MailService` queue (exists) |
| `Hrm/AssignEmployeeLeavesJob` | 23 | `LeaveGrantService` |
| `Hrm/Payrun/GeneratePayslipJob` (job batches) | 24 | BullMQ `payroll` queue |
| `Product/SyncProductSearchIndexJob` | 27 | outbox topic `search.product` |
| `Report/GenerateDirectorProfilePdfJob` | 16 | `DocumentJob` kind `director.profile` |
| `Report/GenerateExpenseReportPdfJob`, `GenerateStockReportPdfJob`, `GenerateStockStatementPdfJob` | 20 | `DocumentJob` report kinds |
| `Report/GenerateProfitLossPdfJob` | 21 | `DocumentJob` kind `profit.report` |
| `WhatsApp/SendWhatsAppMessageJob`, `Messenger/SendMessengerMessageJob`, `Instagram/SendInstagramMessageJob` | 29 | `chat-outbound` queue |
| `WhatsApp/FetchWhatsAppInboundMediaJob` | 29 | `chat-inbound` queue (media download) |
| `ExpireCouponsJob` | 26 | dropped |

## Emails, notifications, events, observers
| Laravel | Step | NestJS |
|---|---|---|
| `Mail/Auth/ForgotPasswordMail`, `PasswordChangeConfirmationMail` (+ `Mail/Tags/Auth/*`) | 02, 10 | feature mail classes + editable email templates |
| `Mail/Landlord/User/InviteUserMail` (+ `Tags/Landlord/UserInvitationTag`) | 06 | invite email |
| `Mail/Landlord/Test/TestMail` | 07 | `POST /api/settings/email/test` |
| `Mail/Hrm/Employee/WelcomeEmployeeMail` (`mail/hrm/employee/welcome`) | 05 | employee invite email (exists) |
| `Mail/Hrm/Payrun/PayslipMail` (`mail/hrm/payslip`) | 24 | payslip email |
| `Notifications/Hrm/AnnouncementNotification`, `EventNotification`, `LeaveStatusNotification` | 23 | `NotificationsService.notify` |
| `Notifications/Hrm/AttendanceRequestStatusNotification` | 22 | `NotificationsService.notify` |
| `Events/Chat/ChatMessageReceived`, `ChatMessageStatusUpdated`, `ChatConversationAssigned` + `routes/channels.php` | 29 | gateway events and rooms |
| `Observers/OrderObserver` (points on Complete) | 26 | `LoyaltyService.sync` |
| `Observers/ProductObserver` (search index) | 27 | dropped with Meilisearch |
| `Helpers/Traits/RevalidatesFrontendTrait` (storefront cache refresh on 18 models) | 27 | `cms/refresh`: audit listener → BullMQ queue |

## Middleware, providers, helpers
| Laravel | Step | NestJS |
|---|---|---|
| `AuthorizeMiddleware`, `PermissionMiddleware`, `RouteToPermissionStringTrait`, `Helpers/*/AuthorizeHelper` | 03 | `PermissionsGuard` + `@RequirePermissions` (exists) |
| `EnsureUserBelongsToTenant`, `Rules/UserBelongsToTenant`, `Scopes/TenantScope`, `Models/Traits/Relationship/BelongToTenant`, `TenantServiceProvider`, `Domain/*TenantFinder`, `Helpers/Global/TenantHelper` | 04 | `BranchContextGuard` + `BranchScope` (exists) |
| `EmailConfigurationCheckMiddleware`, `Helpers/Setting/SetEmailConfig`, `Services/Setting/EmailSettingService` | 07 | `MailTransportService` uses the `email` settings group, else `SMTP_*`; `MailService.isConfigured()` |
| `ReplaceCdnUrl` middleware, `Helpers/Traits/S3ToLocalPathTrait` | 08 | `FilesService.url()` |
| `Helpers/Global/ResponseHelper`, `Exceptions/*` | 01 | interceptor + exception filter (exist) |
| `Helpers/Global/RouteHelper` (`include_route_files`) | 01 | Nest modules |
| `Helpers/Global/ExportBuilderHelper`, `Exports/ExportBuilder`, `Imports/ImportHeadingValidation`, `Helpers/Traits/ImportFailedTrait` | 09 | `ExcelService`, `ExcelImportService` |
| `Helpers/Traits/DateRangeHelper` | 20 | `common/date-range.ts` |
| `Helpers/General/SettingHelper`, `Global/SettingHelperHelper`, `Repositories/Settings/SettingRepository` | 07 | `SettingsService` |
| `Helpers/General/AddressHelper` | 11 | geo service |
| `Helpers/Notification/NotificationHelper`, `TagHelper` | 10 | notifications + template placeholders |
| `Helpers/Traits/InstanceCreatorTrait`, `Services/BaseService`, `Services/Traits/HasAttrs`, `HasWhen`, `Repositories/BaseRepository`, `Filters/BaseFilter` + all `Filters/**` | each step | plain services, DTO-based filters per module |
| `Providers/MacroServiceProvider` (`BelongsToMany::toOne` → `Models/Macro/BelongsToOne`) | — | not needed with Prisma |
| `Providers/BroadcastServiceProvider` | 10 | realtime gateway |
| `Library/SslCommerz/*` | 25 | `PaymentGateway` SSLCommerz adapter |
| `Services/Auth/RegisterService`, `Requests/Auth/RegisterRequest`, web route `register` | 10 | old SaaS sign-up; not ported unless the owners want public sign-up |
| `Models/Landlord/Feature/Feature` (plans; table `features` doesn't exist) | — | dead code, not ported |
| `Services/Customization/CustomizationService`, model `Customization` | 07, 22–24, 28 | settings groups (`SettingsService`); the attendance and delivery groups come with steps 22–24 and 28 |
| `laravel/ai` + `agent_conversations` tables (no code uses them) | 29 | not ported; optional AI features later |
| `ralphjsmit/laravel-seo` | 13 | `Seo` table |
| `milon/barcode` | 13 | `bwip-js` |
| `barryvdh/laravel-dompdf` + `resources/views/pdf/*` | 09 | pdfmake templates (full list in step 09) |
| `azmolla/fraud-checker-bd-courier-laravel` | 28 | dropped: `fraud-check.service.ts` uses our parcels and bdcourier.com |
| `spatie/laravel-medialibrary` (`resources/views/spatie/*`) | 08 | `FilesService` |
| `maatwebsite/excel` | 09 | `exceljs` |
| `lang/en/*.php`, `Common/Language/LanguageController` | 10 | frontend translations or `GET /api/languages/:locale` |

## Enums
| Laravel | Step | NestJS |
|---|---|---|
| `CustomerTypeEnum` (Dealer 1, Retailer 2, B2B 3, Consumer 4, Franchise 5) | 11 | `CustomerType` |
| `ProductStatusEnum` (Inactive … Featured) | 12 | `ProductStatus` + `ProductDisplayFlag` |
| `StatusEnum` (Inactive 0 … Hold 14; used by orders, warranty, sliders…) | 25 and others | one enum per use: `OrderStatus`, `ReviewStatus`, `isActive` |
| `OnlinePaymentStatusEnum` (Pending 0 … Refunded 8) | 25 | `OnlinePaymentStatus` |

## Settings keys found in code
| Group | Keys | Step |
|---|---|---|
| company / branch (`settings`, context `app` / `tenant`) | `company_name`, `company_logo`, `company_secondary_logo`, `company_icon`, `company_banner`, others in `config/settings.php` and `database/seeders/Setting/*` | 07 |
| email | SMTP settings (`EmailSettingService`) | 07 |
| attendance (`customizations`) | `punch_in_tolerance`, `work_availability_percentage`, `geo_provider`, `google_map_api_key`, `mapbox_api_key`, `ip_geolocation_api_key`, `ip_validation`, `allowed_ips`, `restricted_ips` | 22 |
| delivery (`customizations`) | `inside_dhaka_charge`, `outside_dhaka_charge` (+ per-area charges) | 28 |
| leave | `start_month`, `statuses_for_paid_leave`, `statuses_for_unpaid_leave` | 23 |
| payroll | payrun settings (`PayrunSettingController`) | 24 |
| policies (`widgets`) | policy texts by type | 07 |
| env | `FRONTEND_URL`, `REVALIDATION_SECRET`, Meilisearch, Meta, SSLCommerz, Pathao, Steadfast, RedX, BD courier credentials | 25–29 |

## Tests in salamat-pos to port as NestJS tests
| Laravel test | Step |
|---|---|
| `tests/Feature/SecurityRegressionTest.php` | 03, 04 (permission and branch access cases) |
| `tests/Feature/ProductSearchIndexTest.php` | 27 |
| `tests/Feature/SaleCareTest.php` | 18 |
| `tests/Feature/OutletApiTest.php` | 27 |
| `tests/Feature/Http/**`, `tests/Feature/Models/**`, `tests/Feature/Services/**`, `tests/Unit/**` | the step that owns the class under test |
