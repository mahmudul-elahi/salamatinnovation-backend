# Coverage: frontend screens → steps

Checked against `salamatinnovation-frontend` (Next.js admin app) on 2026-12-02: 188 admin pages in 7 sidebar domains, plus the auth pages. Only the pages marked **Live** call this API today; every other page keeps its data in browser storage (Zustand mocks) until its step is built.

The Laravel coverage files ([routes](routes.md), [data](data.md), [permissions](permissions.md)) prove that every Laravel feature has a step. This file does the same for the frontend, because the frontend has screens that Laravel never had. Those extra features are marked **New**, and the step that owns each one has a **Frontend screens** section describing it.

Status: **Live** = uses this API · **Mock** = browser data only · **New** = has no Laravel equivalent, so the plan did not cover it before this check.

## Auth and account

| Frontend route | What it does | Step | Status |
|---|---|---|---|
| `/login` (password, passkey) | Sign in | 02 | Live |
| `/forgot-password` → `/otp` → `/reset-password` (`?token=` set-password link) | Reset or set a password | 02, 06 | Live. The set-password page should call `GET /auth/set-password/:token` first (step 06) |
| `/signup` | Self sign-up form | — | Mock. **Not built** (owner decision 2026-12-02): accounts are created by invitation only. The frontend should remove the page |
| `/admin/account?tab=profile\|password\|sessions\|passkeys` | Own profile, password, sessions, passkeys | 02, 05, 06 | Live. Profile edit and time zone (`PATCH /me`, `/me/timezone`) are built but not wired yet |
| Header branch picker, user menu, server/files health | | 04, 01 | Live |

## General

| Frontend route | What it does | Step | Status |
|---|---|---|---|
| `general/user-roles/roles` | Roles and permissions | 03 | Live |
| `general/user-roles/users` | Account list | 06 | Live through `/employees`. Should switch to `GET /users`, which also lists directors and accounts without an employee profile |
| `general/branches` | Branches | 04 | Live. Type (shop, warehouse, online store), slug and the `isActive`/`type` filters are built; the page can show and send them |
| `general/audit-logs` | Audit log | 03 | Live. `search` is now supported; the page can send it |
| `general/settings/general` | Company details, currency format, tax rate and number, brand colour, maintenance mode, logo/icon/banner | 07 | Mock. Formatting, tax, brand colour and maintenance mode are **New** |
| `general/settings/store-financials` | Shops, online stores, payment methods | 04, 07 | Mock |
| `general/settings/hr-attendance` | Payrun period and type, overtime, leave year, leave eligibility, punch tolerance, availability %, geolocation provider and keys | 07, 22–24 | Mock |
| `general/settings/shipping` | Delivery charge per district / area / thana | 28 | Mock |
| `general/settings/security` | Enforce 2FA for everyone, session timeout | 02 | Mock, **New**. API built (`/api/settings/security`, `/api/auth/mfa/*`); not wired yet |
| `general/settings/notifications` | Email and SMS gateway keys, notification toggles | 07, 10 | Mock. The SMS gateway is **New** |
| `general/media` | Folders, upload, delete, **locked folders opened with a PIN** | 08 | Mock; API built (`/files`, `/file-folders`). Locked folders are **New**: the API uses the `files:locked` permission instead of a PIN (owner decision in step 08) |
| `general/integrations/*` (chat channels, sales channels, logistics, accounting, developer API) | Connection status, credentials, API keys, outgoing webhooks | **31** | Mock, **New** |
| `/admin` (dashboard) | Placeholder tiles only (revenue, users, pending orders) | 21 | Mock |

## HRM

