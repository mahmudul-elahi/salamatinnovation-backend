# Backend reply 8 (2026-12-29): payment corrections, shift rules, holiday pay

This answers "Decided by the owner: please build" in your `BACKEND_ISSUES.md`, checked against your commit `2e98f2b`.

**Live on staging** since 2026-12-29, 17:28 Bangladesh time. The API was down for about 5 seconds. No route or field was removed or renamed.

| Id | Answer | What you do |
|---|---|---|
| DATA-CLS-2 | **Built** | Connect the Edit drawer, add the list of requests, give the Director role the new permission |
| DATA-HR-2 | **Built** | Send and show the four fields; read "Full day" below first |
| DATA-HR-5 | **Built**, default `"2"` | Add the field to the holiday form |
| DATA-HR-6 | **Built** | Send `startTime` and `endTime`, then set lunch to 13:00–14:00 |
| DATA-PRD-7, DATA-PAGE-1 | **Built** | Show `createdBy`, send `isSold` |
| FILE-2 | Waiting for you | Tell us when your build is deployed; then we set `PUBLIC_API_URL` |

**Two questions for the owner** are at the end. Please pass them on before the first payrun with these rules.

## DATA-CLS-2 · Correct a payment

```
POST /payments/{id}/correct        { paymentMethodId?, paidAmount, reason? }   + Idempotency-Key
GET  /payment-corrections          ?status=PENDING&branchId=&documentId=&search=&page=&limit=
GET  /payment-corrections/{id}
POST /payment-corrections/{id}/approve   { comment? }                          + Idempotency-Key
POST /payment-corrections/{id}/reject    { comment? }
```

**`{id}` is the document's `id`**: a sale, purchase, unrecorded purchase, sale return, purchase return or expense. The rows of
`GET /day-closings/{date}/rows/profit-loss` have it as `id`. The id of a single payment or refund works too. Rows of the other
reports (accounts, stock, payment methods) are not documents and give a 404.

- `paidAmount` is the document's total paid amount as it should be. With a payment's own id, it is that payment's amount.
- `paidAmount: "0"` means nothing was paid. A document that was not paid can be corrected to paid.
- `paymentMethodId` may be left out when the method stays the same.
- Due and status can't be sent; they follow from `paidAmount`. In `ClosingEditDrawer`, please make those two read-only.

All of these return the same object:

```json
{
  "id": "…", "status": "PENDING", "needsApproval": true,
  "branch": { "id": "…", "code": "…", "name": "…" },
  "document": { "type": "SALE", "id": "…", "number": "PS-000123" },
  "date": "2026-12-26",
  "old": { "paymentMethod": { "id": "…", "name": "Cash" }, "paidAmount": "1000.00" },
  "new": { "paymentMethod": { "id": "…", "name": "Bank" }, "paidAmount": "600.00" },
  "reason": "Paid by card, 400 is still due",
  "requestedBy": { "id": "…", "name": "…" }, "createdAt": "…",
  "reviewedBy": null, "reviewedAt": null, "comment": null, "bookedOn": null
}
```

**After `correct`, look at `status`:** `APPROVED` means it was booked at once (open day). `PENDING` means it waits for approval
(locked day). What counts is the day **the money moved**: a sale of a locked day that was paid today is corrected at once.

Permissions:

| To | Needs |
|---|---|
| Ask for a correction | `payments:receive` (sales, purchase returns) or `payments:send` (purchases, sale returns, expenses) |
| Have it booked at once on an open day | the same, and `payments:void` |
| See the list | `payments:read` |
| Approve or reject | `payments:approve_corrections` |

Please give the Director role `payments:approve_corrections` (it already has `payments:read`). No role has the new permission yet; only the super admin can
approve until then. Nobody can decide on their own request, the super admin included, so at least two people need it.

Answers to expect. Show our `message`; it says what to do:

| Status | When |
|---|---|
| 400 | Nothing changes, more than is due, the method is off or not used in this branch, or `reason` is missing on a locked day |
| 403 | A permission is missing, or it is your own request |
| 409 on `correct` | The document has several payments, or its payment also paid other documents: correct the payment by its own id (`payments[].id` on the document). Or a request is already waiting |
| 409 on `approve` | Already decided, the payment changed since the request, or today is locked as well (approve it the next day) |

