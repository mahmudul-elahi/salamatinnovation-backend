# Step 23: Leave, holidays, events, announcements, assets

**Status:** ⬜ · **Depends on:** 22, 10

## Goal
Leave types and monthly entitlements, leave requests (full day, several days, or hours) with approval, holidays and the holiday calendar, company events and announcements for chosen departments or people, and company assets assigned to staff.

## From step 22 (attendance)
- `monthDays` in `src/modules/attendance/attendance-month.ts` gives each day its code. Add `LV` and `H` there, and neither counts as absent; the calendar, stats, report and its file follow. Add leave hours to the stats.
- The frontend also lets managers override a day's code in the report.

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

- [ ] **New** Leave types: paid/unpaid, days, **carry forward**, **pro-rate** for people who join mid-year, enabled flag. Requests: single day, **half day**, several days, with an attachment and a reviewer comment. **Balances** per employee and type: accrued, used, available.
- [ ] **New** `hrm/communications`: holidays can **repeat yearly** and target departments; events have a type, location, **capacity** and **RSVPs** by employees; announcements have **priority**, publish and **expiry** dates, **attachments**, and optional **acknowledgement** (who has confirmed reading). Statuses `Draft`, `Scheduled`, `Live`, `Archived`.
- [ ] **New** `inventory/operations/assets`: asset categories with a code prefix, default lifespan and depreciation rate; assets with serial, purchase date and cost, **current depreciated value**, warranty expiry, location, status `Available`, `Assigned`, `Under Maintenance`, `Retired`, and an **asset ledger** (purchased, assigned, returned, repaired with cost, retired).

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (46)

- [ ] `GET /api/admin/hrm/announcements` (AnnouncementController@index)
- [ ] `POST /api/admin/hrm/announcements` (AnnouncementController@store)
- [ ] `DELETE /api/admin/hrm/announcements/{announcement}` (AnnouncementController@destroy)
- [ ] `GET /api/admin/hrm/announcements/{announcement}` (AnnouncementController@show)
- [ ] `PUT|PATCH /api/admin/hrm/announcements/{announcement}` (AnnouncementController@update)
- [ ] `GET /api/admin/hrm/asset-categories` (AssetCategoryController@index)
- [ ] `POST /api/admin/hrm/asset-categories` (AssetCategoryController@store)
- [ ] `DELETE /api/admin/hrm/asset-categories/{asset_category}` (AssetCategoryController@destroy)
- [ ] `GET /api/admin/hrm/asset-categories/{asset_category}` (AssetCategoryController@show)
- [ ] `PUT|PATCH /api/admin/hrm/asset-categories/{asset_category}` (AssetCategoryController@update)
- [ ] `GET /api/admin/hrm/assets` (AssetController@index)
- [ ] `POST /api/admin/hrm/assets` (AssetController@store)
- [ ] `DELETE /api/admin/hrm/assets/{asset}` (AssetController@destroy)
- [ ] `GET /api/admin/hrm/assets/{asset}` (AssetController@show)
- [ ] `PUT|PATCH /api/admin/hrm/assets/{asset}` (AssetController@update)
- [ ] `POST /api/admin/hrm/assets/{asset}/assign` (AssetController@assign)
- [ ] `GET /api/admin/hrm/assets/{asset}/history` (AssetController@history)
- [ ] `POST /api/admin/hrm/assets/{asset}/return` (AssetController@returnAsset)
- [ ] `GET /api/admin/hrm/employees/{employee}/leave-allowances` (EmployeeDetailController@leaveAllowances)
- [ ] `GET /api/admin/hrm/employees/{employee}/leave-summary` (EmployeeDetailController@leaveSummary)
- [ ] `GET /api/admin/hrm/events` (EventController@index)
- [ ] `POST /api/admin/hrm/events` (EventController@store)
- [ ] `DELETE /api/admin/hrm/events/{event}` (EventController@destroy)
- [ ] `GET /api/admin/hrm/events/{event}` (EventController@show)
- [ ] `PUT|PATCH /api/admin/hrm/events/{event}` (EventController@update)
- [ ] `GET /api/admin/hrm/holidays` (HolidayController@index)
- [ ] `POST /api/admin/hrm/holidays` (HolidayController@store)
- [ ] `GET /api/admin/hrm/holidays-calendar` (HolidayController@calendar)
- [ ] `DELETE /api/admin/hrm/holidays/{holiday}` (HolidayController@destroy)
- [ ] `GET /api/admin/hrm/holidays/{holiday}` (HolidayController@show)
- [ ] `PUT|PATCH /api/admin/hrm/holidays/{holiday}` (HolidayController@update)
- [ ] `GET /api/admin/hrm/leave-requests` (LeaveRequestController@index)
- [ ] `POST /api/admin/hrm/leave-requests` (LeaveRequestController@store)
- [ ] `DELETE /api/admin/hrm/leave-requests/{leave_request}` (LeaveRequestController@destroy)
- [ ] `GET /api/admin/hrm/leave-requests/{leave_request}` (LeaveRequestController@show)
- [ ] `PUT|PATCH /api/admin/hrm/leave-requests/{leave_request}` (LeaveRequestController@update)
- [ ] `GET /api/admin/hrm/leave-types` (LeaveTypeController@index)
- [ ] `POST /api/admin/hrm/leave-types` (LeaveTypeController@store)
- [ ] `DELETE /api/admin/hrm/leave-types/{leave_type}` (LeaveTypeController@destroy)
- [ ] `GET /api/admin/hrm/leave-types/{leave_type}` (LeaveTypeController@show)
- [ ] `PUT|PATCH /api/admin/hrm/leave-types/{leave_type}` (LeaveTypeController@update)
- [ ] `GET /api/admin/hrm/support/employees/{employee}/leave-allowances` (EmployeeDetailController@leaveAllowances)
- [ ] `GET /api/admin/hrm/support/leave-types` (SupportController@leaveTypes)
- [ ] `GET /api/admin/landlord/setting/leave-settings` (LeaveSettingController@index)
- [ ] `POST /api/admin/landlord/setting/leave-settings` (LeaveSettingController@update)
- [ ] `POST /api/admin/landlord/setting/leave-settings/assign` (LeaveSettingController@assign)

