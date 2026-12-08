# Step 23: Leave, holidays, events, announcements, assets

**Status:** ✅ Done (2026-12-08) · **Depends on:** 22, 10

## Goal
Leave types and monthly entitlements, leave requests (full day, several days, or hours) with approval, holidays and the holiday calendar, company events and announcements for chosen departments or people, and company assets assigned to staff.

## What exists
- `src/modules/leave/`: `leave-rules.ts` (leave year, grants, day counting, who may ask), types, allowances with the nightly grant job, requests.
- `src/modules/communications/`: holidays (`holiday-dates.ts`), events, announcements, and the attachments that leave requests also use.
- `src/modules/assets/`: categories, assets, their ledger, `asset-value.ts`.
- `src/modules/attendance/away-days.ts`: holidays, approved leave and marks per employee and day. The calendar, stats, report and its file use it.
- Tables `leave_types`, `leave_grants`, `leave_requests`, `hr_attachments`, `holidays`, `company_events`, `event_rsvps`, `announcements`, `announcement_receipts`, `attendance_marks`, `asset_categories`, `assets`, `asset_moves`, and the audience join tables.
- See the README sections "Leave", "Holidays, events and announcements" and "Assets". The design below is the original plan; where they differ, the code and this part are right.

## Decisions
- **Grants:** a leave type gives its days each month (Laravel) or once a year (the frontend's annual quota). Pro-rating is to the nearest half day and off by default; without it, people who join mid-year also get the earlier months, as in Laravel.
- **Grants are never reduced.** Used leave is the sum of approved requests; Laravel subtracted it from `employee_leaves.day`.
- **An admin's change is a row of its own** (one per type and leave year), instead of Laravel's `is_updated`.
- **The balance is checked over the leave year** (Laravel looked at the month's row only) and counts what will be granted by the leave's last day, so leave can be booked ahead. Over the balance is refused unless `allowNegativeLeave` is on. The plan proposed allowing it; Laravel refused too.
- **Unpaid types with 0 days have no limit.**
- **Days off and holidays inside leave are not counted** (Laravel refused such requests). Half days and hours take 0.5 day. Leave over the turn of the leave year counts in the year it starts.
- **Carry forward has no cap** and is worked out again each night, as last year's leave can still be approved or taken back.
- **The leave year's first month should not change during a year** once yearly types were granted: they would be granted again for the new year.
- **Report order:** attendance, a manager's mark, day off, holiday, leave, absent. A mark (`ABSENT`, `DAY_OFF`, `HOLIDAY`) is the frontend's override; "present" means adding attendance, "leave" a leave request.
- **Events:** Laravel's bulk or individual type became the audience; nobody chosen means everyone. People are notified once, for announcements on the publish date.
- **Descriptions are stored as typed.** The frontend must sanitize them before showing HTML.
- **Assets** are company-wide, and their cost is not posted to the books. Depreciation is straight-line: the category's yearly rate, else its lifespan.

## Notes for later steps
- Step 24: use `loadAwayDays` for holidays, paid leave and marks.
- Step 30: see there.

## Laravel code to read
- Leave: `Hrm/LeaveTypeController.php` (`leave_types`: `name, type paid|unpaid, day, enable`), `Hrm/LeaveRequestController.php` (`leave_requests`: `user_id, leave_type_id, leave_duration single_day|multi_day|hours, status, note, date, start_date, end_date, start_time, end_time`; overlap checks), `Notifications/Hrm/LeaveStatusNotification.php`, `Hrm/Support/SupportController.php` (`support/employees`, `support/leave-types`, `support/employees/{id}/leave-allowances`), `Hrm/EmployeeDetailController.php` (`leave-allowances`, `leave-summary`)
- Entitlements: `employee_leaves` (`employee_id, leave_type_id, day, is_updated, start_date, end_date`), `Jobs/Hrm/AssignEmployeeLeavesJob.php`, `Landlord/Setting/Leave/LeaveSettingController.php` (`leave-settings`, `leave-settings/assign`); settings `start_month`, `statuses_for_paid_leave`, `statuses_for_unpaid_leave`
- Holidays: `Hrm/HolidayController.php` (`holidays`: `name, start_date, end_date, department_id, description`; `holidays-calendar`)
- Events: `Hrm/EventController.php` (`events`: `event_type, title, start_datetime, end_datetime, location, description`; audience `event_department`, `event_user`), `Notifications/Hrm/EventNotification.php`
- Announcements: `Hrm/AnnouncementController.php` (`announcements`: `title, start_date, end_date, description`; audience `announcement_department`), `Notifications/Hrm/AnnouncementNotification.php`
- Assets: `Hrm/{AssetCategoryController, AssetController}.php` (`asset_categories`: `name, status`; `assets`: `asset_category_id, asset_name, asset_code, serial_number, purchase_date, purchase_cost, note`; `asset_assignments`: `asset_id, employee_id, assigned_date, returned_date, condition, note, return_note`; `assign`, `return`, `history`)

## Laravel behaviour to match
1. **Leave year** starts in `start_month`. For every month of the leave year that has started, each active employee gets an entitlement row per enabled leave type of `day` days, **if their employee status is in the paid (or unpaid) status list** (an empty list means everyone). Rows an admin has edited (`is_updated`) are never overwritten. The job is idempotent. It runs from `leave-settings/assign` (its monthly schedule is commented out in `routes/console.php`).
2. **Leave request:** single day (`date`), several days (`start_date`–`end_date`), or hours (`date` + `start_time`–`end_time`); overlapping requests rejected; approve/reject; the employee is notified.
3. **Allowances and summary** per employee: entitled, used, remaining per type.
4. **Holidays:** for everyone or one department; date range; calendar view by month or year.
5. **Events:** type, time range, location; for departments and/or chosen employees, who are notified.
6. **Announcements:** date range; for departments; notified.
7. **Assets:** categories; assets with code, serial, cost; assign to an employee with condition and note; return with a note; history.

## NestJS design
```prisma
model LeaveType { id String @id @default(uuid())  name String @unique  isPaid Boolean  daysPerMonth Decimal @db.Decimal(6, 2) /// Laravel "day", granted each month
  isEnabled Boolean @default(true)  @@map("leave_types") }
/// Entitlement and usage as a ledger: GRANT rows (Laravel employee_leaves) and USE rows (approved requests).
model LeaveLedger { id String @id @default(uuid())  employeeId String  leaveTypeId String  kind LeaveLedgerKind /// GRANT, USE, ADJUST
  days Decimal @db.Decimal(6, 2)  periodStart DateTime @db.Date  periodEnd DateTime @db.Date  isManual Boolean @default(false) /// Laravel is_updated
  leaveRequestId String?  createdAt DateTime @default(now())
  @@unique([employeeId, leaveTypeId, kind, periodStart])
  @@map("leave_ledger") }
model LeaveRequest { id String @id @default(uuid())  employeeId String  leaveTypeId String  duration LeaveDuration /// SINGLE_DAY, MULTI_DAY, HOURS
  startDate DateTime @db.Date  endDate DateTime @db.Date  startTime String?  endTime String?  days Decimal @db.Decimal(6, 2)  note String?  status ReviewStatus  decidedBy String?  decidedAt DateTime?  createdAt DateTime @default(now())  @@map("leave_requests") }
model Holiday { id String @id @default(uuid())  name String  startDate DateTime @db.Date  endDate DateTime @db.Date  departmentId String?  description String?  @@map("holidays") }
model CalendarEvent { id String @id @default(uuid())  type String  title String  startsAt DateTime  endsAt DateTime  location String?  description String?  departmentIds String[]  employeeIds String[]  createdBy String  @@map("calendar_events") }
model Announcement { id String @id @default(uuid())  title String  description String  startDate DateTime @db.Date  endDate DateTime? @db.Date  departmentIds String[]  createdBy String  createdAt DateTime @default(now())  @@map("announcements") }
model AssetCategory { id String @id @default(uuid())  name String @unique  isActive Boolean @default(true)  @@map("asset_categories") }
model Asset { id String @id @default(uuid())  categoryId String  name String  code String @unique  serial String?  purchaseDate DateTime? @db.Date  purchaseCost Decimal? @db.Decimal(15, 4)  note String?  status AssetStatus /// AVAILABLE, ASSIGNED, RETIRED
  @@map("assets") }
model AssetAssignment { id String @id @default(uuid())  assetId String  employeeId String  assignedDate DateTime @db.Date  returnedDate DateTime? @db.Date  condition String?  note String?  returnNote String?  @@map("asset_assignments") }
```
- **Grant job** `LeaveGrantService.grant(asOf)` copies Laravel's rule exactly (leave year from `startMonth`, eligibility by employee status, skip existing and manual rows). ⭐ It runs on `@Cron('5 0 1 * *')` + `@OnOneInstance` and from the manual endpoint.
- ⭐ Approved requests write USE rows, so the remaining balance is a sum, and requests over the balance can be refused (setting `leave.allowNegativeBalance`, default true to match Laravel).
- ⭐ Days on a request exclude holidays and weekend days of the employee's shift.
- Leave settings group: `startMonth`, `paidLeaveStatusIds`, `unpaidLeaveStatusIds`.
- Notifications: leave decided, event created, announcement published (step 10).

| Endpoint | Permission | Laravel |
|---|---|---|
| `/api/leave-types` CRUD | `leave_types:*` | `hrm/leave-types*`, `support/leave-types` |
| `/api/leave-requests` CRUD (own: signed in), `PATCH /:id/status` | `leave:read`, `leave:write`, `leave:approve` | `hrm/leave-requests*` |
| `GET /api/employees/:id/leave-allowances`, `/leave-summary` | `leave:read` (own: signed in) | `employees/{id}/leave-allowances`, `leave-summary`, `support/employees/{id}/leave-allowances` |
| `GET/PATCH /api/settings/leave`, `POST /api/leave/grant` | `settings:write`, `leave:admin` | `leave-settings`, `leave-settings/assign` |
| `/api/holidays` CRUD, `GET /api/holidays/calendar?year=` | `holidays:*` | `hrm/holidays*`, `holidays-calendar` |
| `/api/events` CRUD | `events:*` | `hrm/events*` |
| `/api/announcements` CRUD | `announcements:*` | `hrm/announcements*` |
| `/api/asset-categories`, `/api/assets` CRUD, `POST /api/assets/:id/assign`, `/return`, `GET /:id/history` | `assets:*` | `hrm/asset-categories*`, `hrm/assets*` |
| Lookup `employees` (HR) | signed in | `hrm/support/employees` |

## Tests
- Unit: grant rule (start month, status eligibility, skip existing/manual), copied from Laravel; day counting for the three durations.
- E2e: running grant twice → granted once; overlapping request → 422; approval reduces the balance and notifies; asset assign → return → history.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] **New** Leave types: paid/unpaid, days, **carry forward**, **pro-rate** for people who join mid-year, enabled flag. Requests: single day, **half day**, several days, with an attachment and a reviewer comment. **Balances** per employee and type: accrued, used, available.
- [x] **New** `hrm/communications`: holidays can **repeat yearly** and target departments; events have a type, location, **capacity** and **RSVPs** by employees; announcements have **priority**, publish and **expiry** dates, **attachments**, and optional **acknowledgement** (who has confirmed reading). Statuses `Draft`, `Scheduled`, `Live`, `Archived`.
- [x] **New** `inventory/operations/assets`: asset categories with a code prefix, default lifespan and depreciation rate; assets with serial, purchase date and cost, **current depreciated value**, warranty expiry, location, status `Available`, `Assigned`, `Under Maintenance`, `Retired`, and an **asset ledger** (purchased, assigned, returned, repaired with cost, retired).

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (46)

- [x] `GET /api/admin/hrm/announcements` (AnnouncementController@index)
- [x] `POST /api/admin/hrm/announcements` (AnnouncementController@store)
- [x] `DELETE /api/admin/hrm/announcements/{announcement}` (AnnouncementController@destroy)
- [x] `GET /api/admin/hrm/announcements/{announcement}` (AnnouncementController@show)
- [x] `PUT|PATCH /api/admin/hrm/announcements/{announcement}` (AnnouncementController@update)
- [x] `GET /api/admin/hrm/asset-categories` (AssetCategoryController@index)
- [x] `POST /api/admin/hrm/asset-categories` (AssetCategoryController@store)
- [x] `DELETE /api/admin/hrm/asset-categories/{asset_category}` (AssetCategoryController@destroy)
- [x] `GET /api/admin/hrm/asset-categories/{asset_category}` (AssetCategoryController@show)
- [x] `PUT|PATCH /api/admin/hrm/asset-categories/{asset_category}` (AssetCategoryController@update)
- [x] `GET /api/admin/hrm/assets` (AssetController@index)
- [x] `POST /api/admin/hrm/assets` (AssetController@store)
- [x] `DELETE /api/admin/hrm/assets/{asset}` (AssetController@destroy)
- [x] `GET /api/admin/hrm/assets/{asset}` (AssetController@show)
- [x] `PUT|PATCH /api/admin/hrm/assets/{asset}` (AssetController@update)
- [x] `POST /api/admin/hrm/assets/{asset}/assign` (AssetController@assign)
- [x] `GET /api/admin/hrm/assets/{asset}/history` (AssetController@history)
- [x] `POST /api/admin/hrm/assets/{asset}/return` (AssetController@returnAsset)
- [x] `GET /api/admin/hrm/employees/{employee}/leave-allowances` (EmployeeDetailController@leaveAllowances)
- [x] `GET /api/admin/hrm/employees/{employee}/leave-summary` (EmployeeDetailController@leaveSummary)
- [x] `GET /api/admin/hrm/events` (EventController@index)
- [x] `POST /api/admin/hrm/events` (EventController@store)
- [x] `DELETE /api/admin/hrm/events/{event}` (EventController@destroy)
- [x] `GET /api/admin/hrm/events/{event}` (EventController@show)
- [x] `PUT|PATCH /api/admin/hrm/events/{event}` (EventController@update)
- [x] `GET /api/admin/hrm/holidays` (HolidayController@index)
- [x] `POST /api/admin/hrm/holidays` (HolidayController@store)
- [x] `GET /api/admin/hrm/holidays-calendar` (HolidayController@calendar)
- [x] `DELETE /api/admin/hrm/holidays/{holiday}` (HolidayController@destroy)
- [x] `GET /api/admin/hrm/holidays/{holiday}` (HolidayController@show)
- [x] `PUT|PATCH /api/admin/hrm/holidays/{holiday}` (HolidayController@update)
- [x] `GET /api/admin/hrm/leave-requests` (LeaveRequestController@index)
- [x] `POST /api/admin/hrm/leave-requests` (LeaveRequestController@store)
- [x] `DELETE /api/admin/hrm/leave-requests/{leave_request}` (LeaveRequestController@destroy)
- [x] `GET /api/admin/hrm/leave-requests/{leave_request}` (LeaveRequestController@show)
- [x] `PUT|PATCH /api/admin/hrm/leave-requests/{leave_request}` (LeaveRequestController@update)
- [x] `GET /api/admin/hrm/leave-types` (LeaveTypeController@index)
- [x] `POST /api/admin/hrm/leave-types` (LeaveTypeController@store)
- [x] `DELETE /api/admin/hrm/leave-types/{leave_type}` (LeaveTypeController@destroy)
- [x] `GET /api/admin/hrm/leave-types/{leave_type}` (LeaveTypeController@show)
- [x] `PUT|PATCH /api/admin/hrm/leave-types/{leave_type}` (LeaveTypeController@update)
- [x] `GET /api/admin/hrm/support/employees/{employee}/leave-allowances` (EmployeeDetailController@leaveAllowances)
- [x] `GET /api/admin/hrm/support/leave-types` (SupportController@leaveTypes)
- [x] `GET /api/admin/landlord/setting/leave-settings` (LeaveSettingController@index)
- [x] `POST /api/admin/landlord/setting/leave-settings` (LeaveSettingController@update)
- [x] `POST /api/admin/landlord/setting/leave-settings/assign` (LeaveSettingController@assign)

### Tables (12)

- [x] `announcement_department`
- [x] `announcements`: Hrm/Announcement
- [x] `asset_assignments`: Hrm/AssetAssignment
- [x] `asset_categories`: Hrm/AssetCategory
- [x] `assets`: Hrm/Asset
- [x] `employee_leaves`: Hrm/EmployeeLeave
- [x] `event_department`
- [x] `event_user`
- [x] `events`: Hrm/Event
- [x] `holidays`: Hrm/Holiday
- [x] `leave_requests`: Hrm/LeaveRequest
- [x] `leave_types`: Hrm/LeaveType

### Permissions (35)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `assign_assets` → `assets:assign`
- [x] `assign_leave_settings` → `leave:assign`
- [x] `create_announcements` → `announcements:write`
- [x] `create_asset_categories` → `assets:write`
- [x] `create_assets` → `assets:write`
- [x] `create_events` → `events:write`
- [x] `create_holidays` → `holidays:write`
- [x] `create_leave_requests` → `leave:write`
- [x] `create_leave_types` → `leave:write`
- [x] `delete_announcements` → `announcements:delete`
- [x] `delete_asset_categories` → `assets:delete`
- [x] `delete_assets` → `assets:delete`
- [x] `delete_events` → `events:delete`
- [x] `delete_holidays` → `holidays:delete`
- [x] `delete_leave_requests` → `leave:delete`
- [x] `delete_leave_types` → `leave:delete`
- [x] `history_assets` → `assets:read`
- [x] `leave_allowances_employees` → `leave:read`
- [x] `return_assets` → `assets:read`
- [x] `update_announcements` → `announcements:write`
- [x] `update_asset_categories` → `assets:write`
- [x] `update_assets` → `assets:write`
- [x] `update_events` → `events:write`
- [x] `update_holidays` → `holidays:write`
- [x] `update_leave_requests` → `leave:write`
- [x] `update_leave_settings` → `leave:write`
- [x] `update_leave_types` → `leave:write`
- [x] `view_announcements` → `announcements:read`
- [x] `view_asset_categories` → `assets:read`
- [x] `view_assets` → `assets:read`
- [x] `view_events` → `events:read`
- [x] `view_holidays` → `holidays:read`
- [x] `view_leave_requests` → `leave:read`
- [x] `view_leave_settings` → `leave:read`
- [x] `view_leave_types` → `leave:read`

</details>
