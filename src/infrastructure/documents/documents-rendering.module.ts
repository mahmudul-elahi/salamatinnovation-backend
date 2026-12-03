import { Global, Module } from '@nestjs/common';
import { BarcodeService } from './barcode.service.js';
import { ExcelImportService } from './excel-import.service.js';
import { ExcelService } from './excel.service.js';
import { PdfService } from './pdf.service.js';

/** PDF, Excel/CSV (out and in) and barcodes, for any module. */
@Global()
@Module({
  providers: [PdfService, ExcelService, ExcelImportService, BarcodeService],
  exports: [PdfService, ExcelService, ExcelImportService, BarcodeService],
})
export class DocumentsRenderingModule {}
