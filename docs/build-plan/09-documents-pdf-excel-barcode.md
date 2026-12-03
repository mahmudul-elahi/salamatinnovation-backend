# Step 09: Documents: PDF, Excel, barcodes, background exports

**Status:** ✅ Done (completed 2026-12-03; the templates come with their owning steps, and an owner decision is listed below) · **Depends on:** 08

## Goal
One shared way to make every printable or downloadable document the Laravel app makes: invoices, vouchers, statements, reports, payslips, barcode labels, Excel exports. Slow ones run in the background.

## What exists
- **Rendering** (`src/infrastructure/documents/`, global `DocumentsRenderingModule`):
  - `PdfService.render(definition)`: pdfmake on the server, with Noto Sans and Noto Sans Bengali in `assets/fonts/` (SIL Open Font License, `OFL.txt`).
    - Text is split by script, so Bangla gets the Bengali font and everything else (Latin, digits, ৳, dashes) gets Noto Sans. Bangla is shaped correctly (checked by eye).
    - Page sizes: `PAGE.A4`, `PAGE.A4_LANDSCAPE`, and `PAGE.RECEIPT_80` (80 mm wide, as tall as needed).
    - Remote URLs are blocked, and local files are read only from the fonts folder.
  - `ExcelService`:
    - `xlsx(sheets)` uses the exceljs streaming writer: bold, frozen heading with a filter, numbers stored as numbers, number formats for money, dates and integers.
    - `csv(sheet)` writes UTF-8 with a BOM (Excel opens Bangla correctly) and CRLF line ends.
    - Rows may be an array or an async iterable.
  - `ExcelImportService` (Laravel `ImportHeadingValidation`, `ImportFailedTrait`):
    - `read(buffer, schema)` takes .xlsx or CSV. It matches headings by name, key or alias, ignoring case, spaces and punctuation; missing required columns → 422 `MISSING_COLUMNS`. It skips empty rows, checks each row with a Zod schema, and allows at most 5,000 rows by default.
    - `failureReport()` returns a .xlsx of the failed rows: the import's own headings plus "Row" and "Errors", with the wrong cells outlined in red and a note on each.
  - `BarcodeService`: bwip-js Code 128, EAN-13 and QR as PNG, SVG, or a data URL for pdfmake. Bad input → 400.
- **Document jobs** (`src/modules/documents/`, table `document_jobs`):
  - A module adds a **document kind** by implementing `DocumentKind` and registering it with `DocumentKindRegistry` in `onModuleInit`. A kind has a name, description, formats, a permission, Zod `params`, `prepare()` (in the request: settles what the requester may see) and `generate()` (in the worker: makes the bytes).
  - `POST /api/documents` checks the kind, the permission, the format and the params, then queues a BullMQ job on `documents`. The worker (2 at a time) runs `generate()` and stores the result through `FilesService.storeGenerated()` (purpose `EXPORT`: private, attachment, folder `exports/`). It then emits `document.ready` or `document.failed`, which step 10 turns into notifications for the requester. Every status change and progress step is also pushed live as `document.updated`.
  - Progress is saved at most once a second. A job runs once even if the queue delivers it twice. A job deleted while it ran has its file removed.
  - Failure messages: an `HttpException`'s message is shown (for example "narrow the filters"); anything else shows "could not be made" and is logged.
  - Only the requester sees, downloads or deletes a job (others get 404). Each person may have 5 jobs queued or running at once (429).
  - `renderNow()` makes a small document inside the request (one invoice, one voucher) and returns it as a file, for owning steps' own routes.
  - Cleanup (hourly, one instance): jobs RUNNING for over an hour become FAILED; jobs past `expiresAt` (24 h) are deleted with their files.
