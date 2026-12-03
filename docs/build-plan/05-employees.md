# Step 05: Employees and HR setup

**Status:** ✅ Done (completed 2026-12-03) · **Depends on:** 04

## What exists
`/api/employees` (list, get, create, update with photo, invite, history, soft delete and restore, `me`, own photo); `/api/departments`, `/api/designations`, `/api/employee-statuses`, `/api/work-shifts` (REGULAR or SCHEDULED per weekday, weekend days, breaks, departments), `/api/break-times`; salary behind `salaries:*`; code `EMP-0001`; `statusSince` from the job history.

## Mapping
| Laravel | NestJS |
|---|---|
| `users.is_employee` + `employee_profiles` | an account with an `Employee` row (staff usually; directors and invited accounts may have none) + `employee_personal` (step 06) |
| `employee_designations`, `employee_departments`, `employee_statuses` (`employee_status` table), `employee_salaries` (dated history tables) | current value on `Employee` + dated `employee_job_history` (step 06) + audit log |
| `employees/{id}/toggle-status` | `PATCH /api/employees/:id` `{ isActive }` |
| `employees/{id}/resend-email` (`WelcomeEmployeeMail`) | `POST /api/employees/:id/invite` |
| `employees/{id}/avatar` | multipart `photo` on create/update |
| `employees/{id}/profile` GET/PATCH | `GET/PATCH /api/employees/:id` |
| `hrm/employees/{user}/make-employee` (turn a plain user into an employee) | `POST /api/users/:id/employee` (step 06) |
| `work_shifts` (`shift_name, working_shift_type, start_time, end_time, weekend_days`) + `work_shift_schedules` | `work_shifts` (`name, type, startTime, endTime, weekendDays`) + `work_shift_days` |
| `break_times` (`name, duration` as text) + `work_shift_break_time` | `break_times` (`name, durationMinutes`) + `work_shift_breaks` |
| `work_shift_department` | `department_work_shifts` |
| `work_shift_user` (several per user; only the first was ever used) | `Employee.workShiftId` (one own shift) |

