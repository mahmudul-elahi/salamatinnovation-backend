import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { ReportDocuments } from './report-documents.js';
import {
  ReportsController,
  StatementsController,
} from './reports.controllers.js';
import { ReportsService } from './reports.service.js';

/** Reports and daily statements (step 20), on screen and as files. */
@Module({
  imports: [AccountingModule],
  controllers: [ReportsController, StatementsController],
  providers: [ReportsService, ReportDocuments],
})
export class ReportsModule {}
