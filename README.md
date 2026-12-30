# Salamat Innovation POS & ERP - Backend

NestJS 12 (ESM) REST API for the Salamat point-of-sale and ERP platform.

Stack: PostgreSQL (Prisma 7), Redis (cache, BullMQ queues, rate limiting, auth state), MinIO (S3-compatible storage), JWT + passkey (WebAuthn) authentication.

## Getting started

Requirements: Node.js 24+, and Docker (or local installs of PostgreSQL, Redis and MinIO).

```bash
npm install
cp .env.example .env          # then set JWT_SECRET and JWT_REFRESH_SECRET
docker compose up -d          # PostgreSQL, Redis, MinIO (--profile scan adds ClamAV)
npm run db:deploy             # apply migrations
npm run db:seed               # permissions, super admin, demo roles, branches and users
npm run start:dev
```

- API: http://localhost:3000/api
- Swagger docs: http://localhost:3000/api/docs (disabled in production unless `SWAGGER_ENABLED=true`)
- Health: http://localhost:3000/api/health and `/api/health/storage`

Accounts created by the seed outside production:

| Email | Password | Role | Branches |
| --- | --- | --- | --- |
| admin@salamatinnovation.com | Admin@123456 | Super admin (no role, every permission) | all |
| manager@salamatinnovation.com | Manager@123456 | Store Manager | GUL-01, DHN-01 |
| cashier@salamatinnovation.com | Cashier@123456 | Cashier | GUL-01 |
| accountant@salamatinnovation.com | Accountant@123456 | Accountant (reads salaries) | all (`branches:access_all`) |
| hr@salamatinnovation.com | Hr@1234567 | HR Manager (all employee and salary rights) | all (`branches:access_all`) |

In production (`NODE_ENV=production`) the seed only syncs the permission catalog and creates the super admin from `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` (12+ characters) if none exists. The super admin then creates roles, branches and users through the API.

