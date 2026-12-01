import { escapeHtml } from '../../../infrastructure/mail/escape-html.js';
import type { RenderedMail } from '../../../infrastructure/mail/mail.constants.js';

export interface EmployeeInviteMail {
  name: string;
  /** The frontend set-password page, carrying the single-use token. */
  setupUrl: string;
  expiresInDays: number;
}

export function renderEmployeeInvite(job: EmployeeInviteMail): RenderedMail {
  const safeName = escapeHtml(job.name);
  const safeUrl = escapeHtml(job.setupUrl);

  const text = [
    `Hello ${job.name},`,
    '',
    'An account has been created for you on Salamat Innovation POS & ERP.',
    'Choose your password here to sign in:',
    '',
    job.setupUrl,
    '',
    `This link works once and expires in ${job.expiresInDays} days. Afterwards, use "Forgot password" on the sign-in page.`,
    '',
    'Salamat Innovation POS & ERP',
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 6px;">
      <h2 style="color: #1a1a1a; margin-top: 0;">Welcome to Salamat POS &amp; ERP</h2>
      <p style="color: #4a4a4a; font-size: 15px;">Hello ${safeName},</p>
      <p style="color: #4a4a4a; font-size: 15px;">An account has been created for you. Choose your password to sign in:</p>
      <p style="text-align: center; margin: 28px 0;">
        <a href="${safeUrl}" style="background-color: #2e7d5b; color: #ffffff; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: bold;">Set your password</a>
      </p>
      <p style="color: #64748b; font-size: 13px;">This link works once and expires in <strong>${job.expiresInDays} days</strong>. Afterwards, use "Forgot password" on the sign-in page.</p>
      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
      <p style="color: #94a3b8; font-size: 12px; margin-bottom: 0;">Salamat Innovation POS & ERP Platform</p>
    </div>
  `;

  return {
    subject: 'Welcome to Salamat POS & ERP - set your password',
    text,
    html,
  };
}
