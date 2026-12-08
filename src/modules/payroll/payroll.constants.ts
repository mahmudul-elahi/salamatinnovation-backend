export const PAYSLIP_MAIL_QUEUE = 'payslip-mail';

export interface PayslipMailJob {
  payslipId: string;
}

export const PAYRUN_APPROVED_EVENT = 'payrun.approved';

export interface PayrunApprovedEvent {
  payrunId: string;
  period: string;
  employeeIds: string[];
}
