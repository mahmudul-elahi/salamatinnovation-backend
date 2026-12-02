# Step 06: User accounts, profile, employee details

**Status:** ⬜ · **Depends on:** 05

## Goal
Everything Laravel had around a user beyond step 05: own profile and time zone, the admin user list, invitations, directors as users, and the full HR profile (personal data, emergency contacts, addresses, documents, dated job history).

## Laravel code to read
- `Profile/ProfileController.php` (`index`, `update`, `avatar`, `updateTimezone`, `timezones`), `Profile/ProfilePasswordController.php`, `Resources/Profile/ProfileResource.php`
- `Landlord/User/UserController.php`, `UserInviteController.php` + `Mail/Landlord/User/InviteUserMail.php`, `Auth/UserJoinController.php` (`join`, `availableToken`), `Services/Landlord/User/UserService.php`, `Repositories/User/UserRepository.php`
- `Hrm/EmployeeContactController.php`, `Hrm/EmployeeDocumentController.php`, `Hrm/EmployeeDetailController.php` (`jobHistory`, `updateJobHistory`), `Hrm/EmployeeController@makeEmployee`
- Models: `User` (`name, email, title, phone, profile_photo, role, status, is_employee, timezone`), `Hrm/EmployeeProfile`, `Hrm/EmployeeContact` (key/value), `Hrm/EmployeeDocument`, `Common/User/UserProfile`

## Laravel behaviour to match
1. **Own profile:** `GET/POST profile` (name, email, phone, title), `POST change-avatar`, `PATCH change-password` (current + new), `PATCH profile/timezone`, `GET profile/timezones` (list of IANA zones). Dates and times in Laravel responses are shown in the user's time zone (`to_user_timezone_*` helpers).
2. **User list** (`landlord/users`): every login account, including **directors** (`users.role = 'director'`, used by finance in step 16) and non-employee admins. Create/update/delete; status active/inactive.
3. **Invite** (`landlord/user-invite`): email with a token → `GET auth/available-token/{token}` checks it → `POST auth/user-join` sets name and password.
4. **Make employee** (`hrm/employees/{user}/make-employee`): turns an existing user into an employee.
5. **HR profile fields** (`employee_profiles`): gender, joining date, phone + country, marital status, religion, date of birth, place of birth, TIN, NID, address, residential address, permanent address, job level, blood group.
6. **Emergency contacts** (`employee_contacts` key/value) and **address** (`contacts/address`).
7. **Documents** (`employee_documents`: name, file, added by): list, upload, delete.
8. **Job history:** dated rows for department, designation, status and salary (`start_date`, `end_date`, current = no end date). `POST job-history` `{ type: department|designation|status|salary, id/amount, start_date }` closes the current row and opens a new one, and can be back-dated.

## NestJS design
**Users vs employees.** In NestJS every non-super-admin user is an employee. Directors (owners/investors) may not be staff, so:
- ⭐ Add `User.kind` enum `STAFF | DIRECTOR`. A director is a user who may or may not sign in (`canSignIn`), with an optional `Employee` row. Step 16 uses `User.kind = DIRECTOR`.
- `GET /api/users` (`users:read`) lists all accounts with kind, role, branches and status. Staff are still created through `/api/employees`; directors through `/api/directors` (step 16). This replaces `landlord/users`.
- "Make employee": `POST /api/users/:id/employee` (creates the `Employee` row for a director who also works in the business).

**Profile** (`src/modules/users/`):
| Endpoint | Laravel |
|---|---|
| `GET /api/auth/me`, `PATCH /api/me` (name, phone, title) | `GET/POST profile` |
| `PUT/DELETE /api/employees/me/photo` (exists) | `change-avatar` |
| `POST /api/auth/change-password` (exists) | `change-password` |
| `PATCH /api/me/timezone`, `GET /api/timezones` | `profile/timezone`, `profile/timezones` |

**Invitations.** NestJS already sends a set-password link to new employees. Laravel's flow (`user-invite` + `available-token` + `user-join`) maps to:
- `POST /api/users/invite` `{ email, roleId, branchIds, kind }` creates an inactive account and sends the link;
- `GET /api/auth/set-password/:token` (check validity; replaces `available-token`);
- `POST /api/auth/reset-password` (exists; replaces `user-join`).

