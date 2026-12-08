import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import {
  DashboardController,
  ProfitController,
} from './dashboard.controllers.js';
import { DashboardService } from './dashboard.service.js';

/** Dashboard figures and charts, and profit (step 21). */
@Module({
  imports: [AccountingModule],
  controllers: [DashboardController, ProfitController],
  providers: [DashboardService],
})
export class DashboardModule {}
