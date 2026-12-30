# Backend reply 9 (2026-12-30): weekly days off, quick reloading, unit cost

This answers the four open asks in your `BACKEND_ISSUES.md`, checked against your commit `deba5ae`.

**Live on staging** since 2026-12-30, 11:38 Bangladesh time. No route or field was removed or renamed.

| Id | Answer | What you do |
|---|---|---|
| DATA-HR-9 | **Built** | Set the day off in the roster and the employee form, and the rate in Settings; read "Before the next payrun" |
| DATA-AUTH-1 | **Built**, 30 seconds | Nothing |
| DATA-SAL-5 | **Built** | Show `cost` in the P.Price column |
| DATA-CLS-2 | **Built** | Nothing |
| FILE-2 | Waiting for you | Tell us when your build is deployed; then we set `PUBLIC_API_URL` |

## DATA-HR-9 · A weekly day off for each employee

On `GET`, `POST` and `PATCH /employees`, `GET /employees/me` and `POST /users/{id}/employee`:

| Field | Meaning |
|---|---|
| `weekendDays` | `["MONDAY"]`: their own days off, in place of those of the shift. `[]`: no day off. `null`: the days off of the shift |
| `weekendDaysFrom` (send only) | The first day it counts, `YYYY-MM-DD`. Default today; for a new employee the joining date |
| `weekendDaysSince` (read only) | Since when `weekendDays` is as it is; `null` when it was never set |

```
PATCH /employees/{id}   { "weekendDays": ["MONDAY"], "weekendDaysFrom": "2026-12-01" }
```

- **`weekendDaysFrom` can be any day from the joining date to today**, not in the future (400). Sent without `weekendDays` it is a 400 too.
- **It replaces everything set for that day and later.** Days before it keep what they had. Sending the same days again changes nothing, so
  you can send the whole form.
- In form-data: an empty field is `null`, the text `[]` is no day off.
- Several people at once: one `PATCH` for each, as in your other bulk buttons.
- It needs `employees:write`. Nobody can change their own (403). The change is in the employee's history.
- `WeeklyRosterTable` reads the days off from the shift only. Please use `employee.weekendDays ?? shift.weekendDays`.

What follows it: attendance, the report (`OFF`), leave days, shift swaps and payroll. A day a `SCHEDULED` shift has no hours for stays off.

- **Days already worked** that become a day off, or stop being one, get their lateness and scheduled hours again. Payslips already made don't change.
- **Leave already asked for** keeps the number of days it was saved with.
- **Shift swaps** also swap the day off. Two people on the same shift can now swap a day when one of them is off that day; before, this was a 400.

### Pay

- `dayOffPayMultiplier` is on `GET` and `PATCH /settings/hr`: a **string** from `"1"` (nothing extra) to `"10"`, default `"2"`.
- The payslip has a line **Day off work** and `work.dayOffMinutes`, next to "Holiday work" and `work.holidayMinutes`. `payrollAdapters.ts` shows only the holiday one now.
- Example with 30,000 in a 30-day month: a day is 1,000. The day off is paid as always, and working all of it adds another 1,000.
- A day off that is also a holiday pays once, by the higher rate. When they are the same, it is the "Holiday work" line.
- Hours beyond the length of the shift count only when overtime does, as on a holiday. A payrun with basis `NONE` pays no extra.
- **A day only marked `DAY_OFF` in the Attendance Report** is paid, but working on it pays nothing extra. The extra is for the weekly day off.

### Before the next payrun

1. **Set the days off with `weekendDaysFrom` at the start of the period**, for example `2026-12-01`. With the default (today), the earlier days off of
   December still count as absent and are not paid.
2. **`weekendDays` of a shift has no start date.** Changing it counts for every payrun made after that, also for days before the change. For a change
   from a certain day, set it on the employees.

## DATA-AUTH-1 · Signed out by quick refreshing

Your reading was right. A refresh token now works for **30 seconds** after it was replaced, and each use answers with a new, working pair of the same session.

- The 30 seconds count from the first use; using it again doesn't make them longer. After that it is a 401, as before.
- A late, used token never ends the session. The newer tokens keep working.
- Signing out, a password change and "sign out everywhere" end it at once, with no extra time.
- The limit of 60 refreshes a minute per session stays.

## DATA-SAL-5 · What a unit cost

`cost` (string or `null`) is on each item of `GET /lookups/pos-serials` and `GET /lookups/pos-variants`.

- `pos-serials`: what that unit cost. `pos-variants`: the average cost at the selected branch, which is what the next unit sold will cost.
- It has 4 decimals (`"3100.0000"`), the same as `cost` on `GET /sales/{id}`. Please round it for the screen.
- `null` without `inventory:costs` (on staging the Director and General Manager roles have it), and for goods that were never in stock at the branch.

## DATA-CLS-2 · Notification link

Both notifications now have `link: /admin/accounting/daily-closing/payment-corrections?correction={paymentCorrectionId}`. Those sent before keep no link.

## Still open

- We checked how you connected reply 8 (corrections, shift rules) and found nothing to fix.
- We built nothing from "Waiting for someone else" and "On hold".
