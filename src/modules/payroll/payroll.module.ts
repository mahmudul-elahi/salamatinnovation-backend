import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { AttendanceModule } from '../attendance/attendance.module.js';
import { EmailTemplatesModule } from '../email-templates/email-templates.module.js';
import { FinanceModule } from '../finance/finance.module.js';
import { PayComponentsService } from './pay-components.service.js';
import { PAYSLIP_MAIL_QUEUE } from './payroll.constants.js';
import {
  PayComponentsController,
  PayrunsController,
  PayslipsController,
  SalaryPaymentsController,
} from './payroll.controllers.js';
import { PayrunsService } from './payruns.service.js';
import { PAYSLIP_EMAIL } from './payslip.mail.js';
import { PayslipPdfService } from './payslip-pdf.service.js';
import { PayslipsService } from './payslips.service.js';

/** Payruns, payslips, and allowances and deductions (step 24). */
@Module({
  imports: [
    BullModule.registerQueue({ name: PAYSLIP_MAIL_QUEUE }),
    EmailTemplatesModule.forFeature([PAYSLIP_EMAIL]),
    AccountingModule,
    AttendanceModule,
    FinanceModule,
  ],
  controllers: [
    PayComponentsController,
    PayrunsController,
    PayslipsController,
    SalaryPaymentsController,
  ],
  providers: [
    PayComponentsService,
    PayrunsService,
    PayslipsService,
    PayslipPdfService,
  ],
  exports: [PayslipsService],
})
export class PayrollModule {}