### Tables (12)

- [ ] `announcement_department`
- [ ] `announcements`: Hrm/Announcement
- [ ] `asset_assignments`: Hrm/AssetAssignment
- [ ] `asset_categories`: Hrm/AssetCategory
- [ ] `assets`: Hrm/Asset
- [ ] `employee_leaves`: Hrm/EmployeeLeave
- [ ] `event_department`
- [ ] `event_user`
- [ ] `events`: Hrm/Event
- [ ] `holidays`: Hrm/Holiday
- [ ] `leave_requests`: Hrm/LeaveRequest
- [ ] `leave_types`: Hrm/LeaveType

### Permissions (35)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `assign_assets` → `assets:assign`
- [ ] `assign_leave_settings` → `leave:assign`
- [ ] `create_announcements` → `announcements:write`
- [ ] `create_asset_categories` → `assets:write`
- [ ] `create_assets` → `assets:write`
- [ ] `create_events` → `events:write`
- [ ] `create_holidays` → `holidays:write`
- [ ] `create_leave_requests` → `leave:write`
- [ ] `create_leave_types` → `leave:write`
- [ ] `delete_announcements` → `announcements:delete`
- [ ] `delete_asset_categories` → `assets:delete`
- [ ] `delete_assets` → `assets:delete`
- [ ] `delete_events` → `events:delete`
- [ ] `delete_holidays` → `holidays:delete`
- [ ] `delete_leave_requests` → `leave:delete`
- [ ] `delete_leave_types` → `leave:delete`
- [ ] `history_assets` → `assets:read`
- [ ] `leave_allowances_employees` → `leave:read`
- [ ] `return_assets` → `assets:read`
- [ ] `update_announcements` → `announcements:write`
- [ ] `update_asset_categories` → `assets:write`
- [ ] `update_assets` → `assets:write`
- [ ] `update_events` → `events:write`
- [ ] `update_holidays` → `holidays:write`
- [ ] `update_leave_requests` → `leave:write`
- [ ] `update_leave_settings` → `leave:write`
- [ ] `update_leave_types` → `leave:write`
- [ ] `view_announcements` → `announcements:read`
- [ ] `view_asset_categories` → `assets:read`
- [ ] `view_assets` → `assets:read`
- [ ] `view_events` → `events:read`
- [ ] `view_holidays` → `holidays:read`
- [ ] `view_leave_requests` → `leave:read`
- [ ] `view_leave_settings` → `leave:read`
- [ ] `view_leave_types` → `leave:read`

</details>
