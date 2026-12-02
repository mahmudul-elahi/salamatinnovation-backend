# Step 09: Documents: PDF, Excel, barcodes, background exports

**Status:** ⬜ · **Depends on:** 08

## Goal
One shared way to make every printable or downloadable document the Laravel app makes: invoices, vouchers, statements, reports, payslips, barcode labels, Excel exports. Slow ones run in the background.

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

Small documents (one invoice, one voucher) are returned directly as `application/pdf` with `@BypassTransform()`. Each owning step adds its document kinds and checks its own permission before `enqueue`.

⭐ Improvement: one template system and one job flow instead of 30 Blade files and 5 job classes. Every report can be exported to Excel too.

## Tests
- Unit: pdfmake definitions render for a sample of each template (snapshot of the definition, not the bytes); barcode output not empty; Excel import heading validation.
- E2e: a document job finishes and only its requester can download it; an expired job's file is deleted by the nightly clean-up.

## Done when
- [ ] The framework exists, with one sample kind working end to end.
- [ ] Each template in the table is ticked off in its owning step.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] The frontend prints 16 screens in the browser (`react-to-print`) and builds three PDFs itself with `@react-pdf/renderer` (expense voucher, expense report, director profile). ⚠️ Owner decision on one approach: recommended, the browser prints invoices, vouchers and labels from the JSON the API returns (no server PDF), and the server makes PDFs only for documents that are emailed (payslips) or too big for the browser (long reports, Excel). Build this step's PDF templates only for the documents that stay on the server.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes

None of its own. This step builds shared pieces used by other steps' routes.