**HR profile** (`prisma/schema/employees.prisma`, add to `Employee` or a 1:1 `EmployeePersonal`):
```prisma
model EmployeePersonal {
  employeeId     String    @id
  dateOfBirth    DateTime? @db.Date
  placeOfBirth   String?
  maritalStatus  MaritalStatus?
  religion       String?
  bloodGroup     String?
  nidNo          String?   /// sensitive: only with employees:read_sensitive
  tinNo          String?
  jobLevel       String?
  presentAddress String?
  permanentAddress String?
  @@map("employee_personal")
}
model EmployeeEmergencyContact { id String @id @default(uuid())  employeeId String  name String  relation String?  phone String  address String?  @@map("employee_emergency_contacts") }
model EmployeeDocument { id String @id @default(uuid())  employeeId String  name String  fileId String  expiresAt DateTime? @db.Date  addedBy String  createdAt DateTime @default(now())  @@map("employee_documents") }
/// Dated job history, like Laravel's employee_departments/designations/status/salaries.
model EmployeeJobHistory {
  id          String   @id @default(uuid())
  employeeId  String
  type        JobHistoryType /// DEPARTMENT, DESIGNATION, STATUS, SALARY
  refId       String?        /// department/designation/status id
  amount      Decimal? @db.Decimal(15, 4) /// SALARY only (needs salaries:read to see)
  startDate   DateTime @db.Date
  endDate     DateTime? @db.Date
  createdBy   String
  createdAt   DateTime @default(now())
  @@index([employeeId, type, startDate])
  @@map("employee_job_history")
}
```
Rules: changing department, designation, status or salary through `PATCH /api/employees/:id` also writes a history row dated today. `POST /api/employees/:id/job-history` adds a back-dated change: it closes the open row the day before and updates the current value if the new row is the latest. Salary history already exists in NestJS; move it into this table or keep it and add the other three types.

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET/PUT /api/employees/:id/personal` | `employees:read` / `employees:write` (NID/TIN need `employees:read_sensitive`) | `employees/{id}/profile` |
| `/api/employees/:id/emergency-contacts` CRUD | `employees:write` | `contacts` |
| `GET/PUT /api/employees/:id/addresses` | `employees:write` | `contacts/address` |
| `/api/employees/:id/documents` list/upload/delete (uses step 08 files) | `employee_documents:read`, `employee_documents:write` | `documents`, `employee-documents/{document}` |
| `GET/POST /api/employees/:id/job-history` | `employees:read`, `employees:write` (+ `salaries:*` for salary rows) | `job-history` |

## Tests
- E2e: back-dated designation change closes the old row and keeps the current value right; NID is hidden without `employees:read_sensitive`; document upload and delete; director listed in `/api/users` but not in `/api/employees`.

## Done when
- [ ] Every route in the checklist below has a NestJS equivalent.
- [ ] Employee data from Laravel's `employee_profiles`, `employee_contacts` and the four history tables can be migrated (step 30) without losing any field.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (26)

- [x] `POST /api/admin/change-avatar` (ProfileController@avatar) → PUT /api/employees/me/photo
- [x] `PATCH /api/admin/change-password` (ProfilePasswordController@password) → POST /api/auth/change-password
- [ ] `DELETE /api/admin/hrm/employee-documents/{document}` (EmployeeDocumentController@destroy)
- [ ] `GET /api/admin/hrm/employees/{employee}/contacts` (EmployeeContactController@index)
- [ ] `POST /api/admin/hrm/employees/{employee}/contacts` (EmployeeContactController@update)
- [ ] `GET /api/admin/hrm/employees/{employee}/contacts/address` (EmployeeContactController@indexAddress)
- [ ] `POST /api/admin/hrm/employees/{employee}/contacts/address` (EmployeeContactController@updateAddress)
- [ ] `GET /api/admin/hrm/employees/{employee}/documents` (EmployeeDocumentController@index)
- [ ] `POST /api/admin/hrm/employees/{employee}/documents` (EmployeeDocumentController@store)
- [ ] `GET /api/admin/hrm/employees/{employee}/job-history` (EmployeeDetailController@jobHistory)
- [ ] `POST /api/admin/hrm/employees/{employee}/job-history` (EmployeeDetailController@updateJobHistory)
- [ ] `POST /api/admin/hrm/employees/{user}/make-employee` (EmployeeController@makeEmployee)
- [ ] `POST /api/admin/landlord/attach-user-role/{role}` (DetachUserRoleController@attach)
- [ ] `PATCH /api/admin/landlord/detach-user-role/{user}` (DetachUserRoleController@detach)
- [ ] `POST /api/admin/landlord/user-invite` (UserInviteController@invite)
- [ ] `GET /api/admin/landlord/users` (UserController@index)
- [ ] `POST /api/admin/landlord/users` (UserController@store)
- [ ] `DELETE /api/admin/landlord/users/{user}` (UserController@destroy)
- [ ] `GET /api/admin/landlord/users/{user}` (UserController@show)
- [ ] `PUT|PATCH /api/admin/landlord/users/{user}` (UserController@update)
- [ ] `GET /api/admin/profile` (ProfileController@index)
- [ ] `POST /api/admin/profile` (ProfileController@update)
- [ ] `PATCH /api/admin/profile/timezone` (ProfileController@updateTimezone)
- [ ] `GET /api/admin/profile/timezones` (ProfileController@timezones)
- [ ] `GET /api/auth/available-token/{token}` (UserJoinController@availableToken)
- [ ] `POST /api/auth/user-join` (UserJoinController@join)

### Tables (4)

- [ ] `customer_profiles`
- [ ] `employee_contacts`: Hrm/EmployeeContact
- [ ] `employee_documents`: Hrm/EmployeeDocument
- [ ] `user_profiles` (legacy (no migration)): Common/User/UserProfile

### Permissions (12)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `create_employee_documents` → `employees:write`
- [ ] `create_users` → `users:write`
- [ ] `delete_employee_documents` → `employees:delete`
- [ ] `delete_users` → `users:delete`
- [ ] `job_history_employees` → `employees:read`
- [ ] `update_employees_contact_address` → `employees:write`
- [ ] `update_employees_contacts` → `employees:write`
- [ ] `update_users` → `users:write`
- [ ] `view_employee_documents` → `employees:read`
- [ ] `view_employees_contact_address` → `employees:read`
- [ ] `view_employees_contacts` → `employees:read`
- [ ] `view_users` → `users:read`

</details>