- **Shared layout** (`DocumentLayoutService`):
  - `render({ title, subtitle, branchId, page, content })`.
  - A4 pages have a letterhead: logo, company or branch name, address, phone, email, BIN/TIN (company settings, or the branch's effective settings), the title, and a line in the brand colour. The footer has the name, the time printed and "Page x of y".
  - The 80 mm receipt is one flow with a centred header.
  - `DocumentLayoutService.table(columns, rows, page)` makes a table that fits the page: column widths by weight, a repeated heading row, no row split across pages.
  - `formatter()` returns a `DocumentFormatter`: numbers, money (currency symbol from settings), dates in the company's time zone and date format, 12- or 24-hour time.
- **Sample kind** `employees.list` (`src/modules/employees/employees-list.document.ts`): the employees list with the filters of `GET /api/employees`, as PDF (A4 landscape), Excel or CSV.
  - It covers the branches the requester sees; the Salary column appears only for `salaries:read`. More than 20,000 rows is refused.
  - `employeeListWhere()` is shared with the list endpoint, so both filter the same way.

## Decisions
- **Server PDFs vs browser printing** is still an ⚠️ owner decision (see "Frontend screens"). The framework works either way; owning steps add only the templates that stay on the server.
- **pdfmake on the server, no headless browser.** It is pure JS (no Chromium in the image), and Bangla shaping works with Noto Sans Bengali. Italic text uses the upright faces (Noto has no Bengali italic).
- **Cleanup runs hourly**, not nightly, because files expire after 24 hours.
- **CSV injection:** a CSV cell starting with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`, unless it is plainly a number or phone number (`-12.5`, `+8801…`). In .xlsx, text is always stored as text, never as a formula.
- **Generated files skip the malware scan** (`storeGenerated()`): the app made them, so they are stored READY at once.
- **Params are prepared at request time.** The requester's branches and permissions are saved in the job, so the worker produces exactly what the requester was allowed to see when they asked.
- **No `/documents` permission.** Each kind checks its own, and `GET /api/documents/kinds` lists only the kinds you may request, with a JSON Schema of their params for the frontend.

| Endpoint | Permission |
|---|---|
| `GET /api/documents/kinds` | any signed-in user (lists only permitted kinds) |
| `POST /api/documents` `{ kind, format, params }` | the kind's permission |
| `GET /api/documents`, `GET /api/documents/:id`, `GET /api/documents/:id/download`, `DELETE /api/documents/:id` | the requester only |


## Laravel code to read
- dompdf Blade templates in `resources/views/pdf/` (one per document; list below) and `resources/views/ecommerce/pdf/order_invoice.blade.php`, `resources/views/pdf/reports/daily-closing-report.blade.php`, `resources/views/pdf/payslip.blade.php`
- Queued PDF jobs `app/Jobs/Report/*` with the "POST → token → poll status → cleanup" endpoints (`*-pdf-status/{token}`, `*-pdf-cleanup/{token}`)
- Excel: `app/Exports/ExportBuilder.php`, `Helpers/Global/ExportBuilderHelper.php`, `Imports/ImportHeadingValidation.php`, `Helpers/Traits/ImportFailedTrait.php`
- Barcodes: `milon/barcode` in `ProductBarcodeController` (`barcode-single-pdf`, `barcode-multi-pdf`, `barcode-generated-pdf`, `product-print-barcodes`)

## Documents to rebuild (all must exist)
| Laravel template | Used by step |
|---|---|
| `sale-invoice`, `sale-return-invoice` | 18, 19 |
| `purchase-invoice`, `purchase-return-invoice` | 17 |
| `customer-ledger-invoice`, `supplier-ledger-invoice`, `transaction-statement` | 15 |
| `sale-report`, `sale-return-report`, `purchase-report`, `purchase-return-report`, `stock-report`, `stock-transfer-report`, `damage-product-report`, `cash-transfer-report`, `expense-report`, `deposit-report` | 20 |
| `sale-statement`, `sale-return-statement`, `purchase-statement`, `purchase-return-statement`, `expense-statement`, `deposit-statement`, `stock-statement` | 20 |
| `profit-loss`, `reports/daily-closing-report` | 21 |
| `director-profile` | 16 |
| `payslip` (+ email `mail/hrm/payslip`) | 24 |
| `product-barcodes` | 13 |
| `ecommerce/pdf/order_invoice` | 25 |

(The `* copy.php` templates are unused copies; don't port them.)

## NestJS design
| Service | Purpose |
|---|---|
| `PdfService` | pdfmake (already installed) with a shared layout: company/branch header from settings, footer with page numbers, embedded Bangla font (Noto Sans Bengali), A4 and 80 mm thermal receipt sizes |
| `ExcelService` | `exceljs` streaming writer; `ExcelImportService` with heading validation and a row-error report (Laravel `ImportHeadingValidation`, `ImportFailedTrait`) |
| `BarcodeService` | `bwip-js` (Code128, EAN-13, QR) → PNG/SVG for labels and receipts |
| `DocumentJobsService` | `enqueue(kind, params)` → BullMQ `documents` queue → the handler registered for that kind → file saved through `FilesService` → `document.ready` notification (step 10) |

```prisma
model DocumentJob {
  id          String @id @default(uuid())
  kind        String /// "report.stock", "statement.sale", "director.profile", "payslips.bulk", "barcodes.labels"...
  params      Json
  format      String /// pdf | xlsx | csv
  status      DocumentJobStatus /// QUEUED, RUNNING, DONE, FAILED
  progress    Int    @default(0)
  fileId      String?
  error       String?
  requestedBy String
  expiresAt   DateTime
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  @@map("document_jobs")
}
```
| Endpoint | Replaces |
|---|---|
| `POST /api/documents` `{ kind, format, params }` → `{ id }` | every `POST …-pdf` route that queued a job |
| `GET /api/documents/:id` (status, progress) | every `…-pdf-status/{token}` |
| `GET /api/documents/:id/download` | the final download |
| `DELETE /api/documents/:id` | every `…-pdf-cleanup/{token}` |

_The schema above was the plan; the built model is in `prisma/schema/documents.prisma` (`format` is an enum, `fileId` is a foreign key to `files`, `requestedById` to `users`, plus `startedAt` and `finishedAt`)._

Small documents (one invoice, one voucher) are returned directly as `application/pdf` with `@BypassTransform()`. Each owning step adds its document kinds and checks its own permission before `enqueue`.

⭐ Improvement: one template system and one job flow instead of 30 Blade files and 5 job classes. Every report can be exported to Excel too.

## Tests
- Unit (`test/unit/infrastructure/documents/`, `test/unit/modules/documents/`):
  - Script splitting and font choice; a PDF embeds both fonts.
  - Excel: xlsx and CSV output, the CSV formula guard, heading matching, `MISSING_COLUMNS`, the row limit, a non-spreadsheet refused, the failure report.
  - Barcode output for every type, and bad input refused.
  - The formatter (money, dates, time zone).
  - `DocumentJobsService`: request checks (kind, format, params, permission, 429), the queue job id, run → DONE with events, failure messages, a single run per job, the file dropped for a deleted job.
- E2e (`test/documents.e2e-spec.ts`):
  - `employees.list` as xlsx, CSV and PDF through the real queue; the download headers; the signed link.
  - Only the requester sees, downloads or deletes a job.
  - The manager's export has no Salary column.
  - Refusals: unknown kind, wrong format, bad params, no permission.
  - Delete removes the file; cleanup deletes expired jobs and their files.
- Template snapshots come with each template in its owning step.

## Done when
- [x] The framework exists, with one sample kind working end to end (`employees.list`).
- [ ] Each template in the table is ticked off in its owning step.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] The frontend prints 16 screens in the browser (`react-to-print`) and builds three PDFs itself with `@react-pdf/renderer` (expense voucher, expense report, director profile). ⚠️ Owner decision on one approach: recommended, the browser prints invoices, vouchers and labels from the JSON the API returns (no server PDF), and the server makes PDFs only for documents that are emailed (payslips) or too big for the browser (long reports, Excel). Build this step's PDF templates only for the documents that stay on the server.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes

None of its own. This step builds shared pieces used by other steps' routes.
