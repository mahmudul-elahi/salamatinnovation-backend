# Step 06: User accounts, profile, employee details

**Status:** ✅ Done (completed 2026-12-03; frontend wiring listed below) · **Depends on:** 05

## Goal
Everything Laravel had around a user beyond step 05: own profile and time zone, the admin user list, invitations, directors as users, and the full HR profile (personal data, emergency contacts, addresses, documents, dated job history).

## What exists
- **Accounts** (`src/modules/accounts/`): `User.kind` (`STAFF | DIRECTOR`), `User.title`, `User.timezone`. `/api/users` lists every account but the super admin (`employeeCode` set for employees) and creates, edits, deletes and restores accounts without an employee profile; on employee accounts it changes only `title` and `kind`. `POST /api/users` emails a set-password link like `POST /api/employees`. `POST /api/roles/:id/members` gives several accounts a role. `AccountRulesService` holds the rules employees and accounts share (no escalation, branch scope, unique email, invite email).
- **Profile:** `PATCH /api/me` (name, email, phone, title), `PATCH /api/me/timezone`, `GET /api/timezones`; `GET /api/auth/me` returns `kind`, `title`, `timezone`, `timezoneIsDefault`. `APP_TIMEZONE` (default `Asia/Dhaka`) is the business time zone.
- **Invitations:** `GET /api/auth/set-password/:token` checks a link without using it up; `POST /api/auth/reset-password` sets the password.
- **Employee details** (`src/modules/employees/`): `employee_personal` (NID/TIN behind `employees:read_sensitive`), `employee_addresses` (present, permanent), `employee_emergency_contacts`, `employee_documents` (MinIO, type checked from the bytes, download links that force the original file name), `employee_job_history` (one dated chain per department, designation, status and salary; backfilled for existing employees by the migration). `POST /api/users/:id/employee` makes an account an employee.
- **Permissions added:** `users:read`, `users:write`, `users:delete`, `employees:read_sensitive`, `employee_documents:read`, `employee_documents:write`. The demo HR Manager role gets them on a fresh seed; existing roles must be given them through `/api/roles`.

## Mapping
| Laravel | NestJS |
|---|---|
| `users.role = 'director'`, `is_employee` | `User.kind = DIRECTOR`; "is employee" = has an `Employee` row |
| `landlord/users` (non-employee accounts only) | `/api/users` (every account; non-employee accounts managed here) |
| `user-invite` + `user_profiles.invitation_token` (3 days) + `user-join` (first/last name, password) | `POST /api/users` + set-password token in Redis (7 days) + `POST /api/auth/reset-password`; the name is set at invite |
| `employee_profiles` | `employees` (gender, joining date) + `employee_personal` (the rest); `phone_number` is `users.phone` |
| `employee_contacts` keys `emergency_*`, `contact_*` | `employee_emergency_contacts` rows (several per employee) |
| `employee_contacts` keys `residential_*`, `permanent_*`; `employee_profiles.residential_address`, `permanent_address`, `address` | `employee_addresses` (`PRESENT`, `PERMANENT`): address, area (thana), district, country, postal code |
| `employee_documents.file_path` | `employee_documents.fileKey` + `fileName`, `mimeType`, `size` |
| `employee_departments`, `employee_designations`, `employee_status`, `employee_salaries` | `employee_job_history` (`type`, `refId`, `label`, `amount`, `startDate`, `endDate`) |
| `attach-user-role` / `detach-user-role` | `POST /api/roles/:id/members` / replaced: every account has exactly one role |

## Decisions
- ⭐ **Back-dated job changes.** Laravel's `updateJobHistory` always started the change today. `POST /job-history` takes an optional `startDate`, down to the current value's start; the same day corrects the current value, and going back to the previous value on that day undoes the change. Future dates are refused (nothing would apply them).
- ⭐ **Every edit keeps job history.** `PATCH /api/employees/:id` changing department, designation, status or salary records the change from today; a new joining date moves the first rows (refused if a later change would come first).
- ⭐ **Several emergency contacts** instead of Laravel's single set of keys.
- ⭐ **Documents are checked by content** (PDF, images, Word, Excel; 20 MB as in Laravel) and download as attachments, so an uploaded HTML or SVG file never opens as a page.
- **No admin-set passwords.** Laravel's `POST users` took a password; NestJS always emails a set-password link.
- **Address ids dropped.** Laravel's `*_country_id`, `*_district_id`, `*_area_id` pointed at location tables that are not ported yet; the names are kept as text.