| Frontend route | What it does | Step | Status |
|---|---|---|---|
| `hrm/employee/{employees,designation,employee-status,department}` | Employees and HR lists | 05 | Live |
| `hrm/employee/employees/[id]` | Employee detail with history | 05, 06 | Live. Personal details, addresses, emergency contacts, documents and job history are built (step 06) but not wired yet |
| `hrm/attendance/work-shift` | Work shifts | 05 | Live |
| `hrm/attendance/{attendances,daily-attendance-log,attendance-report,attendance-requests,break-time}` | Punches with selfie and location, daily log, monthly matrix, corrections, breaks | 22 | Mock. Overtime, the P/L/A/LV/H matrix and a geofence check per punch are **New** |
| `hrm/leaves/{leave-request,leave-type}` | Leave types and requests | 23 | Mock. Carry-forward, pro-rating, half days and balances are **New** |
| `hrm/payroll/{beneficiary,badge-value,payruns,payslips}` | Allowances and deductions, values, payruns, payslips | 24 | Mock. "Statutory" type and "% of gross" base are **New** |
| `hrm/communications` | Holidays, events, announcements | 23 | Mock. Yearly holidays, event RSVPs and capacity, and announcement acknowledgement, priority, expiry and attachments are **New** |
| `hrm/careers/{openings,applicants}` | Job openings and applicants | 27 | Mock |
| `hrm/our-teams` | Team members on the website | 27 | Mock |

## POS

| Frontend route | What it does | Step | Status |
|---|---|---|---|
| `pos/barcodes/{barcode-list,barcode-history,create-barcode,generate-barcode,print-barcode}` | Serial labels and each unit's history | 13, 14 | Mock. The Printed state, hand-over by and to an employee, and an edit log for MRP and location are **New** |
| `pos/purchases/{purchases,add-purchase,purchase-return,add-purchase-return}` | Purchases and returns | 17 | Mock |
| `pos/purchases/unrecorded-purchase` | Stock bought without a supplier invoice (`UP-000001`) | 17 | Mock, **New** |
| `pos/sales/{sales,add-sale,sales-return,add-sales-return}` | POS sales and returns | 18, 19 | Mock |
| `pos/expenses/*` | Expenses and categories | 16 | Mock |
| `pos/withdrawals/*`, `pos/deposit/*` | Director withdrawals and deposits | 16 | Mock |

## CRM

| Frontend route | What it does | Step | Status |
|---|---|---|---|
| `crm/people` | Customers and suppliers with a lifecycle timeline and running due | 11, 15 | Mock |
| `crm/partners/{dealers,retailers,b2b,franchises,applications}` | Partners by type and tier; applications approved into a type or rejected | 11 | Mock. Tiers and the application workflow are **New** |
| `crm/orders/{all-orders,order-list,order-options}` (+ old status pages) | Storefront orders by status; phone and chat order confirmations; option lists | 25 | Mock |
| `crm/telesales/{telesale-report,telesale-results}` | Telesales calls and results | 28 | Mock |
| `crm/couriers/*` (Pathao, Steadfast, RedX) | Courier orders | 28 | Mock |
| `crm/chat` | Inbox | 29 | Mock |
| `crm/sell-device-requests` | Sell-my-device requests | 26 | Mock |

## Accounting and inventory

| Frontend route | What it does | Step | Status |
|---|---|---|---|
| `accounting/payments/{payment-list,add-payment}` | Payments in and out | 15 | Mock |
| `accounting/ledger` | Ledger | 15 | Mock |
| `accounting/directors/{directors,create-directors,director-profile/[id]}` | Directors and their balances | 06, 16 | Mock. The create form asks for a password; directors get an invitation instead (step 06) |
| `accounting/daily-closing/*` (13 tabs) | Daily closing, cash count, daily bank, profit and loss, balance sheet, and day lists per document type | 21 | Mock. Counting cash by note, the open → submitted → locked flow and daily bank reconciliation are **New** |
| `inventory/operations/{stock-transfers,damage-products,cash-transfers}` | Draft → approve/cancel moves | 14, 16 | Mock |
| `inventory/operations/assets` | Company assets | 23 | Mock. Categories with code prefix, depreciation, maintenance and an asset ledger are **New** |
| `inventory/reports` | Reports with print | 20 | Mock |

## E-commerce