Branches: `GUL-01` Gulshan, `DHN-01` Dhanmondi, `CTG-01` Chattogram.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run start:dev` | Run with watch mode |
| `npm run build` / `npm run start:prod` | Compile to `dist/` and run it |
| `npm run start:worker:dev` / `npm run start:worker:prod` | Run the queue workers and scheduled jobs without HTTP (see Background work) |
| `npm run openapi:export -- [file]` | After `build`: write the OpenAPI document (default `openapi.json`) for the frontend's generated types |
| `npm run typecheck` | Type-check source and tests |
| `npm run lint` / `npm run format` | Oxlint (type-aware) / Prettier |
| `npm test` | Unit tests in `test/unit/` (Vitest, no external services needed) |
| `npm run test:e2e` | End-to-end tests in `test/*.e2e-spec.ts` (needs Postgres, Redis, MinIO and a seeded DB) |
| `npm run db:migrate` | Create and apply a new migration in development |
| `npm run db:deploy` | Apply pending migrations (CI / production) |
| `npm run db:seed` | Idempotent seed |
| `npm run db:studio` | Prisma Studio |
| `npm run legacy:import -- --step=all` | Copy Laravel's data into an empty, seeded database (see Moving from Laravel) |
| `npm run legacy:verify` | Compare the imported data with Laravel; exits 1 on any difference |

## Project layout

```
src/
  main.ts                 bootstrap of the HTTP API
  worker.ts               bootstrap of the background worker (queues, scheduled jobs; no HTTP)
  workers.module.ts       every BullMQ processor; loaded unless APP_ROLE=api
  observe.ts              NestJS Observe module and instrumentation hook
  openapi-export.ts       writes the OpenAPI document to a file (npm run openapi:export)
  app.setup.ts            HTTP pipeline shared by main.ts and e2e tests (prefix, helmet, CORS, validation, Swagger)
  app.module.ts           root module, global guards / filter / interceptors
  config/env.schema.ts    Zod schema for every environment variable (the only place defaults live)
  common/                 constants (permission catalog), authorization, types, decorators, guards, filters, interceptors, pagination
  database/               PrismaService (global)
  infrastructure/
    redis/                RedisService (ioredis), Redis-backed rate-limit storage and lock store
    mail/                 MailService (enqueue rendered mail), BullMQ MailProcessor, SMTP transport (settings or env)
    sms/                  SmsService (REVE SMS) with a daily limit
    storage/              object storage disks (@nestjs/storage, MinIO/S3) and bucket bootstrap
    scanner/              malware scanner (ClamAV clamd)
    images/               image checks and resizing (sharp), public images (logos) and their upload decorator
    crypto/               SecretBox (AES-256-GCM) for secrets stored in the database
    documents/            PdfService (pdfmake, Bangla fonts), ExcelService, ExcelImportService, BarcodeService
    realtime/             RealtimeService (push to sockets from any process), Socket.IO Redis adapter
  modules/
    auth/                 controllers, services (auth, token, password, passkey, session), JWT strategy, mail templates, jobs
    users/                UsersService: user lookups and the auth-user cache
    accounts/             /users (every account, directors), /me profile and time zone, role members, shared account rules
    employees/            employees (account + HR profile), personal details, addresses, contacts, documents, job history, departments, designations
    roles/                roles CRUD, permission catalog sync
    branches/             branch CRUD and per-request branch scoping (X-Branch-Id)
    settings/             typed settings groups (company, branch, email, hr, notifications, security), public settings
    policies/             policy texts per online store
    payment-methods/      payment methods (cash, bank, wallets; optionally a director's)
    document-sequences/   document numbers (PS-000123…)
    lookups/              GET /lookups/:kind for select boxes, and the registry modules add kinds to
    files/                stored files (FilesService), media library, folders, public file serving, scan queue, cleanup
    documents/            document kinds, background document jobs (PDF/Excel/CSV), shared PDF layout
    notifications/        in-app notifications (the bell), event listeners that notify, cleanup
    email-templates/      email template definitions, rendering, the template editor
    realtime/             Socket.IO gateway (/api/realtime): sign-in on connect, rooms
    geo/                  countries, districts, areas (in memory), id checks, one-line addresses
    contacts/             customers and suppliers (one per phone), documents, saved addresses, timeline, import/export
    partners/             dealers, retailers, B2B, franchises, applications, status history, metrics
    catalog/              categories (tree), brands, attributes, products with variants and prices, the selling-price rule
    product-content/      specifications (and scraping them), SEO and long descriptions, gallery, care plans, gifts, barcode labels
    inventory/            stock per branch and variant (ledger with weighted average cost), serial/IMEI units and their history, transfers, adjustments, serial labels
    accounting/           double-entry journal (PostingService), chart of accounts, payments and advances, vouchers, contact ledgers, receivables/payables, transactions, manual entries
    finance/              expenses, other income and their categories, director deposits and withdrawals, directors, cash transfers
    purchases/            purchases from suppliers, unrecorded purchases, purchase returns with refunds and deductions
    sales/                counter sales: care plans, gifts, back-orders, trade-ins, payments, invoices; sale returns with refunds and deductions
    after-sales/          warranty policies, requests and claims by serial; product verification requests
    reports/              one report engine: each report is a definition with a query; daily statements; PDF, Excel and CSV
    dashboard/            dashboard totals and charts, trading result, income statement
    orders/               online and phone orders, gateways, webhooks, order confirmations, carts
    storefront/           the website's API: products and search, content, accounts, cart, checkout
    couriers/             Pathao, Steadfast and RedX: booking, tracking, webhooks, sync and import, fraud checks
    delivery/             delivery charges per area
    telesales/            calls of the telesales team and their results
    cms/                  website content: pages, sliders, blog, outlets, careers, reviews, messages
    promotions/           coupons, timed offers, elite tiers and points, EMI plans
    payment-corrections/  putting payments right, on locked days with approval
    pre-owned/            used devices for sale, devices customers want to sell us
    closing/              counting and locking the day, closing report, bank deposits, withdrawals and transfers
    attendance/           punches, breaks, correction requests, monthly attendance report
    leave/                leave types, yearly allowances, leave requests
    communications/       holidays, events with RSVPs, announcements
    assets/               company assets, who holds them, their ledger and value
    payroll/              payruns, payslips, allowances and deductions, paying salaries
    audit/                audit log
    health/               Terminus health checks
prisma/                   schema, migrations, seeders
assets/fonts/             Noto Sans and Noto Sans Bengali for PDFs (SIL Open Font License)
test/
  unit/                   unit specs, mirroring the src/ tree
  helpers/                shared fakes and fixtures
  *.e2e-spec.ts           e2e specs
```

## Authentication model

- **Access token**: short-lived JWT (`JWT_EXPIRES_IN`, default 15m), signed with `JWT_SECRET`.
- **Refresh token**: JWT signed with a separate `JWT_REFRESH_SECRET`, tracked in Redis by `jti`. Each refresh uses it up and returns a new pair (rotation). The old one still works for 30 seconds, for a page that was left before it got the answer; after that it is rejected, and the session goes on. Signing out or a password change ends it at once. `POST /api/auth/logout` revokes it.
- **Revocation**: every token carries the user's `tokenVersion`. Password reset, password change and `POST /api/auth/logout-all` bump it, which invalidates all earlier tokens.
- **Super admin**: exactly one user, enforced by the database. Has no role, passes every permission check and works in every branch. In login and `/api/auth/me` it reads as `role: { name: "Super Admin", isSuperAdmin: true }`; every other user gets `{ name, isSuperAdmin: false }`. Decide what to show from `permissions`, not from the role.
- **Roles**: created at runtime by the super admin (`/api/roles`, `GET /api/permissions` lists what a role can contain) and given to employees with `PATCH /api/employees/:id` (`roleId`), to other accounts with `PATCH /api/users/:id`, or to several accounts at once with `POST /api/roles/:id/members`. Every account but the super admin has exactly one role. `GET /api/roles/:id/member-candidates` lists who could be given a role (the picker for adding members); `GET /api/users?roleId=` lists its members. Changes apply on the user's next request. Nobody but the super admin can grant a permission they do not hold.
- **Authorization**: `JwtAuthGuard`, `MfaEnrollmentGuard`, `PermissionsGuard` and `BranchContextGuard` are global. Use `@Public()` and `@RequirePermissions('employees:read')` on routes; permission names come from `src/common/constants/permissions.constants.ts`. Routes never check roles.
- **Branches**: one company, several branches of three types: shops (`STORE`), warehouses (`WAREHOUSE`) and online stores (`ONLINE`, the Salamat and Tekzo storefronts), each with a unique `code` and a URL `slug`; `GET /api/branches` filters by `type` and `isActive`. Employees are assigned to branches (`branchIds` on `POST/PATCH /api/employees`); the super admin and the `branches:access_all` permission work in every branch. Login and `/api/auth/me` return `branches`, every branch the user can work in (all active branches for users with `branches:access_all`, which the super admin always has; check that permission to offer an "All branches" view), ready for a branch switcher. Clients pick the branch with the `X-Branch-Id` header (a user with exactly one branch gets it by default); a branch the user cannot access is rejected with 403. Handlers read it with `@CurrentBranch()`.
- **Rate limiting**: 100 requests/min per IP by default, 5/min on login and password-reset endpoints, stored in Redis. Set `TRUST_PROXY=true` behind a reverse proxy.
- **Password reset**: 6-digit OTP (hashed in Redis, 10 min, 5 attempts, 60 s resend cooldown) -> single-use reset token (15 min). Without working email (no `SMTP_HOST` in production) `forgot-password` answers 503 "Email is not set up" instead of pretending a code was sent.
- **Two-step sign-in**: anyone can add an authenticator app (`POST /api/auth/mfa/totp/setup` gives a secret and an `otpauth://` link for a QR code; `POST /api/auth/mfa/totp/enable` confirms a code and returns 10 one-time recovery codes, shown once). After that `POST /api/auth/login` answers `{ mfaRequired: true, mfaToken }` instead of tokens, and `POST /api/auth/mfa/verify` with a code from the app (or a recovery code) finishes the sign-in: 5 tries, 5 minutes, and an app code is never accepted twice. Passkeys count as two-step on their own. The secret is stored encrypted (`SecretBox`, AES-256-GCM with `ENCRYPTION_KEY`). `GET /api/auth/mfa` shows the status; `POST /api/auth/mfa/totp/disable` and `POST /api/auth/mfa/recovery-codes` need a code. An administrator with `users:write` resets a lost phone with `POST /api/users/:id/mfa/reset` (signs the person out everywhere). Every access token says whether its session passed two-step sign-in (`mfa` claim).
- **Security settings** (`GET/PATCH /api/settings/security`, `settings:read` / `settings:write`): `mfaRequired` makes two-step sign-in mandatory: a password-only session can then only use the routes marked `@AllowWithoutMfa()` (who am I, sign out, change password, two-step setup) and gets 403 with `code: "MFA_ENROLLMENT_REQUIRED"` elsewhere, so the frontend sends the person to the setup screen. Only a session that passed two-step sign-in can turn it on. `sessionIdleTimeoutMinutes` (5–1440, null = off) ends a session with no request for that long (`IDLE_TIMEOUT` in the session history); the refresh token cannot revive it.
- **Security emails**: the account holder is emailed when the password is changed or reset (not when a new account sets its first password) and when two-step sign-in is turned on, off, or reset by an administrator, with the time, device and IP, so a change they did not make stands out.
- **Error codes**: some errors carry a machine-readable `code` next to `message` (`MFA_ENROLLMENT_REQUIRED`, `IDEMPOTENCY_KEY_REUSED`, …).
- **Set-password links**: new accounts get `${APP_URL}/set-password?token=...` by email (7 days, single use). `GET /api/auth/set-password/:token` tells the page whether the link still works (200 with the account's email and name, 404 otherwise) without using it up; `POST /api/auth/reset-password` sets the password.

## Employees

Staff are managed as employees: a sign-in account plus an HR profile.

| Endpoint | Permission |
| --- | --- |
| `GET /api/employees` (search, filter by department, designation, role, status, gender) | `employees:read` |
| `GET /api/employees/:id` | `employees:read` |
| `POST /api/employees` | `employees:write` |
| `PATCH /api/employees/:id` (any subset of fields) | `employees:write` |
| `POST /api/employees/:id/invite` (new set-password link) | `employees:write` |
| `GET /api/employees/:id/history` (this employee's audit log entries) | `employees:read` |
| `GET /api/employees?deleted=true`, `POST /api/employees/:id/restore` | `employees:read`, `employees:delete` |
| `GET /api/employees/me` (your own record, with your salary) | signed in |
| `PUT /api/employees/me/photo`, `DELETE /api/employees/me/photo` (your own photo) | signed in |
| `DELETE /api/employees/:id` | `employees:delete` |
| `GET/POST/PATCH/DELETE /api/departments`, `/api/designations`, `/api/work-shifts` | `departments:*`, `designations:*`, `work_shifts:*` |
| `GET/POST/PATCH/DELETE /api/employee-statuses` (label + code key) | `employee_statuses:*` |

- Fields: name, email, phone, gender (`MALE`, `FEMALE`, `OTHER`), designation, department, employee status, joining date (`YYYY-MM-DD`), base salary (string with up to 2 decimals), optional work shift, account status (`isActive`), role, and assigned shops (branches, optional for users who work in every branch).
- Work shifts have working hours as 24-hour `HH:mm`, local time at the branch. A `REGULAR` shift has one `startTime`/`endTime` for every working day (`08:00` to `16:00`; an end before the start is an overnight shift, `22:00` to `06:00`); a `SCHEDULED` shift has `days` with its own hours per weekday. Both can have `weekendDays`, break times (`/api/break-times`) and `departmentIds`. Responses add `durationMinutes`, `crossesMidnight` and `weeklyMinutes`. An employee works their own shift (`workShiftId` on the employee), else their department's shift when it has exactly one.
- A work shift can have a `code`, `graceMinutes` (a start that late is not late, and is paid), `halfDayHours` and `fullDayHours` (between them a day pays half, or whole with a paid half-day leave; under `halfDayHours` only the hours worked). A break time with `startTime` and `endTime` is fixed: once per shift in that window, and paid. The rules are in `src/modules/attendance/attendance-rules.ts` and `src/modules/payroll/payroll-calculator.ts`.
- **Weekly days off** are the `weekendDays` of the shift, unless the employee has their own (`weekendDays` on the employee; `[]` is none, null the shift's). `weekendDaysFrom` says from which day, from the joining date to today; what was set for later days is replaced, and earlier days stay. They are kept in `employee_days_off`. Days already worked that become a day off, or stop being one, get their hours and lateness anew; payslips stay.
- Employee statuses are a managed list with a label and a unique code key (`PERMANENT` and `PROBATION` exist from the start). Departments, designations, statuses and work shifts cannot be deleted while an employee uses them.
- A new active employee gets an email with a link to `${APP_URL}/set-password?token=...` (valid 7 days, single use). The frontend page posts `{ token, newPassword }` to `POST /api/auth/reset-password`. Until then they cannot sign in; afterwards "Forgot password" works as usual. `POST /api/employees/:id/invite` sends a fresh link.
- Setting `isActive: false` (account status Inactive) signs the employee out everywhere and blocks sign-in at once; they stay in lists (filter with `isActive`). Nobody can deactivate or delete themselves.
- `POST` and `PATCH /api/employees` accept JSON, or `multipart/form-data` with the same fields plus an optional `photo` file, so the Add/Edit Employee form is one request. In form-data, booleans are `"true"`/`"false"`, `branchIds` is repeated (or `branchIds[]`, or a JSON array), an empty `phone` or `workShiftId` clears it, an empty `salary` is ignored, and `removePhoto=true` removes the photo.
- Profile photo: JPEG, PNG or WebP up to 10 MB (a phone camera original is fine). It is decoded and checked with sharp, turned upright, stripped of metadata (GPS location included) and stored in MinIO as two square WebP images: 512x512 (`photoUrl`) and a 128x128 thumbnail for lists (`photoThumbUrl`). Both are links valid for 1 hour, for use directly in an `<img>` tag. The bucket stays private, so `MINIO_ENDPOINT` must be reachable by browsers as well as by the API. Replacing or removing a photo deletes the old files.
- Every employee gets an automatic code (`EMP-0001`, ...); search finds it as `EMP-0042` or `42`.
- Salary is separate: `salaries:read` to see it (it is `null` otherwise) and `salaries:write` to set it. It is optional, so a branch manager can hire someone and HR sets the salary later.
- Every create, edit, delete and restore of an employee is in the audit log (below); their history shows those entries.
- Deleting an employee signs them out everywhere and blocks sign-in immediately. Their records are kept, their email stays reserved, and they can be restored (with their old password).
- You only see and manage employees in your branches, and only those whose permissions you have yourself. On your own record you can change only name, email, phone and gender. The super admin is not an employee.

### Employee details

The tabs of an employee's record beyond the main profile. Reads need the employee to be in your branches; changes also need you to hold every permission they have. Every change is in the employee's history.

| Endpoint | Permission |
| --- | --- |
| `GET`, `PATCH /api/employees/:id/personal` (date and place of birth, marital status, religion, blood group, NID, TIN, job level, phone country) | `employees:read`, `employees:write` |
| `GET`, `PUT /api/employees/:id/addresses` (`present`, `permanent`) | `employees:read`, `employees:write` |
| `GET`, `POST /api/employees/:id/emergency-contacts`, `PATCH`, `DELETE .../:contactId` | `employees:read`, `employees:write` |
| `GET`, `POST /api/employees/:id/documents`, `DELETE .../:documentId` | `employee_documents:read`, `employee_documents:write` (and `employees:read`) |
| `GET`, `POST /api/employees/:id/job-history` | `employees:read`, `employees:write` (salary rows: `salaries:read`, `salaries:write`) |
| `POST /api/users/:id/employee` (make an existing account an employee) | `employees:write` |

- NID and TIN are stored encrypted (`SecretBox`, `ENCRYPTION_KEY`). They are `null` in responses without `employees:read_sensitive` (`sensitiveHidden: true`), setting them needs it, and the history keeps only their last four digits, in entries hidden from others.
- Staff read their own record without any permission: `GET /api/employees/me/personal`, `/me/addresses`, `/me/emergency-contacts`, `/me/documents`, `/me/job-history`.
- Documents: `multipart/form-data` with a `name` and 1-10 `files` (PDF, JPEG, PNG, WebP, HEIC, Word or Excel, at most 20 MB each). The type is checked from the file's bytes, never from its name or the browser's claim; if any file is refused nothing is saved. Each document has a download link valid for 1 hour that saves the file under its original name. Deleting a document deletes the file.
- Job history holds the department, designation, status and salary over time, one chain per type: each row ends the day before the next starts, and the current row has no end date and always matches the employee. It starts on the joining date when an employee is created, and moves with the joining date. An edit through `PATCH /api/employees/:id` starts the new value today (`APP_TIMEZONE`). `POST /api/employees/:id/job-history` `{ type, refId | amount, startDate? }` can back-date a change down to the current value's start; on that very day it corrects the current value instead (and going back to the previous value undoes the change). Changes cannot be dated in the future, nor made on your own record.

## Users and profile

Every sign-in account, whether or not it has an employee profile. Directors (owners and investors) are accounts with `kind: DIRECTOR`; they may also be employees.

| Endpoint | Permission |
| --- | --- |
| `GET /api/users` (search; filter by `kind`, `roleId`, `isActive`, `isEmployee`; `deleted=true`), `GET /api/users/:id` | `users:read` |
| `POST /api/users` (account without an employee profile; emails a set-password link), `POST /api/users/:id/invite` | `users:write` |
| `PATCH /api/users/:id` | `users:write` |
| `DELETE /api/users/:id`, `POST /api/users/:id/restore` | `users:delete` |
| `POST /api/roles/:id/members` `{ userIds }` (give several accounts this role) | `users:write` |
| `PATCH /api/me` (your name, email, phone, title), `PATCH /api/me/timezone`, `GET /api/timezones` | signed in |

- `/users` lists every account except the super admin, with `employeeCode` set for employees. Accounts with an employee profile are managed through `/api/employees`; on them `PATCH /api/users/:id` changes only `title` and `kind`, and delete/restore are refused.
- The same rules as for employees apply: branch scope, no escalation, never your own role, status or deletion.
- `GET /api/auth/me` includes `kind`, `title` and `timezone` (the user's choice, or `APP_TIMEZONE` while `timezoneIsDefault` is true). The API always sends UTC; clients show dates in that time zone.

## Settings, payment methods, lookups

| Endpoint | Permission |
| --- | --- |
| `GET /api/settings/{company,email,hr,notifications,security}` | `settings:read` |
| `PATCH` the same; `PUT/DELETE /api/settings/company/images/:key`; `POST /api/settings/email/test` | `settings:write` |
| `GET/PATCH /api/branches/:id/settings`, `PUT/DELETE …/settings/images/:key` (your branches) | `settings:read` / `settings:write` |
| `GET /api/public/settings[?storefront=slug]`, `GET /api/public/policies`, `GET /api/public/storefronts/:slug/policies[/:key]` | none |
| `GET /api/policies[?storefrontId=]`, `GET /api/policies/:key` | `policies:read` |
| `PUT/DELETE /api/policies/:key` | `policies:write` |
| `GET /api/payment-methods[/:id]` | `payment_methods:read` |
| `POST/PATCH/DELETE /api/payment-methods[/:id]`, `PUT/DELETE /api/payment-methods/:id/logo` | `payment_methods:write` |
| `GET /api/lookups`, `GET /api/lookups/:kind?search=&limit=&ids=` | signed in (a kind may need more) |

- **Settings groups** are Zod schemas in `src/modules/settings/definitions/`: every key has a default, PATCH changes only the keys sent and refuses unknown ones, and every change is audited. Secrets (SMTP password, API keys) are encrypted and read back as `"••••"`; send `"••••"` to keep one. Branch settings fall back to the company's where the branch set nothing.
- **Mail** goes through the SMTP server in Settings › Email once `smtpHost` and `fromEmail` are set, else `SMTP_*` from `.env`. `POST /api/settings/email/test` sends at once and reports errors.
- **Logos** are stored as WebP public files (a new file per upload); set `PUBLIC_API_URL` for absolute links.
- **Document numbers:** `DocumentSequenceService.next(tx, docType)` inside the transaction that saves the document. Numbers are company-wide with Laravel's prefixes (`PS-` sale, `PP-` purchase…).
- **Lookups:** this step's kinds are `branches`, `stores`, `warehouses`, `online-stores`, `employees`, `sellers`, `directors` and `payment-methods`; `GET /api/lookups` lists them all with their filters.

## Files and media library

| Endpoint | Permission |
| --- | --- |
| `GET /api/files[?folderId=&kind=&search=]`, `GET /api/files/:id`, `GET /api/files/stats`, `GET /api/file-folders[?parentId=]` | `files:read` |
| `POST /api/files/uploads`, `POST /api/files/:id/confirm`, `POST /api/files` (multipart), `PATCH /api/files/:id`, `POST/PATCH /api/file-folders[/:id]` | `files:write` |
| `DELETE /api/files/:id`, `POST /api/files/bulk-delete`, `DELETE /api/file-folders/:id[?recursive=true]` | `files:delete` |
| Open locked folders; lock or unlock | `files:locked` (with the above) |
| `GET /api/public/files/<id>.<ext>`, `/<id>-<width>.webp` | none (public files only) |

- **Every stored file has a row in `files`** and goes through `FilesService`; records point at it with a `fileId` (employee photos and documents, logos). The type is read from the bytes, never the name or the browser's claim; SVG, HTML and programs are refused.
- **Large files** (videos up to 500 MB) go straight to storage: `POST /api/files/uploads` returns a signed PUT link for that exact type and size; the browser PUTs the bytes, then calls `POST /api/files/:id/confirm`. Small files can go through `POST /api/files` (multipart, 10 × 20 MB).
- **Malware scan:** set `CLAMAV_HOST` (`docker compose --profile scan up -d` starts ClamAV locally). While the scanner is down, files wait as `SCANNING` (no link) and the `file-scan` queue retries; malware is refused with 422. Without `CLAMAV_HOST`, files are stored unscanned.
- **Links:** media and logos are public, served by the API with a year-long cache (put the CDN in front of `/api/public/files`); employee files get signed links valid one hour. Set `MINIO_PUBLIC_URL` when browsers reach MinIO under another address than `MINIO_ENDPOINT`.
- **Images** get WebP copies (media: 320, 960 and 1920 px; photos: 128 px); responses carry `url`, `thumbnailUrl` and `variants`.
- **Locked folders** (and folders below them) show their files only to holders of `files:locked`.
- A nightly job deletes uploads never confirmed and files no record uses any more, a day after they were made.

## Notifications, realtime, email templates

| Endpoint | Permission |
| --- | --- |
| `GET /api/notifications[?status=read\|unread&search=&from=&to=]`, `GET /api/notifications/unread-count` | signed in (your own) |
| `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`, `DELETE /api/notifications/:id` | signed in (your own) |
| `GET /api/email-templates[?group=]`, `GET /api/email-templates/:key`, `POST /api/email-templates/:key/preview` | `email_templates:read` |
| `PATCH /api/email-templates/:key`, `POST /api/email-templates/:key/reset` | `email_templates:write` |

- **Realtime socket:** connect with Socket.IO to the API's origin:
  ```ts
  io(API_ORIGIN, { path: '/api/realtime', transports: ['websocket'], auth: { token: accessToken } })
  ```
  The token gets the same checks as HTTP. A refusal comes as `connect_error` with `err.data.code` (`UNAUTHORIZED`: refresh the token and retry; `MFA_ENROLLMENT_REQUIRED`). The server closes sockets when their session ends or the person's rights change. On `disconnect` with reason `io server disconnect`, reconnect with a current token.
- **Events:** `notification.new` (a notification), `notifications.read` (`{ ids | all, unreadCount }` from another tab), `document.updated` (`{ id, kind, status, progress, error }`).
- **Scaling:** sockets work across API instances and from the worker through Redis. WebSocket only, so no sticky sessions; the reverse proxy must pass WebSocket upgrades on `/api/realtime`.
- **Notifications** are kept 90 days. Sent today: a document ready or failed (to its requester), and a new branch (to `branches:write` holders, if Settings › Notifications › new branch is on).
- **Email templates:** every email the app sends (password reset code, security notices, invitation, notification email) has a default in code. An administrator may save their own subject and HTML body with `{placeholders}`, preview it, and reset it. Unknown or missing required placeholders and unsafe HTML are refused (400 `INVALID_EMAIL_TEMPLATE`).

## Contacts and partners

| Endpoint | Permission |
| --- | --- |
| `GET /api/contacts[?role=customer\|supplier\|used_seller&types=&online=&status=&districtId=&areaId=&branchId=&deleted=&search=]`, `GET /api/contacts/:id`, `GET /api/contacts/by-phone/:phone` | `contacts:read` |
| `GET /api/contacts/:id/{documents,addresses,timeline}` | `contacts:read` |
| `POST /api/contacts`, `PATCH /api/contacts/:id`, `PUT /api/contacts/:id/branches`, `PUT/DELETE /api/contacts/:id/{photo,logo}` | `contacts:write` |
| `POST/DELETE /api/contacts/:id/documents[/:documentId]`, `POST/PATCH/DELETE /api/contacts/:id/addresses[/:addressId]` | `contacts:write` |
| `POST /api/contacts/import`, `GET /api/contacts/import/template` | `contacts:write` |
| `DELETE /api/contacts/:id`, `POST /api/contacts/bulk-delete`, `POST /api/contacts/:id/restore` | `contacts:delete` |
| `GET /api/partners[?type=&status=&tier=&districtId=&areaId=&search=]`, `GET /api/partners/metrics[?type=]`, `GET /api/partners/:id` | `partners:read` |
| `POST /api/partners`, `PATCH /api/partners/:id[/status]`, `POST /api/partners/:id/{approve,reject}`, `PUT/DELETE /api/partners/:id/files/{logo,owner-photo,trade-license,owner-nid}` | `partners:write` |
| `DELETE /api/partners/:id`, `POST /api/partners/bulk-delete` | `partners:delete` |

- **One contact per phone number.** A customer who also supplies is one contact with both roles (`roles.customer`, `roles.supplier`); the customer and supplier screens are `role=customer` and `role=supplier`. `origin` (the screen it was added from) sets `type` (online customer, offline customer, supplier), which never changes. A supplier needs `businessName` and `address`.
- **Phones** are accepted in any form (`01712345678`, `+8801712345678`, `8801712345678`, `008801712345678`) and returned as E.164. A number already on file is 409 `PHONE_EXISTS` with the `existing` contact. Look a number up first with `GET /api/contacts/by-phone/:phone`.
- **Places:** `countryId`, `districtId`, `areaId` from the `countries`, `districts` and `areas` lookups (`areas?districtId=`); an area sets its district. `addressLine` joins the street with the picked parts, skipping parts the street already names; `invoiceAddress` falls back to the default (else latest) saved address.
- **Timeline:** `items` newest first, each with `dueAfter` (the balance after it; negative is an advance), and `summary` (billed, paid, returned, refunded, due). `types=` limits the sources; `sources` lists those you may see. Sales, purchases, returns, payments and due expenses come from the journal (`accounts`, needs `ledgers:read`); orders join when their step is built.
- **Import:** columns Name and Phone (required), Business Name, Secondary Phone, Email, Customer and Supplier (yes/no), Address, Note; up to 5,000 rows. Only new phone numbers are added; the rest come back in `failures` and as a spreadsheet at `failureReportUrl`. **Export:** document kind `contacts.list` (xlsx, csv, pdf) through `POST /api/documents`.
- **Lookups:** `contacts`, `customers`, `suppliers` (`branchId=`), `partners` (`type=`), `countries`, `districts`, `areas`, for any signed-in user.
- **Partners** get a code (`PT-000123`). An `APPLICATION` starts `PENDING`; approve it into a dealer, retailer, B2B buyer or franchise (optionally with a tier), or reject it with a reason. Every status, tier and type change is in the partner's `history`. The owner's NID is stored encrypted and shown in full only to `partners:write` holders.

## Catalog: categories, brands, attributes, products, prices

| Endpoint | Permission |
| --- | --- |
| `GET /api/categories[?parentId=\|root&isActive=&search=]`, `GET /api/categories/tree`, `GET /api/categories/:id` | `categories:read` |
| `POST /api/categories`, `PATCH /api/categories/:id[/status]`, `PUT /api/categories/order`, `PUT/DELETE /api/categories/:id/images/{logo,secondary-logo,banner,info-banner}` | `categories:write` |
| `DELETE /api/categories/:id` | `categories:delete` |
| `GET /api/brands[?isActive=&search=]`, `GET /api/brands/:id` | `brands:read` |
| `POST /api/brands`, `PATCH /api/brands/:id[/status]`, `PUT /api/brands/order`, `PUT/DELETE /api/brands/:id/images/{logo,secondary-logo,info-banner,shop-banner}` | `brands:write` |
| `DELETE /api/brands/:id` | `brands:delete` |
| `GET /api/attributes[?isColor=&isActive=&search=]`, `GET /api/attributes/:id`; `POST`, `PATCH`, `DELETE` | `attributes:read` / `:write` / `:delete` |
| `GET /api/products[?search=&categoryId=&brandId=&status=&flag=&isOnline=&posOnly=&tracking=&deleted=]`, `GET /api/products/:id[/variants]`, `GET /api/pricing/variants/:id[?customerType=RETAIL\|DEALER\|B2B]` | `products:read` |
| `POST /api/products`, `PATCH /api/products/:id`, `PATCH /api/products/:id/flags`, `PUT /api/products/:id/variants`, `PUT/DELETE /api/products/:id/thumbnail` | `products:write` (+ `prices:write` for prices, `products:publish` for `isOnline`) |
| `DELETE /api/products/:id`, `POST /api/products/:id/restore` | `products:delete` |

- **Categories** nest to any depth. `PUT /categories/order` takes the drag-and-drop tree: each listed category gets the parent it is under and its place among its siblings. A category can't be put under itself or below it, and can't be deleted while it has sub-categories or products (hide it with `isActive: false`). `categoryId` filters include the categories below.
- **Attributes** (Colour, Storage, RAM…) carry their values; `values` on edit replaces the list (matched by ID, else by text), renaming a value renames the variants that have it, and a value in use can't be removed. Colour attributes (`isColor`, default for a name like Color/Colour) give their values a `colorHex`.
- **Products** are created with every variant and price in one request. Each variant has one value of each of the product's attributes (`attributeIds`, in display order); its combination is its identity, so on edit a row with the same values is the same variant and keeps its ID, history and any price you leave out. Variants left out are deleted, refused (409) while they have history: other modules register a `VariantUsageCheck` with `VariantUsageRegistry` (serials in step 14, sales in step 18). Deleting a product is a soft delete; it goes offline and can be restored.
- **Prices** are Laravel's: MRP (`maxRetailPrice`, required), retail, dealer and B2B prices, and a percent or fixed discount; none may exceed the MRP. **Selling price** (`pricing/selling-price.ts`, Laravel `VariantSellingPriceService`): the MRP less a running offer's discount, else the variant's percent discount (when above 0), else its fixed discount; never below 0, rounded half up to 2 decimals. `price` in pricing answers is what a customer type pays: dealers and B2B buyers pay their own price where the variant has one. Offers plug in with `PricingService.useOfferSource()` (step 26). Every price change is a `ProductVariant` entry in the audit log, so the price on any date can be traced. `salePrice` on `PUT /products/:id/variants` sets the fixed discount to MRP minus it, as Laravel's variant screen did.
- **Flags:** `status` (INACTIVE, ACTIVE, PENDING, REJECTED, APPROVED), `displayFlags` (SLIDER, NEW_ARRIVAL, COMING_SOON, FEATURED: Laravel statuses 5-8), `isOnline` (needs `products:publish`), `posOnly` (never online), `isChinese`, `isUnofficial`, `isRefurbished`, `hasOfficialWarranty`. `tracking: SERIAL` marks products sold by serial/IMEI (step 14).
- **Images:** category and brand logos and banners, and the product thumbnail, are public WebP files (`PublicImagesService`). Gallery images per colour and videos are product content (below).
- **Events:** `catalog.product.changed`, `catalog.category.changed`, `catalog.brand.changed` (IDs only) after each change, which refresh the website's pages.
- **Lookups:** `categories` (`parentId=`, `brandId=`), `nested-categories`, `brands`, `attributes`, `attribute-values` (`attributeId=`), `colors`, `products` (`categoryId=`, `brandId=`), `variants` (`productId=`; with MRP and selling price, for POS lines), for any signed-in user.

## Product content: specifications, SEO, gallery, care plans, gifts, barcodes

| Endpoint | Permission |
| --- | --- |
| `GET /api/spec-groups[?search=]`, `GET /api/spec-groups/:id`, `GET /api/products/:id/specs` | `specifications:read` |
| `POST /api/spec-groups`, `PATCH /api/spec-groups/:id`, `PUT /api/spec-groups/order`; `POST /api/products/:id/specs`, `PUT /api/products/:id/specs[/:specId]`; `POST /api/products/specs/scrape` | `specifications:write` |
| `DELETE /api/spec-groups/:id`, `DELETE /api/products/:id/specs/:specId` | `specifications:delete` |
| `GET /api/seo/{product,category,brand}/:id[?storefrontId=]`; `PUT`, `DELETE` | `seo:read` / `seo:write` |
| `GET /api/products/:id/media`, `GET /api/products/:id/care-plans` | `products:read` |
| `POST /api/products/:id/images` (multipart), `PATCH/DELETE /api/products/:id/images/:imageId`, `PUT /api/products/:id/images/order`; the same for `videos`; `PUT /api/products/:id/care-plans` | `products:write` |
| `GET /api/care-plans`, `GET /api/care-plans/:id`; `POST`, `PATCH`; `DELETE` | `care_plans:read` / `:write` / `:delete` |
| `GET /api/gift-rules[?productId=&isActive=]`, `GET /api/gift-rules/:id`, `GET /api/gift-rules/by-product/:productId`; `POST`, `PATCH /:id`, `PATCH /:id/status`; `DELETE` | `gifts:read` / `:write` / `:delete` |
| `POST /api/barcodes/variants` | `barcodes:write` |
| `POST /api/barcodes/labels` (label data), `POST /api/barcodes/labels/pdf` (up to 100 labels at once); document `barcodes.labels` (up to 2000) | `barcodes:read` |

- **Specifications** are two levels of headings, groups ("Display") and their items ("Size"), and per product rows of group, item and details. One name per level, case aside. `PATCH /spec-groups/:id` with `items` replaces the item list (matched by ID, else by name; items can swap names); headings in use can't be deleted. `PUT /products/:id/specs` replaces the table, or adds to it with `append: true`; groups and items may be given by name and are created when missing (Laravel save-specs).
- **Scraping** (`POST /products/specs/scrape`) reads a product page and returns a preview; nothing is saved. Parsing (`scraping/spec-parser.ts`, cheerio) follows Laravel: definition lists, then tables (a lone `<th>` row starts a group), then a heading followed by a table. The fetcher (`scraping/safe-fetch.ts`) only reads http/https on ports 80/443, refuses private, local, link-local (cloud metadata) and reserved addresses on every hop (redirects included) and connects to the address it checked, and stops at 15 s or 5 MB. Errors are 422 with the reason.
- **SEO** per product, category and brand: meta title, meta description, tags and the long description (HTML). The shared row applies to every online store; a store (`storefrontId`, an ONLINE branch) can override any field, and `effective` is what that store shows. A row left empty is removed, so the store falls back on the shared values. Name and slug are edited on the record itself. Step 32 builds its storefront SEO screens on this `SeoMeta` table.
- **Gallery:** images (public WebP, 1600px) per colour (a value of one of the product's attributes) or for every colour; each colour, and the images for every colour, always have exactly one primary image. Videos are links, optionally per colour. A colour with images or videos can't be removed from its attribute.
- **Care plans** are priced as a percentage of the item (Laravel `cares.value`, 1 to 100); `PUT /products/:id/care-plans` sets the ones a product offers. Sales use them in step 18.
- **Gifts:** one set-up per product: products (any variant) or particular variants, with quantities; on or off. A gifted variant can't be deleted from its product (a `VariantUsageCheck`). Pre-owned items get gifts in step 26.
- **Barcodes:** `POST /barcodes/variants` gives variants without a barcode an in-store EAN-13 (prefix 200, GS1's range for internal numbers). Labels print the product, variant, MRP and the barcode (EAN-13 when the code is one, else Code 128 of the barcode or SKU): `label-60x40` puts one label per 60 x 40 mm page for thermal label printers (Laravel's layout), `a4-3x8` fills A4 sheets of 24. Serial labels are in Inventory below and reuse `barcodes/label-sheet.ts`.
- **Lookups:** `spec-groups`, `spec-items` (`groupId=`), `care-plans` (`productId=`).

## Inventory: stock, serial numbers, transfers, adjustments

| Endpoint | Permission |
| --- | --- |
| `GET /api/stock[?branchId=&search=&productId=&categoryId=&brandId=&lowStock=&inStock=]`, `GET /api/stock/summary`, `GET /api/stock/calculation[?from=&to=]`, `GET /api/stock/movements[?variantId=&serialUnitId=&reason=&sourceType=&sourceId=&from=&to=]` | `inventory:read` (costs need `inventory:costs`) |
| `POST /api/stock/verify` | `inventory:admin` |
| `GET /api/serials[?status=&variantId=&branchId=&search=]`, `GET /api/serials/events`, `GET /api/serials/:idOrSerial` (with its history) | `inventory:read` |
| `PATCH /api/serials/:idOrSerial` (its MRP) | `inventory:write` |
| `POST /api/serials/generate`; `DELETE /api/serials/:idOrSerial` | `barcodes:write` / `barcodes:delete` |
| `POST /api/serials/labels` (label data), `POST /api/serials/labels/pdf` (up to 100 at once); document `barcodes.serials` (up to 500) | `barcodes:read` |
| `GET /api/stock-transfers`, `GET /:id`; `POST`; `POST /:id/approve`; `POST /:id/cancel`; `DELETE /:id` | `stock_transfers:read` / `:write` / `:approve` / `:cancel` / `:delete` |
| `GET /api/stock-adjustments[?type=]`, `GET /:id`; `POST`; `POST /:id/approve`; `POST /:id/cancel`; `DELETE /:id` | `stock_adjustments:read` / `:write` / `:approve` / `:cancel` / `:delete` |
| `GET /api/settings/inventory`, `PATCH` | `settings:read` / `settings:write` |

- **The ledger** (`src/modules/inventory/ledger/`) is the only code that changes stock: `InventoryLedger.post(tx, source, entries)` inside the document's transaction (units in, out, or moved between branches), then `announce()` after commit (`inventory.stock.changed`). Every change is a `StockMovement` (+ in, - out, the balance after it, the document behind it); `StockLevel` is their running total per branch and variant. `POST /stock/verify` checks both, and that every serial product counts its units in stock; it should always find nothing.
- **Locks:** a posting locks the serial units it names (by serial number), then the levels it touches (by branch and variant), always in that order, so parallel postings queue instead of deadlocking. Two approvals that want the last unit: one succeeds, the other gets a 409 naming the serial number or SKU.
- **Cost:** weighted average per branch. Units in add their cost; units out leave at the average (the last ones take whatever value is left) or, for a serial unit, at its own cost; transfers carry the cost to the other branch. Costs and stock values are only shown with `inventory:costs`.
- **Negative stock** is refused unless `allowNegativeStock` (`/settings/inventory`) is on; serial units must always be in stock. `lowStockThreshold` marks low counts.
- **Serial units** (`SerialUnit`, Laravel `product_serials` + `tenant_product_serials`) are `GENERATED` (label printed, not received), `IN_STOCK` at a branch, `SOLD`, `RETURNED_TO_SUPPLIER`, `DAMAGED` or `LOST`. Serial numbers are stored trimmed and upper-case. Every change is a `SerialEvent`: generated, printed, MRP changed (old and new), received, transferred (with who handed over and who received), damaged, lost, and later sold and returned. A unit's place changes only through stock documents.
- **Serial labels:** `POST /serials/generate` records labels before the goods arrive (typed numbers or random 12-digit ones); a purchase or opening stock then receives them. Labels show product, variant, warranty in months, MRP, the serial as Code 128 and a QR code to `https://www.salamatinnovation.com/product/verify?serial_number=…`; each print is recorded.
- **Transfers** (`ST-000001`) and **adjustments** (`DMG-000001` for damage, `ADJ-000001` for loss, found goods, count corrections and opening stock) are drafts until approved; approval moves everything at once, under lock. Drafts can be cancelled or deleted; approved ones are history. Lines are serial units or, for products without serial numbers, quantities. Drafts are checked against the stock when made, and again on approval.
- **Catalog:** a variant with stock history or serial numbers can't be deleted, and a product's tracking (serial or not) can't change once it has any.
- **Lookups:** `serials` (`branchId=&variantId=&status=`), `transfer-serials` (`fromBranchId=`), `stock-branches` (every active branch), `stock-variants` (`branchId=&inStock=&tracking=`, with the count).

## Accounting: payments, advances, ledgers, journal

| Endpoint | Permission |
| --- | --- |
| `POST /api/payments` `{ direction: IN\|OUT, contactId, paymentMethodId, amount, date?, note?, allocations? }` (Idempotency-Key required) | `payments:receive` (IN) / `payments:send` (OUT) |
| `POST /api/advances` `{ type: RECEIVABLE\|PAYABLE, contactId, amount, paymentMethodId?, date?, note? }` (Idempotency-Key required) | `payments:receive` / `payments:send` |
| `GET /api/payments[?direction=&kind=&status=&contactId=&paymentMethodId=&documentType=&documentId=&from=&to=&branchId=&search=]`, `GET /api/payments/:id`, `GET /api/payments/:id/voucher` (PDF) | `payments:read` |
| `POST /api/payments/:id/void` `{ reason? }` | `payments:void` |
| `POST /api/payments/:id/correct` `{ paymentMethodId?, paidAmount, reason? }` (Idempotency-Key required; the ID of a payment, refund, sale, purchase, return or expense) | `payments:receive` (IN) / `payments:send` (OUT), and `payments:void` on an open day |
| `GET /api/payment-corrections[?status=&branchId=&documentId=&includeDirect=&search=]`, `GET /api/payment-corrections/:id` | `payments:read` |
| `POST /api/payment-corrections/:id/approve`, `/reject` `{ comment? }` | `payments:approve_corrections`, never on your own request |
| `GET /api/ledgers[?balanceSide=debit\|credit&role=&branchId=&search=]`, `GET /api/contacts/:id/ledger[?from=&to=&branchId=]` | `ledgers:read` |
| `GET /api/contacts/:id/ledger/download?format=pdf\|xlsx`; document `ledgers.contact` | `ledgers:export` |
| `GET /api/receivables`, `GET /api/payables` `[?asOf=&branchId=&search=]` (with ageing) | `ledgers:read` |
| `GET /api/transactions[?paymentMethodId=&direction=&type=&contactId=&from=&to=&branchId=&search=]` | `ledgers:read` |
| `GET /api/accounts[?asOf=&branchId=&type=]` (trial balance), `GET /api/accounts/:id/statement`, `GET /api/journal`, `GET /api/journal/:id` | `accounting:read` |
| `POST /api/journal`, `POST /api/journal/:id/reverse` | `accounting:write` |

- **The journal** (`src/modules/accounting/ledger/`): every money event is one `JournalEntry` (`JV-000123`) whose `JournalLine`s balance (a CHECK constraint keeps each line one-sided and positive). `PostingService` is the only writer: other modules call `post()` / `reverse()` inside their own transaction and never write lines themselves. Lines carry the entry's branch and date, the contact on the four contact accounts, and the payment method the money went through.
- **Chart of accounts:** system accounts made on start-up (`1100` payment methods group, `1200` receivables, `1300` supplier advances, `1400` inventory, `1500` branch transfers, `2100` payables, `2200` customer advances, `2300` expenses payable, `3100` directors group, `3900` opening balances, `4100` sales, `4200` sales returns, `4900` other income group, `5100` cost of goods sold, `5900` expenses group); every payment method gets `1100-000n`, every director (when first needed) `3100-000n`. Groups take no postings.
- **Balances** come only from lines. A contact's balance (above 0 they owe us) is their lines on receivables, customer advances, payables and supplier advances; ledgers net each entry, so a payment that also used an advance is one row. Laravel's `ledger:reconcile` repair has nothing to repair.
- **Payments** (Laravel customers-payment, supplier-payment-send): the contact's unused advance in the branch and the new money pay due documents oldest first (date, then number), or the `allocations` sent, the advance first; what is left of the new money becomes an advance. Numbers keep Laravel's series: `CLT-` / `SLT-`, and `ADV-` / `SADV-` when none of the new money paid a document. Money into or out of a director's own payment method posts to the director's current account instead of the method's.
- **Advances** recorded directly (Laravel advance-credit/store) stay advances until the next payment uses them. Without a payment method no money moves (an advance brought in from before) and the other side is *Opening balances*.
- **Void** (Laravel payment-history delete): a reversing entry, the used advance given back, the documents' paid amounts and statuses (`DUE`, `PARTIALLY_PAID`, `PAID`) recalculated. Nothing is deleted. A payment whose new advance later payments used can't be voided until those are.
- **Documents payments can pay** register with `SettlementRegistry` (sales in step 18, purchases in step 17, expenses in step 16): find the contact's open documents in a branch and lock them, lock some by id, save paid amount and status. Everything that moves a contact's money in a branch first takes `lockContact()` (an advisory lock), so two payments never spend the same advance or pay the same document twice.
- **Receivables and payables** age what is still owed: payments clear the oldest first, so the rest is the newest part, aged from the day it was added (0-30, 31-60, 61-90, over 90 days).
- **Manual entries:** opening dues and balances, corrections, bank charges. Receivables, payables and the advance accounts need the contact; others refuse one. Reversing posts the mirror entry, once; entries from payments are undone by voiding the payment.
- **Lookups:** `ledger-contacts` (`role=customer|supplier&branchId=`), with balance, receivable, payable and unused advances for users who may see ledgers or take payments.
- **Events:** `accounting.payment.posted`, `accounting.payment.voided`.

## Finance: expenses, income, directors, cash transfers

| Endpoint | Permission |
| --- | --- |
| `/api/expenses`, `/api/incomes` CRUD `{ categoryId, title, amount, paymentMethodId?, contactId?, date?, note? }` (POST needs an Idempotency-Key) | `expenses:*`, `incomes:*` |
| `POST /api/expenses/:id/payments`, `POST /api/incomes/:id/payments` (Idempotency-Key required) | read, and `payments:send` / `payments:receive` |
| `POST /api/expenses/:id/payments/:paymentId/void` | `expenses:read`, `payments:void` |
| `GET /api/expenses/transactions`, `GET /api/expenses/:id/voucher` (PDF) | `expenses:read` |
| `/api/deposits`, `/api/withdrawals` CRUD `{ directorId, title, amount, paymentMethodId, date?, note? }` (POST needs an Idempotency-Key) | `deposits:*`, `withdrawals:*` |
| `POST`, `DELETE` `/:id/attachments` on all four | the resource's `write` |
| `/api/expense-categories`, `/api/income-categories` CRUD, `PUT`, `DELETE` `/:id/logo` | `expense_categories:*`, `income_categories:*` |
| `/api/directors` CRUD, `PUT /api/directors/:id/branches` | `directors:*` |
| `GET /api/directors/:id/{statistics,branch-balances,deposits,withdrawals}` | `directors:read` |
| document `director.profile` `{ directorId, branchId? }` | `directors:export` |
| `/api/cash-transfers` list, create, get, delete, `POST /:id/approve`, `POST /:id/cancel` | `cash_transfers:*` |

- **Entries** (`src/modules/finance/`): one table, `money_entries`, posted through `PostingService`. Changing the money or deleting reverses the journal entry on the entry's own date; the row is soft deleted.
- **Paid or due:** an expense or income without a payment method is due. Due with a contact is on their ledger, and ordinary payments can settle it; a due expense without one is on *Expenses payable* and paid through its own route. Due income needs a customer. An entry with payments can't change its money or be deleted until they are voided.
- **Categories** are accounts under `5900` (expenses) and `4900` (other income).
- **Directors** are users of kind `DIRECTOR`, linked to branches for deposits and withdrawals; the link gives no access. Their balance is their current account: deposits less withdrawals, including the automatic ones from payment methods they own (an expense paid from a director's bKash is a deposit, a customer paying into it a withdrawal).
- **Cash transfers** post nothing until approved, then one entry in each branch through *Branch transfers*.
- **Lookups:** `expense-categories`, `income-categories`, `directors` (`branchId=`).

## Purchases: suppliers, unrecorded purchases, returns

| Endpoint | Permission |
| --- | --- |
| `/api/purchases` list, get, `POST` (Idempotency-Key required), `PUT`, `DELETE` `{ supplierId, items: [{ variantId, serials or quantity, unitPrice }], discountType?, discountValue?, taxAmount?, shippingCost?, payments? }` | `purchases:*`; `payments` needs `payments:send` |
| `POST /api/purchases/:id/payments` (Idempotency-Key required) | `purchases:read`, `payments:send` |
| `GET /api/purchases/transactions` | `purchases:read` |
| `/api/unrecorded-purchases` list, get, `POST` (Idempotency-Key required), `PATCH`, `DELETE` | `purchases:*`; `POST` also `payments:send` |
| `/api/purchase-returns` list, get, `POST` (Idempotency-Key required), `PUT`, `DELETE` `{ items: [{ purchaseItemId, quantity?, unitPrice? }] }` | `purchase_returns:*` |
| `POST /api/purchase-returns/:id/payments` (refund; Idempotency-Key required) | `purchase_returns:read`, `payments:receive` |
| `POST /api/purchase-returns/:id/deductions` (Idempotency-Key required) | `purchase_returns:write` |
| `POST /api/purchase-returns/:id/payments/:paymentId/void` | `purchase_returns:read`, `payments:void` |
| `GET /api/purchase-returns/transactions` | `purchase_returns:read` |
| `GET /:id/invoice` (PDF) on all three | `purchases:export`, `purchase_returns:export` |
| `PUT`, `DELETE` `/:id/bill` on all three | the resource's `write` |

- **A purchase** (`src/modules/purchases/`) puts its goods in stock and owes the supplier the total, in one transaction. Goods are valued at landed cost: the price plus a share of discount, tax and shipping.
- **Editing** takes out of stock only the lines whose goods or cost changed. A line whose goods were sold, moved or returned can't change (409), and a purchase with payments can't be deleted until they are voided. Journal reversals carry the purchase's own date.
- **Unrecorded purchases** (bought without an invoice) are paid in full at once from a payment method, with no supplier account. The note is required.
- **A return** makes the supplier owe its total until it is refunded or deducted from what we owe them in that branch. A serial unit goes back from the branch that holds it.
- **Lookups:** `purchase-variants` (with the last price), `purchase-return-items` (`supplierId=`).

## Sales: the counter

| Endpoint | Permission |
| --- | --- |
| `/api/sales` list, get, `POST` (Idempotency-Key required), `PUT`, `DELETE` `{ customerId, items: [{ kind?, variantId or serial, quantity?, unitPrice?, discountType?, discountValue?, carePlanId? }], sellerId?, date?, taxPercent? or taxAmount?, shippingCost?, extraCharge?, payments? }` | `sales:read`, `sales:write`, `sales:delete` |
| `POST /api/sales/quote` (works the sale out, saves nothing) | `sales:write` |
| `POST /api/sales/:id/payments` (Idempotency-Key required) | `sales:read` and `payments:receive` (`payments:send` when we pay the customer) |
| `PATCH /api/sales/:id/seller` | `sales:write` |
| `GET /api/sales/transactions` | `sales:read` |
| `GET /api/sales/:id/invoice?size=A4\|RECEIPT_80` (PDF) | `sales:export` |

- **A sale** (`src/modules/sales/`) takes its goods out of the selected branch's stock and bills the customer, in one transaction. The server works out every total. Costs show only with `inventory:costs`.
- **Line kinds:** `STOCK`; `GIFT` (from stock, free); `BACKORDER` (a serial sold before it was bought: the purchase that brings it in, which must be in the same branch, hands it to the sale with its cost); `TRADE_IN` (bought from the customer and deducted).
- **Trade-ins** are an `EXCHANGE` purchase that only changes with its sale. Worth more than the goods sold, they make `grandTotal` negative: payments then go to the customer.
- **Editing** moves stock only for lines whose goods changed. A sale with payments can't be deleted until they are voided. Journal reversals carry the sale's own date.
- **Credit limit:** a sale that leaves the customer owing more than their limit is refused (409).
- **Lookups:** `pos-variants` (with stock and price) and `pos-serials`, both with `customerId=` for that customer's price, and `cost` for holders of `inventory:costs`.

## Sale returns

| Endpoint | Permission |
| --- | --- |
| `/api/sale-returns` list, get, `POST` (Idempotency-Key required), `PUT`, `DELETE` `{ items: [{ saleItemId, quantity?, unitPrice?, condition? }], date?, note?, refund?, deduct? }` | `sale_returns:read`, `sale_returns:write`, `sale_returns:delete` |
| `POST /api/sale-returns/:id/payments` (refund; Idempotency-Key required) | `sale_returns:read` and `payments:send` |
| `POST /api/sale-returns/:id/deductions` `{ saleId? }` (Idempotency-Key required) | `sale_returns:write` |
| `POST /api/sale-returns/:id/payments/:paymentId/void` (either kind) | `sale_returns:read` and `payments:void` |
| `GET /api/sale-returns/transactions` | `sale_returns:read` |
| `GET /api/sale-returns/:id/invoice` (PDF) | `sale_returns:export` |

- **A return** takes lines of one customer's sales (several sales allowed) back to the branch that sold them. The default price is what was paid without the care plan; the most is what was paid with it.
- **Condition:** `RESELLABLE` goods go back into stock at the cost they left with. `FAULTY` ones don't: a serial becomes `DAMAGED` and the cost stays a cost.
- **Settling:** refund money, or take it off sales still due (the returned sales first, then the oldest). Anything left is the customer's credit; for an exchange, make the new sale and deduct the return from it.
- **Not returnable:** trade-in lines, back-orders still waiting, and units sold again since.
- A return with refunds or deductions can't be deleted until they are voided. A returned sale line can't be changed.
- **Lookup:** `sale-return-items` (`customerId=`).

## After sales: warranty and product verification

| Endpoint | Permission |
| --- | --- |
| `/api/warranty-policies` CRUD | `warranties:read`, `warranties:write`, `warranties:delete` |
| `/api/warranty-requests` CRUD (`PATCH` also sets `status` and `adminNote`), `POST /:id/attachments`, `DELETE /:id/attachments/:attachmentId` | same |
| `GET /api/warranty-claims`, `GET /api/warranty-claims/check?serial=` | `warranties:read` |
| `POST /api/warranty-claims` `{ serial, reason }`, `PATCH /api/warranty-claims/:id/status` | `warranties:write` |
| `/api/product-verifications` CRUD, `PATCH /:id/status`, `PUT /:id/invoice` | `product_verifications:read`, `product_verifications:write`, `product_verifications:delete` |

- **Requests** (`WR-`) are a customer's message, with up to 5 files. **Claims** are on a serial we sold.
- **The check** finds the unit's newest sale and says whether it is still in warranty (`warrantyUntil` on the sale line), or why it can't be claimed. Out of warranty can be claimed and is flagged. One claim per sale of a unit.
- These records are company-wide, not per branch.

## Online orders

| Endpoint | Permission |
| --- | --- |
| `GET /api/orders`, `/:id`, `/:id/invoice` (PDF) | `orders:read` |
| `PATCH /api/orders/:id`, `POST /:id/items`, `PATCH`, `DELETE /:id/items/:itemId`, `POST /:id/payments/check` | `orders:read` and `orders:write` |
| `POST /api/orders/:id/status`, `PUT /:id/reservation` | `orders:read` and `orders:status` |
| `POST /api/orders/:id/approve` | `orders:read`, `orders:approve` and `sales:write` |
| `POST /api/orders/:id/payments`, `/:paymentId/refund`, `/:paymentId/book` | `orders:receive`; booking also `payments:receive` |
| `DELETE /api/orders/:id` | `orders:delete` |
| `/api/order-confirmations`, `/api/order-confirmation-options` | `order_confirmations:read`, `:write`, `:delete` |
| `GET /api/contacts/:id/orders`, `/cart`, `/wishlist` | `online_customers:read` |
| `POST /api/webhooks/sslcommerz` | public |

- **Statuses:** pending, confirmed or on hold; then approved, processing, on the way, complete. `POST /status` takes an `action` (`confirm`, `hold`, `resume`, `cancel`, `processing`, `on_the_way`, `complete`, `return`).
- **Orders have no branch** until approved. Confirming with a `branchId`, or `PUT /reservation`, sets the goods aside there, so the counter cannot sell them.
- **Approving** says which branch and serial number fills each line. It makes one sale per branch, with the order's prices and the money already received. After that, cancel by deleting the sales, return with a sale return.
- **Money before approval** is noted on the order and reaches the books with the sale. Money paid online after approval waits for `/book`. `/refund` only notes a refund; send the money yourself.
- **Gateway messages** are saved once and handled by the `order-webhooks` queue, which asks the gateway what was really paid.
- **Order confirmations** are phone and social media orders. Saving one raises a confirmed order; edits reach it only while it is still confirmed.
- Gateways and sign-in keys: `PATCH /api/settings/orders`. Delivery charges: `PATCH /api/settings/delivery`. `cancelUnpaidAfterMinutes` cancels unpaid online orders (off by default).

## Couriers and delivery

| Endpoint | Permission |
| --- | --- |
| `GET /api/couriers`, `/:provider/:places` (stores, cities, zones, areas, districts, thanas) | `couriers:read` |
| `POST /api/sales/:id/shipments` | `sales:read` and `couriers:write` |
| `GET /api/shipments`, `/:id/track`, `GET /api/fraud-check/:phone?live=true` | `couriers:read` |
| `POST /api/couriers/pathao/sync` (`GET`: how it went), `POST /api/couriers/steadfast/import` | `couriers:read` with `couriers:sync`, `couriers:import` |
| `GET`, `PATCH /api/settings/delivery`, `/api/areas/shipping-charges`, `PATCH /api/areas/:id/shipping-charge` | `delivery:read`, `:write` |
| `POST /api/webhooks/couriers/:provider` | public, with the courier's secret |

- **Booking** takes the recipient, address and due amount from the sale. A sale with a parcel on the way is refused unless you send `again: true`.
- **`status`** is the courier's own text, **`state`** the same for all couriers (`stateOf()` in `courier.ts`). Late messages never undo newer ones.
- **Webhooks** are saved once and handled by the `couriers` queue. Without a secret in the settings, every message is refused.
- **Parcels made at the courier** come in with the sync or the import, linked to the sale by invoice number.
- **Fraud risk:** danger when half or more parcels were cancelled or returned, warning from a fifth.
- **An area's own charge** comes before the inside and outside Dhaka charges; 0 is free.
- Courier accounts: `PATCH /api/settings/couriers`. Pathao and RedX start in their sandbox.

## Telesales

| Endpoint | Permission |
| --- | --- |
| `/api/telesales`, `PATCH /:id/result`, `GET /check-number?phone=` | `telesales:read`, `:write`, `:delete` |
| `/api/telesale-results` | `telesale_results:read`, `:write`, `:delete` |

- **A known number** (first or second phone) links the call to the customer and fills in an empty name and address. Calls show in the customer's timeline.
- A result that calls use can't be deleted; switch it off.

## Promotions: coupons, offers, elite tiers, EMI

| Endpoint | Permission |
| --- | --- |
| `/api/coupons`, `GET /:id/uses` | `coupons:read`, `:write`, `:delete` |
| `/api/offers`, `PUT`, `DELETE /:id/banner` | `offers:read`, `:write`, `:delete` |
| `/api/elite-tiers`, `PUT`, `DELETE /:id/images/:key` | `elites:read`, `:write`, `:delete` |
| `/api/emi-banks`, `PUT`, `DELETE /:id/logo` | `emi_banks:read`, `:write`, `:delete` |
| `GET /api/contacts/:id/loyalty` | `online_customers:read` |

- **Coupons** work online, at the counter (`channels`) or both, between two dates (the last day counts). They can be for some products, categories (with those below), brands or used devices, and for an elite tier and above.
- **Using one:** send `couponCode` with a quote, an order or a sale. Each line gets its share, which also lowers what a return can refund. Care charges and delivery are not discounted.
- **Limits** count orders and sales that are not cancelled or deleted. A used coupon keeps its code, discount, minimum and products; make a new one instead.
- **Offers** replace a product's own discount while they run, at the counter and online: a special price, a percentage or an amount. The highest `priority` wins. `items` in a save replaces the old list.
- **Points** come from completed storefront orders: the product's `purchasePoint` times the quantity. Returning goods takes them back, undoing the return gives them again. The tier follows the points.

## Used devices

| Endpoint | Permission |
| --- | --- |
| `/api/pre-owned` (`isSold` marks one sold by hand), `POST /:id/images`, `PUT /:id/images/order`, `DELETE /:id/images/:imageId` | `pre_owned:read`, `:write`, `:delete` |
| `GET`, `PUT /api/seo/pre-owned/:productId` | `seo:read`, `:write` |
| `/api/sell-device-requests` (list, read, answer, delete) | `sell_device_requests:read`, `:write`, `:delete` |
| `GET /api/contacts/:id/sell-requests` | `online_customers:read` |

- **A used device is a serial unit in stock** with its own price, photos, details, care plans and gifts. It is sold when its serial is sold, and for sale again when it comes back.
- **The first order gets it.** Nobody else can order it until that order is cancelled, and approval takes only that serial. The website does not count listed units as new stock.
- **Sell requests** can be changed by the customer until staff answer. Buying the device is a normal purchase.

## Website content

| Endpoint | Permission |
| --- | --- |
| `/api/cms/pages`, `GET`, `PUT /:id/blocks` | `pages:read`, `:write`, `:delete` |
| `/api/cms/sliders`, `popups`, `reels` | `sliders`, `popup_dialogs`, `reels_videos` |
| `/api/cms/faqs`, `faq-categories`, `news`, `vlogs` | `faqs`, `faq_categories`, `news` (news and vlogs) |
| `/api/cms/blog-posts`, `PUT /pinned-order`, `blog-categories`, `blog-tags` | `blog_posts`, `blog_categories`, `blog_tags` |
| `/api/cms/happy-customers`, `press` | `blog_posts` |
| `/api/cms/team`, `outlets`, `POST`, `DELETE /outlets/:id/gallery` | `our_teams`, `outlets` |
| `/api/careers`, `/api/careers/applicants` | `careers` |
| `/api/cms/reviews`, `GET /summary`; `GET /api/contacts/:id/reviews` | `reviews`; `online_customers:read` |
| `/api/cms/contact-messages`, `POST /:id/read` | `contact_messages` |

- **All kinds work alike:** list, read, add, `PATCH`, delete, and `PUT`/`DELETE /:id/images/:key`. To add a kind, write its table, DTOs and an entry in `src/modules/cms/definitions.ts`.
- **`storefrontId`** limits content to one online store; null shows it in all. A page always belongs to one.
- **Page blocks** are saved as one tree. A wrong block is a 400 that names it.
- **Reviews** come from customers with a completed order and show once approved. Staff can reply, but not change a customer's words or stars.
- **Website refresh:** after a change, the website is told which pages to rebuild (`POST {storefrontUrl}/api/revalidate`, about 5 seconds later, with retries). Set `websiteRefreshSecret` in `PATCH /api/settings/orders` to switch it on. What each record refreshes is in `src/modules/cms/refresh/refresh.ts`.

## Storefront API

For the website, under `/api/storefront`. Customers are not staff users: their token works only here, for 60 days.

| Endpoint | Who |
| --- | --- |
| `POST /auth/register`, `/login`, `/social/:provider`, `/forgot-password`, `/reset-password` | anyone |
| `/me`, `/me/dashboard`, `/me/password`, `/me/email`, `/me/phone`, `/me/social-accounts`, `/me/addresses`, `/me/cart`, `/me/wishlist`, `/me/orders` | the customer |
| `GET /order-options`, `/districts`, `/districts/:id/areas`; `POST /quote`, `/guest-phone`, `/guest-phone/confirm`, `/orders` | anyone |
| `GET /products`, `/products/slugs`, `/products/:slug`, `/products/:slug/reviews`, `/categories`, `/categories/showcase`, `/categories/:slug`, `/brands`, `/brands/:slug` | anyone |
| `GET /sliders`, `/popup`, `/reels`, `/faqs`, `/news`, `/blog/posts`, `/blog/categories`, `/team`, `/outlets`, `/careers`, `/happy-customers`, `/press`, `/vlogs`, `/pages/:slug?store=` | anyone |
| `POST /careers/:slug/applications` (with a CV), `/contact-messages` | anyone |
| `/me/photo`, `GET /me/delivered-items`, `/me/reviews`, `PUT /me/reviews/:orderItemId` and its `/images` | the customer |
| `GET /coupons`, `/offers`, `/offers/:slug`, `/elite-tiers`, `/emi-plans?amount=`, `/pre-owned`, `/pre-owned/:id`, `/pre-owned/models`, `/pre-owned/models/:slug`, `/pre-owned/filters` | anyone |
| `POST /me/cart/quote`, `GET /me/loyalty`, `/me/sell-requests` and their `/images` | the customer |
| `GET /orders/:number?token=`, `/orders/:number/invoice?token=`, `POST /orders/:number/pay` | whoever has the order's token |
| `GET /order-tracking/:number`; `POST /warranty-requests`, `/product-verifications`, `/product-verifications/search` | anyone |

- **Phone codes** go by SMS (`PATCH /api/settings/sms`): one a minute and five a day per number. With `guestPhoneCodeRequired` in the orders settings, guests confirm their number before ordering.
- **Product lists** filter by category, brand, price, stock and flag, and search forgives typing mistakes. They are at most 4 seconds old; the product page is always current.
- **`?store=<slug>`** adds one online store's own content and SEO to what all stores share.
- **Checkout** (`POST /me/orders`) orders the ticked cart lines; `POST /orders` is the guest version. Prices, gifts and delivery always come from the server. Both answer with `paymentUrl` for online payments; `bookingOnly` pays only the booking amount.
- **Coupons:** both quotes take `couponCode`. One that can't be used does not fail the quote: `couponProblem` says why. Ordering with it does fail.
- **After paying,** the customer lands on `{storefrontUrl}/order/successful`, `failed` or `canceled`, with `invoice` and `token`.
- **Guest orders** join an account once its email address is confirmed.

## Reports and statements

| Endpoint | Permission |
| --- | --- |
| `GET /api/reports` (the reports you can open, with their columns and filters) | `reports:read` |
| `GET /api/reports/:key?page=&limit=&sortBy=&sortOrder=` and the report's filters | `reports:read` and the report's own |
| `GET /api/statements`, `GET /api/statements/:key` (today only) | `statements:read` and the report's own |
| `POST /api/documents` `{ kind: "reports" or "statements", format, params: { report, filters?, columns? } }` | `reports:export` or `statements:export`, and the report's own |

- **Reports:** `sales`, `sale-returns`, `purchases`, `purchase-returns`, `sales-by-product`, `sales-by-brand`, `sales-by-category`, `suppliers`, `stock`, `stock-levels`, `stock-transfers`, `damages`, `cash-transfers`, `expenses`, `deposits`, `withdrawals`, `transactions`, `balances`, `daily-closing`, `contact-balances`, `profit`, `profit-by-invoice`, `profit-by-product`, `profit-by-brand`, `profit-by-category`, `profit-by-seller`.
- **The report's own permission** is the read permission of its records: `sales` needs `sales:read`, `balances` needs `ledgers:read`, the profit reports `profit:read`. Files of the profit reports also need `profit:export`, of `daily-closing` `closing:export`.
- **Statements** are the same rows for today, so a cashier can see the day's sales without the history. `stock-levels` shows what is in hand now.
- **The answer** has `report.columns` (build the table from them), `items`, `totals` over every matching row, and `meta`.
- **Filters** that take ids or statuses accept several, separated by commas. An unknown filter is refused (400). Branches: `branchId`, else `X-Branch-Id`, else all of yours.
- **Files** hold up to 5,000 rows as PDF, 50,000 as Excel or CSV. `columns` picks the optional columns.
- **Adding a report:** write a `ReportDefinition` in `src/modules/reports/definitions/`; its query returns `id` and one column per `columns` key. Totals, order, pages and files come with it.

## Dashboard and profit

| Endpoint | Permission |
| --- | --- |
| `GET /api/dashboard/{statistics,trade,payments,top-products,top-customers}` | `dashboard:read` |
| `GET /api/profit/{trading-result,income-statement}` | `profit:read` |
| reports and statements `profit`, `profit-by-*` | `profit:read` |

- **Period:** `range` (`TOTAL`, `TODAY`, `LAST_7_DAYS`, `THIS_WEEK`, `LAST_WEEK`, `THIS_MONTH`, `LAST_MONTH`, `THIS_YEAR`, `LAST_YEAR`) or `from` and `to`. Weeks start on Monday. Charts go by day, month or year and leave no period out.
- **Trading result** is the old POS's formula: (sales + purchase returns) - (purchases + sale returns + expenses). It counts stock that is not sold yet as a loss, and a trade-in twice (off the sale, and as a purchase). Use it to compare with the old figures.
- **Income statement** is the real profit, from the journal: sales, returns, cost of goods, other income, expenses.
- **`profit`** has a row per line sold and one per line returned (below 0). Discounts, tax, shipping and charges on the invoice are shared over its lines. A back-order has no cost or profit until it is bought.

## Closing the day and bank records

| Endpoint | Permission |
| --- | --- |
| `GET /api/day-closings`, `GET /api/day-closings/:date` | `closing:read` |
| `PUT /api/day-closings/:date` `{ counts: [{ paymentMethodId, counted }], cashNotes?, note? }` | `closing:write` |
| `POST /api/day-closings/:date/lock`, `POST /:date/reopen` | `closing:approve`, `closing:reopen` |
| `GET /api/day-closings/:date/z-report` (PDF) | `closing:export` |
| `/api/bank-records` CRUD (POST needs an Idempotency-Key), `POST /reconcile` `{ ids, reconciled? }` | `bank_records:*` |
| reports and statements `daily-closing` (`closing:read`), `contact-balances` (`ledgers:read`) | |

- **A day** goes open, submitted, locked, per branch. `methods` compares what the books expect with what was counted; every cash method listed must be counted, and `cashNotes` must add up to the cash.
- **Locking** closes the branch's books for that day and every day before it: `PostingService` refuses (409) anything dated up to it, so sales, purchases, returns, payments and expenses there can't be added, changed or deleted. Correct them with a return or an entry on a later day. Changes that move no money in the books (a free sale, a stock adjustment) are not stopped.
- **Money moved after the count?** The day has to be submitted again before it can be locked. Only the last locked day can be reopened.
- **A difference** is recorded, not posted. To write it off, add an expense or income for it before locking.
- **Bank records** move money between the branch's payment methods at once: a deposit from cash to a `BANK` method, a withdrawal back, a transfer to another account. A reconciled record is fixed until that is undone.

## Attendance

| Endpoint | Permission |
| --- | --- |
| `GET /api/attendance/me/today`, `/me/calendar?month=`, `/me/stats?month=` | any employee |
| `POST /api/attendance/me/punch-in`, `/punch-out` (JSON, or multipart with a `selfie`), `/break-start`, `/break-end` | any employee |
| `GET /api/attendance`, `GET /:id`, `GET /report?month=&departmentId=&search=`, `GET /breaks?date=&active=` | `attendance:read` |
| `POST /api/attendance`, `PATCH /:id`, `POST /breaks`, `POST /breaks/:id/end` | `attendance:write` |
| `PUT`, `DELETE /api/attendance/marks/:employeeId/:date` `{ code, note? }` | `attendance:write` |
| `DELETE /api/attendance/:id` | `attendance:delete` |
| `GET /api/attendance-corrections/me`; POST, PATCH, DELETE your own | any employee |
| `GET /api/attendance-corrections`; for others: POST, PATCH, DELETE | `attendance:read`, `attendance:write` |
| `PATCH /api/attendance-corrections/:id/status` `{ status, comment? }` | `attendance:read` and `attendance:review` |
| `GET /api/employees/:id/attendance-calendar`, `/attendance-stats`, `/attendance-summary` | `attendance:read` |
| document `attendance.report` (pdf, xlsx, csv) | `attendance:export` |

- **A day** belongs to the employee and holds one or more sessions. Its date is the local one at the branch; an overnight shift stays on the day it started. The first punch sets the shift (send `workShiftId` when `today.workShifts` has several) and the behavior: `EARLY` before the start, `REGULAR` within `punchToleranceMinutes`, then `LATE`. On a day off it is always `REGULAR`.
- **Forgot to punch out?** An earlier day's session can be ended until 6 hours after its shift (16 hours after the punch-in when the day has no shift hours). After that it stays open, counts no time, doesn't block the next punch-in, and needs a correction.
- **Worked time** is the finished sessions, breaks included; overtime is what goes beyond the shift. `REJECTED` and `CANCELLED` days count as absent.
- **Where:** the server records IP and device, the browser sends coordinates and address. Settings group `hr`: `ipRule` `ALLOW` or `RESTRICT` with `allowedIps` / `restrictedIps` refuses punches (403); needs a correct `TRUST_PROXY`. Working from home skips the allow list. `geofences` (per branch) only mark a punch with `inFence`.
- **Selfies** are private; only `attendance:read` gets links (1 hour).
- **Managers** can't change their own attendance or decide their own requests.
- **Corrections:** one waiting request per day. Approval changes the session or adds one, `LATE` excuses a late start, `REMOTE_WORK` marks it as from home. Taking approval back restores the old times. The employee is notified.
- **Report codes:** `P`, `L` (late), `A`, `OFF`, `H` (holiday), `LV` (leave), or null: today before the first punch, the future, before joining, after leaving, no shift. When several apply: attendance, a manager's mark, day off, holiday, leave, absent.
- **Shift swaps** exchange the shift and the day off of that day, so two people on the same shift can swap when one of them is off.
- **Marks** (`ABSENT`, `DAY_OFF`, `HOLIDAY`) set the code of a day without attendance.
- **Balance hours** are scheduled, minus worked, minus paid leave.

## Leave

| Endpoint | Permission |
| --- | --- |
| `GET /api/leave-types`, `GET /api/leave/me/allowances` | signed in |
| `POST`, `PATCH`, `DELETE /api/leave-types`, `POST /api/leave/grant` | `leave:manage` |
| `GET /api/leave-requests/me`; POST, PATCH, DELETE your own, `POST /:id/cancel`, `/:id/attachments` | any employee |
| `GET /api/leave-requests`; for others: POST, PATCH, DELETE | `leave:read`, `leave:write` |
| `PATCH /api/leave-requests/:id/status` `{ status, comment? }` | `leave:read` and `leave:review` |
| `GET /api/employees/:id/leave-allowances`, `/leave-summary?month=` | `leave:read` |
| `PUT /api/employees/:id/leave-allowances/:leaveTypeId` `{ days, note? }` | `leave:read` and `leave:manage` |

- **Grants:** a type gives its `days` each month or each leave year (settings group `hr`: `leaveYearStartMonth`) to active employees whose status is in `paidLeaveStatusIds` or `unpaidLeaveStatusIds` (an empty list means everyone). A job runs nightly at 00:30; `POST /api/leave/grant` runs it now. Nothing is granted twice.
- **`prorate`** gives new employees their part of the period, to the nearest half day. **`carryForward`** adds what was left last leave year.
- **Available** is earned, minus approved, minus waiting. Unpaid types with 0 days have no limit (`available` is null). Asking for more gives 409, unless `allowNegativeLeave` is on.
- **Days:** days off and holidays inside the leave are not counted; `HALF_DAY` and `HOURS` take half a day. Overlapping a waiting or approved request gives 409.
- **Deciding:** nobody decides their own. The employee is notified, and can cancel approved leave until it begins.

## Holidays, events and announcements

| Endpoint | Permission |
| --- | --- |
| `GET /api/holidays`, `GET /api/holidays/calendar?from=&to=` | signed in |
| `POST`, `PATCH`, `DELETE /api/holidays` (`payMultiplier`, default `2`: what hours worked that day pay in all) | `holidays:write` |
| `GET /api/events/me`, `PUT`, `DELETE /api/events/:id/rsvp` | its audience |
| `/api/events` | `events:read`, `events:write` |
| `GET /api/announcements/me`, `POST /api/announcements/:id/acknowledge` | its audience |
| `/api/announcements`, `/:id/attachments` | `announcements:read`, `announcements:write` |

- **Audience:** chosen departments (for events also chosen employees); nothing chosen means everyone.
- **Notified once:** events when published, announcements on their publish date (an hourly job).
- **Descriptions are stored as typed.** Sanitize them before showing them as HTML.

## Assets

| Endpoint | Permission |
| --- | --- |
| `GET /api/assets/me` | any employee |
| `GET /api/asset-categories`, `GET /api/assets`, `/summary`, `/:id`, `/:id/history` | `assets:read` |
| `POST`, `PATCH`, `DELETE` on both; `POST /api/assets/:id/assign`, `/return`, `/repair`, `/retire`, `/restore` | `assets:write` |

- **Codes** are the category's prefix and the next number, unless you send one.
- **Returning** with a condition sets the status: damaged goes to maintenance, lost is retired. Assigning an asset someone holds returns it first.
- **`currentValue`** falls in a straight line, by the category's yearly rate or else its lifespan. Costs are not posted to accounting.

## Payroll

| Endpoint | Permission |
| --- | --- |
| `GET /api/pay-components`; POST, PATCH, DELETE, `PUT /values` | `payroll:read`; `payroll:settings` |
| `GET /api/payruns`, `/defaults`, `/:id`, `GET /api/payslips` | `payroll:read` |
| `POST /api/payruns`, `DELETE /:id`, `PUT /api/payslips/:id/lines`, `POST /api/payslips/send` | `payroll:read` and `payroll:write` |
| `POST /api/payruns/:id/approve`, `/reopen` | `payroll:read` and `payroll:approve` |
| `POST /api/payslips/pay`, `POST /api/salary-payments/:id/void` | `payroll:read` and `payroll:pay` |
| `GET /api/payslips/me`; `GET /api/payslips/:id`, `/:id/download` (PDF) | your own once approved, else `payroll:read` |

- **Running:** `POST /api/payruns` with no body pays the last month or week that is over, by the `hr` settings. Or send `from`, `to`, `departmentIds`, `employeeIds`, `basis`, `considerOvertime`, `components`. It covers the branch in `X-Branch-Id`, else all of yours. The result is a draft; `skipped` says who got no payslip and why.
- **`HOURLY`** pays counted hours over scheduled hours, **`DAILY_LOG`** each day with attendance, **`NONE`** the plain salary. Days off, holidays and paid leave are paid.
- **Work on a holiday or a weekly day off** adds its hours again, up to the holiday's `payMultiplier` or `dayOffPayMultiplier` in the `hr` settings (both `2` by default: two times the rate in all). A day that is both pays the higher one, once.
- **Drafts** take bonuses and deductions by hand (`PUT /lines`), never on your own payslip.
- **Approving** posts the cost on the period's last day (today if that day is closed), and employees see their payslip. `reopen` undoes it while nothing is paid.
- **`send` and `pay`** take `payrunId` (what is left to do) or `payslipIds`. Paying makes one payment per branch; voiding it unpays all its payslips.
- Don't enter salaries as expenses as well: they would count twice.

## Documents: PDF, Excel, barcodes

| Endpoint | Permission |
| --- | --- |
| `GET /api/documents/kinds` | signed in (lists only the kinds you may request, with a JSON Schema of their params) |
| `POST /api/documents` `{ kind, format, params }` | the kind's own permission |
| `GET /api/documents`, `GET /api/documents/:id`, `GET /api/documents/:id/download`, `DELETE /api/documents/:id` | the requester only (others get 404) |

- **Background documents:** `POST /api/documents` queues a job on the `documents` queue and returns it as `QUEUED`. Poll `GET /api/documents/:id` for `status` and `progress`; when `DONE`, download through `/download` or the signed `url`. Files are kept 24 hours, and a person may have 5 jobs waiting at once (429 beyond that). The requester gets live `document.updated` events on the realtime socket, and a notification when it is ready or failed.
- **Kinds so far:** `employees.list` (pdf, xlsx, csv; the filters of `GET /api/employees`; salaries only with `salaries:read`), `barcodes.labels` (variant labels, pdf) and `barcodes.serials` (serial labels with a QR code, pdf; records the print).
- **Adding a kind:** implement `DocumentKind` and register it in `onModuleInit`; see `docs/build-plan/09-documents-pdf-excel-barcode.md`.
- **PDFs** are made on the server with pdfmake. Bangla text gets Noto Sans Bengali automatically. The letterhead comes from company or branch settings. Sizes: A4, A4 landscape, 80 mm receipt.
- **Spreadsheets:** .xlsx is streamed. CSV is UTF-8 with a BOM, and cells that look like formulas are defused. Imports check headings (422 `MISSING_COLUMNS`) and return a .xlsx of failed rows with reasons.
- **Barcodes:** Code 128, EAN-13 and QR as PNG or SVG.

## Audit log

Every create, change, delete and restore in the app is recorded: roles, branches, employees (and their details and documents), accounts, departments, designations, employee statuses, work shifts, settings, policy texts and payment methods. So are security events:

- sign-ins (`LOGIN`: method, device, session) and refused sign-ins (`LOGIN_FAILED`: wrong password, unknown email, inactive or deleted account, rejected passkey; the caller still only sees a generic message);
- sign-outs: one session (`LOGOUT`), another device from the session list (`SESSION_REVOKED`), log out everywhere (`LOGOUT_ALL`);
- passwords: changed, reset, reset code requested, wrong reset code; passkeys added or removed; set-password links sent; two-step sign-in turned on, off or reset, new recovery codes;
- requests refused for lack of permission (`ACCESS_DENIED`, HTTP 403) by signed-in users, with the URL and reason.

- Each entry has the record (type, ID and its name at the time), the action, the changed fields with old and new values, who did it, their IP address and browser, and when.
- `GET /api/audit-logs` (permission `audit_logs:read`, super admin only by default) lists entries newest first, filtered by `entityType`, `entityId`, `action`, `actorId`, `from` and `to`, and `search` (text in the record name, in who acted: name or email, or in the IP address).
- Sensitive values are stored in entries of their own that need their permission as well: salaries (`salaries:read`), NID/TIN (`employees:read_sensitive`), employee documents (`employee_documents:read`).
- Entries cannot be changed or deleted through the API, and they outlive the records they describe.

## Moving from Laravel

`prisma/legacy-import/` copies the Laravel database into a freshly migrated and seeded one, step by step, in this order: `branches`, `users`, `employees`, `settings`, `contacts`, `catalog`, `product-content`, `stock`, `opening`, `history`, `money`, `hr`, `chat`, `after-sales`, `store`, `website`, `media`, `lock`. Run `npm run legacy:import` without arguments to list them. Every Laravel id is kept in `legacy_id_map`, so a step can run again and skips what it already brought. The run ends with a list of what it could not bring, row by row.

- **Opening position:** stock comes in as OPENING movements. One opening journal per shop holds the stock value, each contact's balance and advances, and the payment method balances, which come from the owners' count in `LEGACY_MONEY_FILE`. The first run writes that file to fill in.
- **History:** sales, purchases, returns and online orders keep Laravel's totals and post nothing. Expenses and director deposits and withdrawals are posted on their own dates against opening balances.
- **Lock:** the last step, `lock`, locks every shop up to the day before the cut-over (`LEGACY_CUTOVER_DATE`, default today), so nothing can be posted into the imported past.
- **Media:** files are read from `LEGACY_MEDIA_BASE_URL` and stored like uploads, keeping the old link on the file.
- **Check:** `npm run legacy:verify` compares counts and money with Laravel (stock per shop, contact and director balances, trial balance, document totals, orders, content). Run it after every import; it must pass before go-live.

## Deployment

The `Dockerfile` builds one image for the API and the worker (`--target api`, the default) and a migration image (`--target migrate`: `prisma migrate deploy` then the idempotent seed). Release order: run the migration image once, then start the API (`APP_ROLE=api`, port 3000, health check on `/api/health`) and the worker (`node dist/worker.js`, health check off). Settings come from the environment (`.env.example` lists them); the image holds no secrets. CI builds both targets on every push and publishes the OpenAPI document as the `openapi` artifact.

## Observability

Production telemetry (traces, errors, logs, metrics) goes to [NestJS Observe](https://observe.nestjs.com) through `ObserveModule`, which is registered but sends nothing until `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` are set: run `npx @nestjs/observe link` in the project (it asks you to approve in the browser with your Observe account and writes both keys to `.env`), then put the same two keys in the server's environment. Captured requests and error messages are scrubbed by the agent's default redaction before they leave the process, log lines are not forwarded (`forwardLogs` is off), and each request trace carries the signed-in user's id.

## Response format

Successful responses are wrapped by `TransformInterceptor`:

```json
{ "success": true, "statusCode": 200, "data": { ... }, "timestamp": "..." }
```

Errors are produced by `AllExceptionsFilter`:

```json
{ "success": false, "statusCode": 400, "message": "...", "path": "/api/...", "timestamp": "..." }
```

Use `@BypassTransform()` for endpoints that must return a raw body (health checks, file streams).

## Retries and idempotency

Routes marked `@IdempotentRoute()` (from `@nestjs/idempotency`, records in Redis) accept an `Idempotency-Key` header: the frontend makes a UUID when a form opens and sends it with every attempt, and a retry (a double click, a lost response) gets the first attempt's result instead of repeating the action. Keys are per signed-in user and kept 24 hours. The same key with a different body is refused with 422; a key whose first request is still running gets 409 and `Retry-After`. `POST /api/users` uses it today; every route that moves money (payments, sales, returns) must use `@IdempotentRoute({ required: true })`.

## Background work

- Email goes through the BullMQ `mail` queue; each feature renders its own templates.
- Downloadable documents (PDF, Excel, CSV) go through the `documents` queue (see Documents above).
- Live updates to browsers go through `RealtimeService`, which publishes through Redis, so the worker can push too.
- `APP_ROLE` decides what a process runs. `all` (default, one process does everything) suits development and a single server. In production run the API with `APP_ROLE=api` and one or more `node dist/worker.js` processes beside it, so slow jobs (mail, PDFs, payroll) never take CPU from requests and each side scales on its own. Queue processors live in `<name>-worker.module.ts` files imported by `src/workers.module.ts`, never in the module that adds the jobs.
- Scheduled jobs use `@nestjs/schedule` plus `@OnOneInstance()` from `@nestjs/locks`, with locks stored in Redis, so a job runs on one instance when the API is scaled out. Example: `auth/jobs/session-cleanup.job.ts` deletes login history older than 90 days every night; `files/files-cleanup.job.ts` deletes unused files; `documents/document-jobs-cleanup.job.ts` deletes expired documents every hour; `notifications/notifications-cleanup.job.ts` deletes notifications older than 90 days.