## Gaps
- [x] Laravel `employee_contacts` keys `contact_name`, `contact_email` (a second contact person, not marked emergency): moved to step 30's import rules (migrated as an emergency contact with no relation).
- [x] Documents move to the files library: moved to step 08's checklist (`fileKey` becomes a file id there).
- [x] Directors' finance fields and `/api/directors`: step 16 builds them on `User.kind = DIRECTOR` (already in its design).
- [x] Dates: decided (2026-12-03) the API always sends UTC, and the frontend shows them in `timezone` from `GET /auth/me` (the user's choice or the business default). Laravel formatted dates on the server; one rule on the client is simpler and keeps the API cacheable.
- [x] Your own record, read-only, needing no permission: `GET /api/employees/me/personal` (NID and TIN included), `/me/addresses`, `/me/emergency-contacts`, `/me/documents` and `/me/job-history` (salary included). Editing stays with HR (`employees:write`), as in Laravel.

## Tests
- E2e (`test/accounts.e2e-spec.ts`, `test/employee-details.e2e-spec.ts`): director listed in `/api/users` but not in `/api/employees`; set-password link checked then used; make employee; role members all-or-nothing; `/me` and time zones; back-dated designation change closes the old row and keeps the current value right; corrections and undo; salary rows behind salary permissions; NID hidden without `employees:read_sensitive` (also in the history); addresses; emergency contacts; document upload, type check, download name, delete.
- Unit: job history rules (table-driven), `JobHistoryService` against an in-memory store, calendar dates and time zones, document type and file name checks, `AccountsService` rules.

## Done when
- [x] Every route in the checklist below has a NestJS equivalent.
- [x] Employee data from Laravel's `employee_profiles`, `employee_contacts` and the four history tables can be migrated (step 30) without losing any field (see Mapping; country/district/area ids are dropped on purpose).

## Frontend screens (checked 2026-12-02)
_Frontend work: the API for each item is built and tested._
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] `general/user-roles/users` lists accounts from `GET /employees`; switch it to `GET /users`, so directors and accounts without an employee profile show up.
- [ ] `hrm/employee/employees/[id]` should add tabs for personal details, addresses, emergency contacts, documents and job history (all built in this step).
- [ ] `/admin/account` profile tab: wire `PATCH /me` and `PATCH /me/timezone` (+ `GET /timezones`), and show dates in `timezone` from `/auth/me`.
- [ ] `/reset-password?token=` (set-password link): call `GET /auth/set-password/:token` first to show "link expired" before the form.
- [ ] `accounting/directors/create-directors` asks for a password. Directors are invited instead (`POST /users` with `kind: DIRECTOR`, step 16 adds the finance fields); the form drops the password field.
- [ ] A "My details" view for staff (from the account menu): `GET /api/employees/me/{personal,addresses,emergency-contacts,documents,job-history}`.

- [x] ⭐ NID and TIN are stored encrypted with `SecretBox` (`ENCRYPTION_KEY`); reads open them, and values stored before still read. The seed seals any left in plain text (it runs in production too). The audit log keeps only the last four digits (`••••6789`, marked "(changed)" when only the rest changed), and a migration masked the entries written before.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (26)

