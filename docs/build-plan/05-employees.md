# Step 05: Employees and HR setup

**Status:** ✅ Done (gaps below) · **Depends on:** 04

## What exists
`/api/employees` (list, get, create, update with photo, invite, history, soft delete and restore, `me`, own photo); `/api/departments`, `/api/designations`, `/api/employee-statuses`, `/api/work-shifts`; salary behind `salaries:*`; code `EMP-0001`.

## Mapping
| Laravel | NestJS |
|---|---|
| `users.is_employee` + `employee_profiles` | every non-super-admin user has an `Employee` row |
| `employee_designations`, `employee_departments`, `employee_statuses` (`employee_status` table), `employee_salaries` (dated history tables) | single current value on `Employee` + salary history + audit log |
| `employees/{id}/toggle-status` | `PATCH /api/employees/:id` `{ isActive }` |
| `employees/{id}/resend-email` (`WelcomeEmployeeMail`) | `POST /api/employees/:id/invite` |
| `employees/{id}/avatar` | multipart `photo` on create/update |
| `employees/{id}/profile` GET/PATCH | `GET/PATCH /api/employees/:id` |
| `hrm/employees/{user}/make-employee` (turn a plain user into an employee) | not needed: every user is an employee (step 06 covers this) |

## Gaps vs Laravel
- [ ] **Work shift types:** Laravel `work_shifts.working_shift_type` is `regular` (one start/end) or `scheduled` (different times per weekday, table `work_shift_schedules` with `day_name, start_time, end_time`). Add `WorkShift.type` and `WorkShiftDay` (weekday, start, end, isOff). The attendance "early/regular/late" rule (step 22) reads the day's start time.
- [ ] **Shift assignment like Laravel:** Laravel assigns shifts to **departments** (`work_shift_department`) and directly to **users** (`work_shift_user`, many). Punch-in picks the user's direct shift first, then the department's shift if there is exactly one. NestJS has one optional `Employee.workShiftId`. Add `DepartmentWorkShift`, and allow several direct shifts (`EmployeeWorkShift`) or keep one. ⚠️ Owner decision; until then build the Laravel rule.
- [ ] **Break times on shifts:** `break_times` (name, duration) linked to shifts (`work_shift_break_time`). Belongs to step 22, but the shift DTO here gets `breakTimeIds`.
- [ ] Shift fields from Laravel: `shift_name`, description, and per-shift settings used by payroll (step 24).
- [ ] Status history: Laravel `employee_status` table kept dated status changes (used by leave rules in step 23: "statuses for paid/unpaid leave"). The audit log has the history; also store `Employee.statusSince` (date) for those rules.
- [ ] Laravel `summary`, `attendance-calendar`, `attendance-stats` (step 22) and `leave-summary`, `leave-allowances` (step 23).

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

- [ ] `departments`: Hrm/Department
- [ ] `designations`: Hrm/Designation
- [ ] `employee_departments`: Hrm/EmployeeDepartment
- [ ] `employee_designations`: Hrm/EmployeeDesignation
- [ ] `employee_profiles`: Hrm/EmployeeProfile
- [ ] `employee_salaries`: Hrm/EmployeeSalary
- [ ] `employee_status`: Hrm/EmployeeStatusHistory
- [ ] `employee_statuses`: Hrm/EmployeeStatus
- [ ] `work_shifts`: Hrm/WorkShift

### Permissions (19)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `create_departments` → `departments:write`
- [ ] `create_designations` → `designations:write`
- [ ] `create_employee_statuses` → `employee_statuses:write`
- [ ] `create_employees` → `employees:write`
- [ ] `delete_departments` → `departments:delete`
- [ ] `delete_designations` → `designations:delete`
- [ ] `delete_employee_statuses` → `employee_statuses:delete`
- [ ] `delete_employees` → `employees:delete`
- [ ] `profile_employees` → `employees:read`
- [ ] `resend_email_employees` → `employees:write`
- [ ] `update_departments` → `departments:write`
- [ ] `update_designations` → `designations:write`
- [ ] `update_employee_statuses` → `employee_statuses:write`
- [ ] `update_employees` → `employees:write`
- [ ] `update_profile_employees` → `employees:write`
- [ ] `view_departments` → `departments:read`
- [ ] `view_designations` → `designations:read`
- [ ] `view_employee_statuses` → `employee_statuses:read`
- [ ] `view_employees` → `employees:read`

</details>
