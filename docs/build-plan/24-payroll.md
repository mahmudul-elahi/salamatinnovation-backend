# Step 24: Payroll and payslips

**Status:** ⬜ · **Depends on:** 23, 16

## Goal
Run payroll for a period from salary, attendance, leave, holidays, allowances and deductions; review it; send PDF payslips by email; ⭐ post salary cost to accounting.

## From step 22 (attendance)
- Use `COUNTED` days (not rejected or cancelled), each day's `scheduledMinutes` and its finished sessions; a session never punched out counts as 0. Breaks are inside worked time. Days can be changed later, so a payrun must keep its own numbers.

## From step 23 (leave)
- `loadAwayDays` (`src/modules/attendance/away-days.ts`) gives each employee's holidays, approved leave (`isPaid`, whole day, half day or seconds) and managers' marks per day. A mark outranks a holiday and leave; attendance outranks all.
- Laravel pays a whole day for paid leave by the hour. Decide whether half days and hours pay only their part.

## Laravel code to read
- `Services/Hrm/Payrun/PayrunCalculationService.php` (all of it): `defaultPayrunType`, `lastPeriodFor`, `eligibleEmployees`, `eligibleEmployeesForManual(departmentIds, employeeIds)`, `defaultBeneficiaryValues`, `calculateForEmployee`, `calculateAttendanceBasedEarning`, `calculateHourMode`, `workedMinutesFor`, `scheduledMinutesFor`, `holidayDates`, `paidLeaveDates`, `audienceRestrictions`
- `Hrm/{PayrunController, PayslipController, PayrunTypeController, BeneficiaryController, BeneficiaryValueController}.php`, `Landlord/Setting/Payrun/PayrunSettingController.php`, `Jobs/Hrm/Payrun/GeneratePayslipJob.php` (job batches → `payruns.batch_id`), `Mail/Hrm/Payrun/PayslipMail.php`, views `pdf/payslip`, `mail/hrm/payslip`
- Fields:
  - `payruns` (`name, batch_id, uuid, start_date, end_date, total_employees, data, status, type`)
  - `payrun_types` (`name, payrun_period, consider_type none|hour|daily_log, consider_overtime, is_default`)
  - `payslips` (`employee_id, department_id, payrun_id, start_date, end_date, basic_salary, net_salary, period, consider_overtime, consider_type, status, sent_at`)
  - `payslip_items` (`payslip_id, beneficiary_id, type basic|earning|deduction, label, amount`)
  - `beneficiaries` (`name, type allowance|deduction, is_active, description`)
  - `beneficiary_values` (`model_name, model_id, beneficiary_id, amount, is_percentage`)

## Laravel behaviour to match (copy exactly)
- `consider_type = none` → net = basic salary.
- `hour` / `daily_log` → **no payslip** if the employee has no attendance (except rejected/cancelled) in the period.
- Day by day: holidays, weekend days and approved **paid** leave are paid in full. On working days: `daily_log` pays the full day rate if there was any attendance, otherwise 0. `hour` pays day rate × worked hours / scheduled shift hours, plus overtime when `consider_overtime`.
- Beneficiaries: percentage values are % of **earned** basic; allowances add, deductions subtract; amounts rounded to 2 places; net never below 0.
- **Default run** (`run-default`) for all eligible employees with the default payrun type and the next period after the last run; **manual run** (`run-manual`) for chosen departments/employees and period; **preview** before running (`default-preview`); **progress** while the batch runs; delete a run.
- Payslips: list, view, PDF download, **send** one or **send all** by email (`sent_at` recorded).
- Default beneficiary values for everyone (`beneficiary-values/default`), default payrun type (`payrun-types/default`), payrun settings.

