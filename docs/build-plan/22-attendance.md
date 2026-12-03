# Step 22: Attendance

**Status:** ⬜ · **Depends on:** 05 (work shift gaps), 08

## Goal
Staff punch in and out (possibly several times a day), take named breaks, work from home, attach a selfie and location, and ask for corrections. Managers see, edit and report on attendance. Each employee page shows a calendar, stats and availability %.

## Laravel code to read
- `Hrm/AttendanceController.php`: `today`, `geoSettings`, `punchIn`, `punchOut`, `startBreak`, `endBreak`, `index`, `store`, `show`, `update`, `destroy`, `punchDetails`, `report`, private `calculateBehavior`, `buildIpData`; routes in `routes/common/attendance.php` (**self-service for any signed-in user, no permission**) and `routes/hrm/*`
- `Hrm/AttendanceRequestController.php` (corrections + `PATCH {id}/status`) + `Notifications/Hrm/AttendanceRequestStatusNotification.php`
- `Hrm/BreakTimeController.php`, `Hrm/EmployeeDetailController.php` (`summary`, `attendanceCalendar`, `attendanceStats`), `Landlord/Setting/Attendance/AttendanceSettingController.php`, `Filters/Hrm/AttendanceFilter.php`, `Services/Hrm/WorkShiftScheduleService.php`
- Fields:
  - `attendances` (`in_date, user_id, status, work_shift_id, behavior`)
  - `attendance_details` = punch sessions (`in_time, out_time, in_ip_data, out_ip_data, in_note, out_note, in_selfie, out_selfie, work_from_home, added_by, review_by`)
  - `attendance_breaks` (`break_time_id, started_at, ended_at`)
  - `attendance_requests` (`user_id, date, in_time, out_time, note, status, reviewed_by, attendance_detail_id`)
  - `break_times` (`name, duration`)
  - `work_shifts` (`shift_name, working_shift_type regular|scheduled, start_time, end_time, weekend_days`) + `work_shift_schedules` (`day_name, start_time, end_time`), `work_shift_department`, `work_shift_user`, `work_shift_break_time`
- Settings (`customizations`, type `attendance`): `punch_in_tolerance` (minutes), `work_availability_percentage` (threshold), `geo_provider` (`none`, `mapbox`, `google_map`, `ip_geolocation`) + one API key per provider, `ip_validation`, `allowed_ips`, `restricted_ips`

## Laravel behaviour to match
1. **Today** (`attendances/today`): punched in?, in time, work-from-home, status, behavior, on break?, break name and start, total break time, available break types (from the shift), today's breaks, geo provider + API key (the client uses it to turn coordinates into an address), and the shifts to choose from.
2. **Punch in:** optional shift id, work-from-home, note, ip, latitude/longitude/address/location error, selfie (image ≤ 5 MB).
   - The first punch of the day creates the attendance day. Its shift is the chosen shift, else the user's direct shift, else the department's shift when there is exactly one; otherwise an error asks the user to pick.
   - Status is `approved`.
   - Behavior: **early** if before the shift start (that weekday's start for `scheduled` shifts), **regular** within `punch_in_tolerance` minutes, **late** after that (in the user's time zone).
   - A second punch-in while a session is open → error "Already punched in". Several in/out sessions per day are allowed.