- [x] `POST /api/admin/change-avatar` (ProfileController@avatar) → PUT /api/employees/me/photo
- [x] `PATCH /api/admin/change-password` (ProfilePasswordController@password) → POST /api/auth/change-password
- [x] `DELETE /api/admin/hrm/employee-documents/{document}` (EmployeeDocumentController@destroy) → DELETE /api/employees/:id/documents/:documentId
- [x] `GET /api/admin/hrm/employees/{employee}/contacts` (EmployeeContactController@index) → GET /api/employees/:id/emergency-contacts
- [x] `POST /api/admin/hrm/employees/{employee}/contacts` (EmployeeContactController@update) → POST/PATCH/DELETE /api/employees/:id/emergency-contacts
- [x] `GET /api/admin/hrm/employees/{employee}/contacts/address` (EmployeeContactController@indexAddress) → GET /api/employees/:id/addresses
- [x] `POST /api/admin/hrm/employees/{employee}/contacts/address` (EmployeeContactController@updateAddress) → PUT /api/employees/:id/addresses
- [x] `GET /api/admin/hrm/employees/{employee}/documents` (EmployeeDocumentController@index) → GET /api/employees/:id/documents
- [x] `POST /api/admin/hrm/employees/{employee}/documents` (EmployeeDocumentController@store) → POST /api/employees/:id/documents
- [x] `GET /api/admin/hrm/employees/{employee}/job-history` (EmployeeDetailController@jobHistory) → GET /api/employees/:id/job-history
- [x] `POST /api/admin/hrm/employees/{employee}/job-history` (EmployeeDetailController@updateJobHistory) → POST /api/employees/:id/job-history (can back-date)
- [x] `POST /api/admin/hrm/employees/{user}/make-employee` (EmployeeController@makeEmployee) → POST /api/users/:id/employee
- [x] `POST /api/admin/landlord/attach-user-role/{role}` (DetachUserRoleController@attach) → POST /api/roles/:id/members
- [x] `PATCH /api/admin/landlord/detach-user-role/{user}` (DetachUserRoleController@detach) → replaced by PATCH /api/users/:id or POST /api/roles/:id/members: every account must have a role
- [x] `POST /api/admin/landlord/user-invite` (UserInviteController@invite) → POST /api/users (emails a set-password link)
- [x] `GET /api/admin/landlord/users` (UserController@index) → GET /api/users
- [x] `POST /api/admin/landlord/users` (UserController@store) → POST /api/users (invite instead of an admin-set password)
- [x] `DELETE /api/admin/landlord/users/{user}` (UserController@destroy) → DELETE /api/users/:id (+ restore)
- [x] `GET /api/admin/landlord/users/{user}` (UserController@show) → GET /api/users/:id
- [x] `PUT|PATCH /api/admin/landlord/users/{user}` (UserController@update) → PATCH /api/users/:id
- [x] `GET /api/admin/profile` (ProfileController@index) → GET /api/auth/me
- [x] `POST /api/admin/profile` (ProfileController@update) → PATCH /api/me
- [x] `PATCH /api/admin/profile/timezone` (ProfileController@updateTimezone) → PATCH /api/me/timezone
- [x] `GET /api/admin/profile/timezones` (ProfileController@timezones) → GET /api/timezones
- [x] `GET /api/auth/available-token/{token}` (UserJoinController@availableToken) → GET /api/auth/set-password/:token
- [x] `POST /api/auth/user-join` (UserJoinController@join) → POST /api/auth/reset-password

### Tables (4)

- [x] `customer_profiles`: moved to step 11 (storefront customers' date of birth and gender, not a user profile)
- [x] `employee_contacts`: Hrm/EmployeeContact → `employee_emergency_contacts`, `employee_addresses`
- [x] `employee_documents`: Hrm/EmployeeDocument → `employee_documents`
- [x] `user_profiles` (legacy (no migration)): Common/User/UserProfile → replaced: invitation tokens live in Redis; first/last name is `users.name`

### Permissions (12)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_employee_documents` → `employee_documents:write` (own permission, not `employees:write`)
- [x] `create_users` → `users:write`
- [x] `delete_employee_documents` → `employee_documents:write` (own permission, not `employees:delete`)
- [x] `delete_users` → `users:delete`
- [x] `job_history_employees` → `employees:read`
- [x] `update_employees_contact_address` → `employees:write`
- [x] `update_employees_contacts` → `employees:write`
- [x] `update_users` → `users:write`
- [x] `view_employee_documents` → `employee_documents:read` (own permission, not `employees:read`)
- [x] `view_employees_contact_address` → `employees:read`
- [x] `view_employees_contacts` → `employees:read`
- [x] `view_users` → `users:read`

</details>