## NestJS design
```prisma
model PayComponent { id String @id @default(uuid())  name String @unique  kind PayComponentKind /// ALLOWANCE, DEDUCTION
  isActive Boolean @default(true)  description String?  @@map("pay_components") }   /// Laravel beneficiaries
model PayComponentValue { id String @id @default(uuid())  componentId String  scope PayComponentScope /// DEFAULT, DEPARTMENT, EMPLOYEE (Laravel model_name/model_id)
  scopeId String?  amount Decimal @db.Decimal(15, 4)  isPercentage Boolean  @@unique([componentId, scope, scopeId])  @@map("pay_component_values") }
model PayrunType { id String @id @default(uuid())  name String  period PayPeriod /// MONTHLY, WEEKLY, ...
  mode PayMode /// NONE, HOUR, DAILY_LOG
  considerOvertime Boolean @default(false)  isDefault Boolean @default(false)  @@map("payrun_types") }
model Payrun { id String @id @default(uuid())  name String  payrunTypeId String  periodStart DateTime @db.Date  periodEnd DateTime @db.Date  scope Json  status PayrunStatus /// QUEUED, RUNNING, DONE, FAILED, ⭐ APPROVED, PAID
  totalEmployees Int @default(0)  processed Int @default(0)  totalNet Decimal @db.Decimal(15, 4) @default(0)  journalEntryId String?  createdBy String  createdAt DateTime @default(now())  @@map("payruns") }
model Payslip { id String @id @default(uuid())  payrunId String  employeeId String  departmentId String?  periodStart DateTime @db.Date  periodEnd DateTime @db.Date  basicSalary Decimal @db.Decimal(15, 4)  netSalary Decimal @db.Decimal(15, 4)  mode PayMode  considerOvertime Boolean  inputs Json /// ⭐ days worked, paid leave days, holidays, minutes, day rate: explains the figure
  status String  sentAt DateTime?  items PayslipItem[]  @@unique([payrunId, employeeId])  @@map("payslips") }
model PayslipItem { id String @id @default(uuid())  payslipId String  componentId String?  type PayslipItemType /// BASIC, EARNING, DEDUCTION
  label String  amount Decimal @db.Decimal(15, 4)  isManual Boolean @default(false)  @@map("payslip_items") }
```
- `PayrollCalculator` is a pure function ported line by line from `PayrunCalculationService`, with Laravel fixtures as tests.
- Runs go through a BullMQ `payroll` queue (batched by employee). Progress is sent over WebSocket and through `GET /api/payruns/:id`.
- Payslip PDF and bulk send are `DocumentJob`s + `MailService` with the `payroll.payslip` email template (step 10).
- ⭐ Approve → Dr Salary expense / Cr Salaries payable; pay → Dr Salaries payable / Cr payment method (step 15). Salary then shows in the income statement.
- ⭐ Manual lines on a draft payslip (bonus, deduction, with a note) before approval.

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET /api/payruns`, `GET /:id`, `GET /:id/progress`, `DELETE /:id` | `payroll:read`, `payroll:delete` | `hrm/payruns*`, `{payrun}/progress` |
| `GET /api/payruns/default-preview`, `POST /api/payruns/run-default`, `POST /api/payruns/run-manual` | `payroll:run` | same names |
| `POST /api/payruns/:id/send-all`, `POST /api/payslips/:id/send` | `payroll:send` | `send-all`, `payslips/{id}/send` |
| `GET /api/payslips`, `GET /:id`, `GET /:id/download` (own: signed in) | `payroll:read` | `hrm/payslips*` |
| `/api/pay-components` CRUD, `GET/PUT /api/pay-components/defaults` | `payroll:settings` | `beneficiaries*`, `beneficiary-values/default` |
| `GET/PUT /api/payrun-types/default`, `GET/PATCH /api/settings/payroll` | `payroll:settings` | `payrun-types/default`, `payrun-settings` |
| ⭐ `POST /api/payruns/:id/approve`, `/pay` | `payroll:approve`, `payroll:pay` | — |

## Tests
- Unit: `PayrollCalculator` table tests for every rule above, plus a fixture set from real Laravel payslips (net salary equal to the cent).
- E2e: default preview → run → progress → payslips; no attendance → no payslip (hour mode); send-all queues one email per employee; employees download only their own payslip.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] **New** Beneficiary type `Statutory` (besides allowance and deduction) and computation base **% of gross** (besides fixed and % of basic).
- [ ] Payruns `Processing` → `Completed` with a payslip count; payslips `Draft` → `Paid` with `sentAt`.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (23)

- [ ] `GET /api/admin/hrm/beneficiaries` (BeneficiaryController@index)
- [ ] `POST /api/admin/hrm/beneficiaries` (BeneficiaryController@store)
- [ ] `DELETE /api/admin/hrm/beneficiaries/{beneficiary}` (BeneficiaryController@destroy)
- [ ] `GET /api/admin/hrm/beneficiaries/{beneficiary}` (BeneficiaryController@show)
- [ ] `PUT|PATCH /api/admin/hrm/beneficiaries/{beneficiary}` (BeneficiaryController@update)
- [ ] `GET /api/admin/hrm/beneficiary-values/default` (BeneficiaryValueController@showDefault)
- [ ] `POST /api/admin/hrm/beneficiary-values/default` (BeneficiaryValueController@updateDefault)
- [ ] `GET /api/admin/hrm/payrun-settings` (PayrunSettingController@index)
- [ ] `POST /api/admin/hrm/payrun-settings` (PayrunSettingController@update)
- [ ] `GET /api/admin/hrm/payrun-types/default` (PayrunTypeController@showDefault)
- [ ] `POST /api/admin/hrm/payrun-types/default` (PayrunTypeController@updateDefault)
- [ ] `GET /api/admin/hrm/payruns` (PayrunController@index)
- [ ] `GET /api/admin/hrm/payruns/default-preview` (PayrunController@defaultPreview)
- [ ] `POST /api/admin/hrm/payruns/run-default` (PayrunController@runDefault)
- [ ] `POST /api/admin/hrm/payruns/run-manual` (PayrunController@runManual)
- [ ] `DELETE /api/admin/hrm/payruns/{payrun}` (PayrunController@destroy)
- [ ] `GET /api/admin/hrm/payruns/{payrun}` (PayrunController@show)
- [ ] `GET /api/admin/hrm/payruns/{payrun}/progress` (PayrunController@progress)
- [ ] `POST /api/admin/hrm/payruns/{payrun}/send-all` (PayslipController@sendAll)
- [ ] `GET /api/admin/hrm/payslips` (PayslipController@index)
- [ ] `GET /api/admin/hrm/payslips/{payslip}` (PayslipController@show)
- [ ] `GET /api/admin/hrm/payslips/{payslip}/download` (PayslipController@download)
- [ ] `POST /api/admin/hrm/payslips/{payslip}/send` (PayslipController@send)

### Tables (6)

- [ ] `beneficiaries`: Hrm/Beneficiary
- [ ] `beneficiary_values`: Hrm/BeneficiaryValue
- [ ] `payrun_types`: Hrm/PayrunType
- [ ] `payruns`: Hrm/Payrun
- [ ] `payslip_items`: Hrm/PayslipItem
- [ ] `payslips`: Hrm/Payslip

### Permissions (18)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `create_beneficiaries` → `payroll:write`
- [ ] `default_beneficiary_values` → `payroll:write`
- [ ] `default_payrun_types` → `payroll:write`
- [ ] `default_preview_payruns` → `payroll:write`
- [ ] `delete_beneficiaries` → `payroll:delete`
- [ ] `download_payslips` → `payroll:export`
- [ ] `progress_payruns` → `payroll:read`
- [ ] `run_default_payruns` → `payroll:write`
- [ ] `send_all_payruns` → `payroll:send`
- [ ] `send_payslips` → `payroll:send`
- [ ] `update_beneficiaries` → `payroll:write`
- [ ] `update_default_beneficiary_values` → `payroll:write`
- [ ] `update_default_payrun_types` → `payroll:write`
- [ ] `update_payrun_settings` → `payroll:write`
- [ ] `view_beneficiaries` → `payroll:read`
- [ ] `view_payrun_settings` → `payroll:read`
- [ ] `view_payruns` → `payroll:read`
- [ ] `view_payslips` → `payroll:read`

</details>