3. **Punch out:** closes the open session with the same location, note and selfie data.
4. **Breaks:** start a named break (from the shift's break types); end it; durations are summed.
5. **Admin:** list with filters, create/edit/delete attendance, punch details per day (sessions, IP/location data, selfies), report.
6. **Corrections** (`attendance-requests`): an employee asks for in/out times for a date or a session; a manager approves or rejects (`status`); the employee is notified.
7. **Employee page:** calendar (per day: behavior, hours, leave, holiday), stats (counts and % of early/regular/late/absent; scheduled, attended, leave and balance hours; availability % against the threshold → `good`/`bad`), summary.
8. **IP rules** (`ip_validation`, `allowed_ips`, `restricted_ips`) are **saved but not enforced** in Laravel.

## NestJS design
```prisma
model AttendanceDay { id String @id @default(uuid())  employeeId String  branchId String?  day DateTime @db.Date /// ⭐ local date in the shift's time zone (Laravel used the UTC date)
  workShiftId String?  status AttendanceStatus /// APPROVED, PENDING, REJECTED
  behavior PunchBehavior? /// EARLY, REGULAR, LATE (ABSENT is worked out for reports)
  workedSeconds Int @default(0)  breakSeconds Int @default(0)  sessions AttendanceSession[]  breaks AttendanceBreak[]  @@unique([employeeId, day])  @@map("attendance_days") }
model AttendanceSession { id String @id @default(uuid())  dayId String  inAt DateTime  outAt DateTime?  workFromHome Boolean @default(false)  inMeta Json? /// ip, lat, lng, address, locationError, userAgent
  outMeta Json?  inNote String?  outNote String?  inSelfieFileId String?  outSelfieFileId String?  addedBy String  reviewedBy String?  @@map("attendance_sessions") }
model BreakType { id String @id @default(uuid())  name String  durationMinutes Int  @@map("break_types") }
model WorkShiftBreakType { workShiftId String  breakTypeId String  @@id([workShiftId, breakTypeId])  @@map("work_shift_break_types") }
model AttendanceBreak { id String @id @default(uuid())  dayId String  breakTypeId String?  startedAt DateTime  endedAt DateTime?  @@map("attendance_breaks") }
model AttendanceCorrection { id String @id @default(uuid())  employeeId String  day DateTime @db.Date  sessionId String?  inAt DateTime?  outAt DateTime?  note String?  status ReviewStatus  reviewedBy String?  reviewedAt DateTime?  createdAt DateTime @default(now())  @@map("attendance_corrections") }
```
- Shift rules are built in step 05: `hoursOn`, `weekdayIn`, `weeklyMinutes` and `resolveWorkShift` in `src/modules/employees/work-shift-time.ts` (own shift, else the department's only shift, else ask at punch-in).
- ⭐ **IP rules enforced** when `ipValidation` is on (allow-list / deny-list checked against the request IP with `TRUST_PROXY`). ⚠️ Owner decision, because Laravel never enforced them; default off.
- ⭐ Optional geofence (branch latitude/longitude + radius) in the same settings group.
- ⭐ Selfies stored privately (step 08), with signed links shown only to managers.
- Settings group `attendance` (step 07): `punchInToleranceMinutes`, `availabilityThresholdPercent`, `geoProvider`, provider keys (secret), `ipValidation`, `allowedIps`, `restrictedIps`.
- Notification on correction decided (step 10).

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET /api/attendance/me/today`, `GET /api/attendance/geo-settings` | signed in | `attendances/today`, `attendances/geo-settings` |
| `POST /api/attendance/me/punch-in`, `/punch-out`, `/break-start`, `/break-end` (multipart for selfie) | signed in | `punch-in`, `punch-out`, `start-break`, `end-break` |
| `GET /api/attendance`, `POST`, `GET /:id`, `PATCH /:id`, `DELETE /:id`, `GET /:id/sessions` | `attendance:read`, `attendance:write`, `attendance:delete` | `hrm/attendances*`, `punch-details` |
| `GET /api/attendance/report?from=&to=&departmentId=` (+ export) | `attendance:read` | `attendances/report` |
| `/api/attendance-corrections` CRUD, `PATCH /:id/status` | `attendance_corrections:*` (own requests: signed in) | `hrm/attendance-requests*` |
| `/api/break-types` CRUD | `work_shifts:write` | `hrm/break-times*` |
| `GET /api/employees/:id/attendance-calendar?month=`, `/attendance-stats?from=&to=`, `/summary` | `attendance:read` (own: signed in) | `employees/{id}/attendance-calendar`, `attendance-stats`, `summary` |
| `GET/PATCH /api/settings/attendance` | `settings:write` | `landlord/setting/attendance-settings` |

## Tests
- Unit: behavior (early/regular/late) for regular and scheduled shifts across time zones and midnight; shift selection rules; availability %.
- E2e: punch in → second punch in → 409; two sessions in one day add up; break with a type; correction approved updates the day and notifies the employee; selfie only visible to managers.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] Punches carry IP, coordinates, address, selfie and device, in and out, per segment; **New** a geofence-verified flag per punch.
- [ ] **New** Overtime hours per day (worked time beyond the shift), shown in the log and used by payroll when overtime is on (step 07 HR settings).
- [ ] **New** `attendance-report`: a monthly matrix per employee with codes `P` (present), `L` (late), `A` (absent), `LV` (leave), `H` (holiday).
- [ ] The frontend dropped rosters and shift swaps; do not build them.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (29)

- [ ] `GET /api/admin/hrm/attendance-requests` (AttendanceRequestController@index)
- [ ] `POST /api/admin/hrm/attendance-requests` (AttendanceRequestController@store)
- [ ] `DELETE /api/admin/hrm/attendance-requests/{attendance_request}` (AttendanceRequestController@destroy)
- [ ] `GET /api/admin/hrm/attendance-requests/{attendance_request}` (AttendanceRequestController@show)
- [ ] `PUT|PATCH /api/admin/hrm/attendance-requests/{attendance_request}` (AttendanceRequestController@update)
- [ ] `PATCH /api/admin/hrm/attendance-requests/{attendance_request}/status` (AttendanceRequestController@updateStatus)
- [ ] `GET /api/admin/hrm/attendances` (AttendanceController@index)
- [ ] `POST /api/admin/hrm/attendances` (AttendanceController@store)
- [ ] `POST /api/admin/hrm/attendances/end-break` (AttendanceController@endBreak)
- [ ] `GET /api/admin/hrm/attendances/geo-settings` (AttendanceController@geoSettings)
- [ ] `POST /api/admin/hrm/attendances/punch-in` (AttendanceController@punchIn)
- [ ] `POST /api/admin/hrm/attendances/punch-out` (AttendanceController@punchOut)
- [ ] `GET /api/admin/hrm/attendances/report` (AttendanceController@report)
- [ ] `POST /api/admin/hrm/attendances/start-break` (AttendanceController@startBreak)
- [ ] `GET /api/admin/hrm/attendances/today` (AttendanceController@today)
- [ ] `DELETE /api/admin/hrm/attendances/{attendance}` (AttendanceController@destroy)
- [ ] `GET /api/admin/hrm/attendances/{attendance}` (AttendanceController@show)
- [ ] `PUT|PATCH /api/admin/hrm/attendances/{attendance}` (AttendanceController@update)
- [ ] `GET /api/admin/hrm/attendances/{attendance}/punch-details` (AttendanceController@punchDetails)
- [x] `GET /api/admin/hrm/break-times` (BreakTimeController@index) → GET /api/break-times (built in step 05)
- [x] `POST /api/admin/hrm/break-times` (BreakTimeController@store) → POST /api/break-times (step 05)
- [x] `DELETE /api/admin/hrm/break-times/{break_time}` (BreakTimeController@destroy) → DELETE /api/break-times/:id (step 05)
- [x] `GET /api/admin/hrm/break-times/{break_time}` (BreakTimeController@show) → GET /api/break-times/:id (step 05)
- [x] `PUT|PATCH /api/admin/hrm/break-times/{break_time}` (BreakTimeController@update) → PATCH /api/break-times/:id (step 05)
- [ ] `GET /api/admin/hrm/employees/{employee}/attendance-calendar` (EmployeeDetailController@attendanceCalendar)
- [ ] `GET /api/admin/hrm/employees/{employee}/attendance-stats` (EmployeeDetailController@attendanceStats)
- [ ] `GET /api/admin/hrm/employees/{employee}/summary` (EmployeeDetailController@summary)
- [ ] `GET /api/admin/landlord/setting/attendance-settings` (AttendanceSettingController@index)
- [ ] `POST /api/admin/landlord/setting/attendance-settings` (AttendanceSettingController@update)

### Tables (9)

- [ ] `attendance_breaks`: Hrm/AttendanceBreak
- [ ] `attendance_details`: Hrm/AttendanceDetail
- [ ] `attendance_requests`: Hrm/AttendanceRequest
- [ ] `attendances`: Hrm/Attendance
- [x] `break_times`: Hrm/BreakTime → `break_times` (step 05)
- [x] `work_shift_break_time` → `work_shift_breaks` (step 05)
- [x] `work_shift_department` → `department_work_shifts` (step 05)
- [x] `work_shift_schedules`: Hrm/WorkShiftSchedule → `work_shift_days` (step 05)
- [x] `work_shift_user` → `employees.workShiftId` (one own shift; step 05)

### Permissions (24)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `attendance_stats_employees` → `attendance:read`
- [ ] `create_attendance_requests` → `attendance:write`
- [ ] `create_attendances` → `attendance:write`
- [x] `create_break_times` → `work_shifts:write` (step 05)
- [x] `create_work_shifts` → `work_shifts:write` (step 05)
- [ ] `delete_attendance_requests` → `attendance:delete`
- [ ] `delete_attendances` → `attendance:delete`
- [x] `delete_break_times` → `work_shifts:write` (step 05)
- [x] `delete_work_shifts` → `work_shifts:write` (step 05)
- [ ] `leave_summary_employees` → `attendance:read`
- [ ] `punch_details_attendances` → `attendance:read`
- [ ] `report_attendances` → `attendance:read`
- [ ] `summary_employees` → `attendance:read`
- [ ] `update_attendance_requests` → `attendance:write`
- [ ] `update_attendance_requests_status` → `attendance:write`
- [ ] `update_attendance_settings` → `attendance:write`
- [ ] `update_attendances` → `attendance:write`
- [x] `update_break_times` → `work_shifts:write` (step 05)
- [x] `update_work_shifts` → `work_shifts:write` (step 05)
- [ ] `view_attendance_requests` → `attendance:read`
- [ ] `view_attendance_settings` → `attendance:read`
- [ ] `view_attendances` → `attendance:read`
- [x] `view_break_times` → `work_shifts:read` (step 05)
- [x] `view_work_shifts` → `work_shifts:read` (step 05)

</details>