- **An unrecorded purchase is always paid in full**, so only its method can change.
- **The locked day:** its totals, balances and Z report stay the same. The document's row there shows today's payment method and status,
  because those belong to the document, not to the day.
- The list shows locked-day requests only. `includeDirect=true` adds those booked at once.
- **Notifications:** `payments.correction_requested` goes to everyone in the branch who can approve;
  `payments.correction_reviewed` goes to the person who asked and the person who decided. Both have
  `data.paymentCorrectionId`.

## DATA-HR-2 · Shift rules

`code` (unique, 409 if taken), `graceMinutes` (0–240), `halfDayHours` and `fullDayHours` (numbers, up to 2 decimals) are on
`GET`, `POST` and `PATCH /work-shifts`. All can be `null`; a shift without them works as before. `halfDayHours` must be less than
`fullDayHours`.

| Worked that day | Pays |
|---|---|
| `fullDayHours` or more | The whole day |
| `halfDayHours` or more, but less than full | Half a day; with an approved, paid half-day leave the whole day |
| Less than `halfDayHours` | Only the hours worked (question 2) |

- **Grace:** arriving within it gives no late mark, and those minutes count as worked for pay. Without `graceMinutes`, the tolerance
  in the HR settings still removes the late mark, but not the lost minutes.
- **Full day: please don't default it to the whole shift.** `WorkShiftDrawer` sends 9 for a 9-hour shift, so someone who leaves one minute early gets
  half a day. A little less, such as 8.5, is safer. If left out, it is the length of the shift, with the same effect.
- Attendance days have a new `isHalfDay`, and the monthly report has `halfDays`.
- Days already marked late are not marked again. Existing payslips don't change; new payruns use the new rules.

## DATA-HR-5 · Holiday pay

`payMultiplier` is on `GET`, `POST` and `PATCH /holidays`: a string from `"1"` (nothing extra) to `"10"`. The extra is its own payslip line,
**Holiday work**, and the payslip has `work.holidayMinutes`.

- Example with 30,000 a month in a 31-day month: a day is 967.74. The holiday is paid as always (967.74), and working all of it
  adds another 967.74.
- **Existing holidays also got 2**, so the next payrun pays more to anyone who worked on one. Change it on a holiday where it shouldn't.
- A payrun with basis `NONE` ignores attendance, so it pays no holiday extra.

## DATA-HR-6 · Fixed lunch

`startTime` and `endTime` (`"13:00"`, `"14:00"`) are on `GET`, `POST` and `PATCH /break-times`, and on `breakTimes` of a work shift. Send both, or `null` for
both. `durationMinutes` follows from them, so you can leave it out.

- It can be started only within its time and once per shift; otherwise 409.
- It is paid, also when someone punches out for it. **`workedSeconds` then includes the lunch**, so the sessions alone can add up to less.
  The difference is the new `paidBreakSeconds`.
- We didn't change your existing breaks. Set 13:00–14:00 on the Lunch break, and check that every shift has that break.

## DATA-PRD-7, DATA-PAGE-1 · Who made it, and sold by hand

- `createdBy: { id, name } | null` on `/pre-owned` and `/cms/pages`. It is `null` for everything made before this. The website doesn't get it.
- `isSold` on `/pre-owned`: send `true` or `false` with `POST` or `PATCH`. `state` is then `SOLD`, and customers can no longer order the device.
  The unit stays in stock, and no sale is made.
- `true` while an order has the device: 409. `false` after a real sale: 409; a return, or deleting the sale, lists it again.

## Two questions for the owner

We had to choose. Both are small changes on our side.

1. **Holiday work at 2: is that two days' pay in all, or three?** The paid holiday is one day. We add one more, so two in all.
2. **Less than `halfDayHours`: pay the hours, or nothing?** We pay the hours worked.

## Still open

Everything under "Waiting for someone else" and "On hold" stays as you wrote it; we built none of it.
