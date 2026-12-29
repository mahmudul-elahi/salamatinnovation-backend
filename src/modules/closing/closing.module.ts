import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { BankRecordsService } from './bank-records.service.js';
import {
  BankRecordsController,
  DayClosingsController,
} from './closing.controllers.js';
import { DayClosingsService } from './day-closings.service.js';
import { DayRowsService } from './day-rows.service.js';
import { ZReportDocument } from './z-report.document.js';

/** Counting and locking the day, and bank records (step 21). */
@Module({
  imports: [AccountingModule, FinanceModule],
  controllers: [DayClosingsController, BankRecordsController],
  providers: [
    DayClosingsService,
    DayRowsService,
    BankRecordsService,
    ZReportDocument,
  ],
})
export class ClosingModule {}
