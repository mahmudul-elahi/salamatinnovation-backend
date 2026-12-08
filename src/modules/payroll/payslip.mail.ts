import { defineEmailTemplate } from '../email-templates/email-template.js';

/** The payslip itself is attached, so the text holds no amounts. */
export const PAYSLIP_EMAIL = defineEmailTemplate({
  key: 'payroll.payslip',
  group: 'payroll',
  name: 'Payslip',
  description: 'Sent to an employee with their payslip attached as a PDF.',
  tags: {
    name: { description: "The employee's name", sample: 'Farhana Akter' },
    period: { description: 'What it pays for', sample: 'November 2026' },
  },
  subject: 'Your payslip for {period}',
  body: `<h2 style="color: #1a1a1a; margin-top: 0;">Your payslip for {period}</h2>
<p>Hello {name},</p>
<p>Your payslip for {period} is attached.</p>
<p style="color: #64748b; font-size: 13px;">Something not right? Please talk to HR.</p>`,
});
