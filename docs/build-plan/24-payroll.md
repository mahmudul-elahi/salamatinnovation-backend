# Step 24: Payroll and payslips

**Status:** ✅ Done (2026-12-08) · **Depends on:** 23, 16

## Goal
Run payroll for a period from salary, attendance, leave, holidays, allowances and deductions; review it; send PDF payslips by email; ⭐ post salary cost to accounting.

## What exists
- `src/modules/payroll/`: `payroll-calculator.ts` (Laravel's `PayrunCalculationService`), `payroll-period.ts`, payruns, payslips (lines, PDF, email, paying), allowances and deductions.
- Tables `pay_components`, `payruns`, `payslips`, `payslip_items`, `salary_payments`. Accounts `5200 Salaries` and `2400 Salaries payable`.
- Settings (group `hr`): `payrunPeriod`, `payrunBasis`, `considerOvertime`, `payrunExcluded*Ids`, `latesPerLostDay`, `hourLeavePaysWholeDay`.
- See the README section "Payroll". The design below is the original plan; where they differ, the code and this part are right. "Laravel behaviour to match" below is not exact: by the hour, Laravel pays worked hours over scheduled hours of the whole period.

## Decisions
Same as Laravel:
- Days off, holidays and paid leave are paid in full, and work on those days adds nothing. Overtime pays 1.5 times.
- `NONE` pays the salary only, without allowances and deductions, also to someone who joined during the period.
- Fixed allowances and deductions count in full however few days were worked.
- ⚠️ Owner decision: paid leave of a few hours pays the whole day (`hourLeavePaysWholeDay`, on). Off, it pays those hours. Half days, which Laravel does not have, always pay half.

Different from Laravel:
- **Nobody gets two payslips for the same day.** Laravel paid twice when a payrun was run again.
- **A period other than a whole month pays its share of the monthly salary.** Laravel paid a full salary each week.
- **The salary is the one in force on the period's last day**, not the one at the time of running.
- **Days before the joining date are not paid**; Laravel paid their days off and holidays.
- **Someone on paid leave all period is paid**; Laravel skipped whoever had no attendance.
- **No salary set, or no work shift when paying by the hour: no payslip.** Everyone left out is listed with the reason.
- **The net is the sum of the printed lines**, so with overtime it can differ from Laravel's by 0.01.
- **Draft, approved, paid.** Only approved payslips are emailed, paid and shown to the employee.

Other:
- A payrun is worked out in one request; staff numbers need no queue, so there is no progress. Only emails are queued.
- The cost goes to the employee's first branch by code.
- The cost posted is the net salary. Money held back for a provident fund or tax becomes a cost when it is paid on, as an expense.
- Salaries paid together are one journal entry per branch, so the cash book does not show what each person earns.
- Late penalties (`latesPerLostDay`) are the frontend's "3 late days cost a day"; off by default.
- Not built: values per department or employee, and pay for people already deactivated (run their payroll first).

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

- [x] **New** Beneficiary type `Statutory` (besides allowance and deduction) and computation base **% of gross** (besides fixed and % of basic).
- [x] Payruns `Processing` → `Completed` with a payslip count; payslips `Draft` → `Paid` with `sentAt`.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (23)

- [x] `GET /api/admin/hrm/beneficiaries` (BeneficiaryController@index)
- [x] `POST /api/admin/hrm/beneficiaries` (BeneficiaryController@store)
- [x] `DELETE /api/admin/hrm/beneficiaries/{beneficiary}` (BeneficiaryController@destroy)
- [x] `GET /api/admin/hrm/beneficiaries/{beneficiary}` (BeneficiaryController@show)
- [x] `PUT|PATCH /api/admin/hrm/beneficiaries/{beneficiary}` (BeneficiaryController@update)
- [x] `GET /api/admin/hrm/beneficiary-values/default` (BeneficiaryValueController@showDefault)
- [x] `POST /api/admin/hrm/beneficiary-values/default` (BeneficiaryValueController@updateDefault)
- [x] `GET /api/admin/hrm/payrun-settings` (PayrunSettingController@index) → replaced by GET /api/settings/hr
- [x] `POST /api/admin/hrm/payrun-settings` (PayrunSettingController@update) → replaced by PATCH /api/settings/hr
- [x] `GET /api/admin/hrm/payrun-types/default` (PayrunTypeController@showDefault) → replaced by GET /api/settings/hr
- [x] `POST /api/admin/hrm/payrun-types/default` (PayrunTypeController@updateDefault) → replaced by PATCH /api/settings/hr
- [x] `GET /api/admin/hrm/payruns` (PayrunController@index)
- [x] `GET /api/admin/hrm/payruns/default-preview` (PayrunController@defaultPreview) → GET /api/payruns/defaults
- [x] `POST /api/admin/hrm/payruns/run-default` (PayrunController@runDefault) → POST /api/payruns
- [x] `POST /api/admin/hrm/payruns/run-manual` (PayrunController@runManual) → POST /api/payruns
- [x] `DELETE /api/admin/hrm/payruns/{payrun}` (PayrunController@destroy)
- [x] `GET /api/admin/hrm/payruns/{payrun}` (PayrunController@show)
- [x] `GET /api/admin/hrm/payruns/{payrun}/progress` (PayrunController@progress) → dropped: a payrun is ready at once
- [x] `POST /api/admin/hrm/payruns/{payrun}/send-all` (PayslipController@sendAll)
- [x] `GET /api/admin/hrm/payslips` (PayslipController@index)
- [x] `GET /api/admin/hrm/payslips/{payslip}` (PayslipController@show)
- [x] `GET /api/admin/hrm/payslips/{payslip}/download` (PayslipController@download)
- [x] `POST /api/admin/hrm/payslips/{payslip}/send` (PayslipController@send)

### Tables (6)

- [x] `beneficiaries`: Hrm/Beneficiary
- [x] `beneficiary_values`: Hrm/BeneficiaryValue → columns of `pay_components`
- [x] `payrun_types`: Hrm/PayrunType → replaced by settings group `hr`
- [x] `payruns`: Hrm/Payrun
- [x] `payslip_items`: Hrm/PayslipItem
- [x] `payslips`: Hrm/Payslip

### Permissions (18)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_beneficiaries` → `payroll:write`
- [x] `default_beneficiary_values` → `payroll:write`
- [x] `default_payrun_types` → `payroll:write`
- [x] `default_preview_payruns` → `payroll:write`
- [x] `delete_beneficiaries` → `payroll:delete`
- [x] `download_payslips` → `payroll:export`
- [x] `progress_payruns` → `payroll:read`
- [x] `run_default_payruns` → `payroll:write`
- [x] `send_all_payruns` → `payroll:send`
- [x] `send_payslips` → `payroll:send`
- [x] `update_beneficiaries` → `payroll:write`
- [x] `update_default_beneficiary_values` → `payroll:write`
- [x] `update_default_payrun_types` → `payroll:write`
- [x] `update_payrun_settings` → `payroll:write`
- [x] `view_beneficiaries` → `payroll:read`
- [x] `view_payrun_settings` → `payroll:read`
- [x] `view_payruns` → `payroll:read`
- [x] `view_payslips` → `payroll:read`

</details>
