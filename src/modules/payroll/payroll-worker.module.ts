import { Module } from '@nestjs/common';
import { PayrollModule } from './payroll.module.js';
import { PayslipMailProcessor } from './payslip-mail.processor.js';

/** Emails payslips. Loaded by WorkersModule. */
@Module({ imports: [PayrollModule], providers: [PayslipMailProcessor] })
export class PayrollWorkerModule {}