| Frontend route | What it does | Step | Status |
|---|---|---|---|
| `ecommerce/products/{products,categories,brands,attributes,specification-groups,pages,warranty-care-text}` | Catalogue | 12, 13, 27 | Mock |
| `ecommerce/products/pos-products` | Products sold only at the counter (`posOnly`) | 12 | Mock, **New** |
| `ecommerce/products/used-products` | Pre-owned devices | 26 | Mock |
| `ecommerce/seo/{site-settings,page-metadata/*,social-tags,sitemap-robots,price-ranges}` (per storefront) | SEO for each storefront, sitemap and robots.txt, price filter chips | **32** | Mock, **New** (only product SEO existed, in step 13) |
| `ecommerce/sliders` + `studio/[campaignId]` + `preview/[campaignId]` | Hero campaign builder with schedule, snapshots, templates and A/B tests | **33** | Mock, **New** (Laravel had simple sliders, step 27) |
| `ecommerce/about-us/{salamat-about-us,tekzo-about-us}` | Block page builder per storefront | 27 | Mock. One page per storefront is **New** |
| `ecommerce/policy/{salamat,tekzo}` | Policy texts per storefront | 07 | Mock. Per-storefront texts are **New** |
| `ecommerce/blog/{posts,categories,tags}` | Blog | 27 | Mock |
| `ecommerce/blog/{happy-customers,press-coverage}` | Testimonials and press mentions | 27 | Mock, **New** |
| `ecommerce/news-vlog/{news,vlogs}` | News and video blog | 27 | Mock. Vlogs are **New** |
| `ecommerce/{reels-video,popup-dialog,faqs,outlets,reviews}` | Website content | 27 | Mock. Review photos and setting a rating on many reviews at once are **New** |
| `ecommerce/{offers,coupon,elite,emi-banks,gift-product}` | Promotions | 13, 26 | Mock |
| `ecommerce/care` | Care plans | 13 | Mock |
| `ecommerce/warranty-claim` + `config` | Warranty requests; warranty policies (title, duration, terms) | 19 | Mock. The warranty policy list is **New** |
| `ecommerce/product-verify` | "Is this genuine" requests | 19 | Mock |

## Conflicts between the frontend and Laravel (decide before building)

| Topic | Frontend | Laravel / plan | Step |
|---|---|---|---|
| Variant prices | MRP + selling price; discount = MRP − selling | retail, dealer, B2B, MRP + percent/fixed discount; dealer/B2B customers pay their price | 12 |
| Contacts | separate customer and supplier profiles for one person; type fixed by where it was created | one contact per phone, `isSupplier` flag, customer type (consumer, dealer, retailer, B2B, franchise) | 11 |
| Add Sale | one scanned serial per line; tax %, shipping, one extra charge | also trade-ins, sold-before-purchased lines, care plans, gifts, coupons, quantity lines, price by customer type | 18 |
| Edit Sale | only seller, address, payments | full re-diff of items | 18 |
| Purchases | one scanned unit per line | serial lines and quantity lines | 17 |
| Printing | browser print and 3 client-side PDFs | server PDFs (dompdf), async for heavy ones | 09 |
| Document numbers | `PS-` sales, `PAY-` payments, `UP-` unrecorded purchases | `PS-` sales (as the frontend), `CLT-`/`SLT-` customer/supplier payments; `PP-`, `PR-`, `ST-`, `DMG-`, `CT-` match. Built in step 07 (`document-types.ts`); `UP-` and `WR-` added | 07, 15, 17, 18 |
| Live API gaps | none left: `GET /branches` filters by `isActive` and `type` (step 04), the audit log has `search` (step 03) | the frontend can drop its in-page filters | 03, 04 |

## Two storefronts

The e-commerce screens edit content for two storefronts, **Salamat** and **Tekzo** (`platform: "salamat" | "tekzo"`): SEO, about-us pages and policy texts. Each storefront is an `ONLINE` branch with that `slug` (built in step 04; `GET /api/branches?type=ONLINE`), and steps 07, 27 and 32 key their per-storefront content by it.
