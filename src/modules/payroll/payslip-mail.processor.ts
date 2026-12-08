import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import {
  PAYSLIP_MAIL_QUEUE,
  type PayslipMailJob,
} from './payroll.constants.js';
import { PayslipsService } from './payslips.service.js';

@Processor(PAYSLIP_MAIL_QUEUE)
export class PayslipMailProcessor extends WorkerHost {
  private readonly logger = new Logger(PayslipMailProcessor.name);

  constructor(private readonly payslips: PayslipsService) {
    super();
  }

  process(job: Job<PayslipMailJob>): Promise<void> {
    return this.payslips.deliver(job.data.payslipId);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job<PayslipMailJob> | undefined, error: Error) {
    this.logger.error(
      `[PAYROLL] Payslip ${job?.data.payslipId ?? '?'} not sent (attempt ${job?.attemptsMade ?? 0}): ${error.message}`,
    );
  }
}