## Gaps vs Laravel
- [x] **Work shift types:** `WorkShift.type` is `REGULAR` (one `startTime`/`endTime`) or `SCHEDULED` (`work_shift_days`: hours per weekday; a weekday without a row has none), plus `weekendDays`. A database check keeps the hours on the right side of the type. `hoursOn(shift, weekday)` gives a day's hours (null on a day off) for the attendance "early/regular/late" rule (step 22), `weekdayIn(timeZone)` the branch's weekday, and `weeklyMinutes` the scheduled week. Overnight hours count correctly (Laravel's length calculation got 22:00-06:00 wrong).
- [x] **Shift assignment:** decided (2026-12-03) **one own shift per employee** (`Employee.workShiftId`, set on the employee form) plus **shifts per department** (`departmentIds` on the shift). Laravel allowed several direct shifts but every rule read only the first. `resolveWorkShift(own, departmentShifts)`: their own shift, else the department's only shift, else a choice between the department's shifts (punch-in asks, step 22), else none. Step 30 keeps the first of several Laravel direct shifts.
- [x] **Break times on shifts:** `/api/break-times` CRUD (`work_shifts:read` / `work_shifts:write`) and `breakTimeIds` on the shift. Deleting a break takes it off its shifts, as in Laravel. Laravel stored the duration as text; step 30 converts it to minutes.
- [x] Shift fields: `shift_name` → `name`, description, weekend days. Laravel had no payroll settings on shifts: payroll (step 24) reads the scheduled hours through `hoursOn` / `weeklyMinutes`.
- [x] Status history: the dated STATUS rows of `employee_job_history` (step 06) are the history, and `statusSince` on the employee is the day the current status started, for the leave rules (step 23).
- [x] Laravel `summary`, `attendance-calendar`, `attendance-stats` belong to step 22, `leave-summary`, `leave-allowances` to step 23; they are in those steps' checklists.

## Frontend screens (checked 2026-12-03)
- [ ] `hrm/attendance/work-shift` edits REGULAR shifts only (name, start, end, description), which keep the same response as before. To manage SCHEDULED shifts, weekend days, break times and departments, the page needs those fields; a SCHEDULED shift has `startTime: null` (show `days` instead). The break-time page (`hrm/attendance/break-time`) can use `/api/break-times`.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (30)

- [x] `GET /api/admin/hrm/departments` (DepartmentController@index) → /api/departments
- [x] `POST /api/admin/hrm/departments` (DepartmentController@store) → /api/departments
- [x] `DELETE /api/admin/hrm/departments/{department}` (DepartmentController@destroy) → /api/departments
- [x] `GET /api/admin/hrm/departments/{department}` (DepartmentController@show) → /api/departments
- [x] `PUT|PATCH /api/admin/hrm/departments/{department}` (DepartmentController@update) → /api/departments
- [x] `GET /api/admin/hrm/designations` (DesignationController@index) → /api/designations
- [x] `POST /api/admin/hrm/designations` (DesignationController@store) → /api/designations
- [x] `DELETE /api/admin/hrm/designations/{designation}` (DesignationController@destroy) → /api/designations
- [x] `GET /api/admin/hrm/designations/{designation}` (DesignationController@show) → /api/designations
- [x] `PUT|PATCH /api/admin/hrm/designations/{designation}` (DesignationController@update) → /api/designations
- [x] `GET /api/admin/hrm/employee-statuses` (EmployeeStatusController@index) → /api/employee-statuses
- [x] `POST /api/admin/hrm/employee-statuses` (EmployeeStatusController@store) → /api/employee-statuses
- [x] `DELETE /api/admin/hrm/employee-statuses/{employee_status}` (EmployeeStatusController@destroy) → /api/employee-statuses
- [x] `GET /api/admin/hrm/employee-statuses/{employee_status}` (EmployeeStatusController@show) → /api/employee-statuses
- [x] `PUT|PATCH /api/admin/hrm/employee-statuses/{employee_status}` (EmployeeStatusController@update) → /api/employee-statuses
- [x] `GET /api/admin/hrm/employees` (EmployeeController@index) → /api/employees
- [x] `POST /api/admin/hrm/employees` (EmployeeController@store) → /api/employees
- [x] `DELETE /api/admin/hrm/employees/{employee}` (EmployeeController@destroy) → /api/employees
- [x] `GET /api/admin/hrm/employees/{employee}` (EmployeeController@show) → /api/employees
- [x] `PUT|PATCH /api/admin/hrm/employees/{employee}` (EmployeeController@update) → /api/employees
- [x] `POST /api/admin/hrm/employees/{employee}/avatar` (EmployeeDetailController@uploadAvatar) → /api/employees/:id (photo, invite, isActive)
- [x] `GET /api/admin/hrm/employees/{employee}/profile` (EmployeeDetailController@profile) → /api/employees/:id (photo, invite, isActive)
- [x] `PATCH /api/admin/hrm/employees/{employee}/profile` (EmployeeDetailController@updateProfile) → /api/employees/:id (photo, invite, isActive)
- [x] `POST /api/admin/hrm/employees/{employee}/resend-email` (EmployeeController@resendEmail) → /api/employees/:id (photo, invite, isActive)
- [x] `PATCH /api/admin/hrm/employees/{employee}/toggle-status` (EmployeeController@toggleStatus) → /api/employees/:id (photo, invite, isActive)
- [x] `GET /api/admin/hrm/work-shifts` (WorkShiftController@index) → /api/work-shifts (regular shifts only; see step 05 gaps)
- [x] `POST /api/admin/hrm/work-shifts` (WorkShiftController@store) → /api/work-shifts (regular shifts only; see step 05 gaps)
- [x] `DELETE /api/admin/hrm/work-shifts/{work_shift}` (WorkShiftController@destroy) → /api/work-shifts (regular shifts only; see step 05 gaps)
- [x] `GET /api/admin/hrm/work-shifts/{work_shift}` (WorkShiftController@show) → /api/work-shifts (regular shifts only; see step 05 gaps)
- [x] `PUT|PATCH /api/admin/hrm/work-shifts/{work_shift}` (WorkShiftController@update) → /api/work-shifts (regular shifts only; see step 05 gaps)

### Tables (9)

- [x] `departments`: Hrm/Department → `departments`
- [x] `designations`: Hrm/Designation → `designations`
- [x] `employee_departments`: Hrm/EmployeeDepartment → `employee_job_history` (type DEPARTMENT)
- [x] `employee_designations`: Hrm/EmployeeDesignation → `employee_job_history` (type DESIGNATION)
- [x] `employee_profiles`: Hrm/EmployeeProfile → `employees` + `employee_personal`
- [x] `employee_salaries`: Hrm/EmployeeSalary → `employees.salary` + `employee_job_history` (type SALARY)
- [x] `employee_status`: Hrm/EmployeeStatusHistory → `employee_job_history` (type STATUS)
- [x] `employee_statuses`: Hrm/EmployeeStatus → `employee_statuses`
- [x] `work_shifts`: Hrm/WorkShift → `work_shifts` (+ `work_shift_days`)

### Permissions (19)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_departments` → `departments:write`
- [x] `create_designations` → `designations:write`
- [x] `create_employee_statuses` → `employee_statuses:write`
- [x] `create_employees` → `employees:write`
- [x] `delete_departments` → `departments:write` (deleting is part of managing them)
- [x] `delete_designations` → `designations:write` (deleting is part of managing them)
- [x] `delete_employee_statuses` → `employee_statuses:write` (deleting is part of managing them)
- [x] `delete_employees` → `employees:delete`
- [x] `profile_employees` → `employees:read`
- [x] `resend_email_employees` → `employees:write`
- [x] `update_departments` → `departments:write`
- [x] `update_designations` → `designations:write`
- [x] `update_employee_statuses` → `employee_statuses:write`
- [x] `update_employees` → `employees:write`
- [x] `update_profile_employees` → `employees:write`
- [x] `view_departments` → `departments:read`
- [x] `view_designations` → `designations:read`
- [x] `view_employee_statuses` → `employee_statuses:read`
- [x] `view_employees` → `employees:read`

</details>
