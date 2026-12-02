import { escapeHtml } from '../../../infrastructure/mail/escape-html.js';
import type { RenderedMail } from '../../../infrastructure/mail/mail.constants.js';

/** Security changes a person is told about by email (Laravel PasswordChangeConfirmationMail). */
export type SecurityNoticeKind =
  | 'password_changed'
  | 'password_reset'
  | 'mfa_enabled'
  | 'mfa_disabled'
  | 'mfa_reset';

export interface SecurityNoticeMail {
  kind: SecurityNoticeKind;
  name: string;
  /** When it happened, already in the reader's time zone, e.g. "2 Dec 2026, 7:40 PM (Asia/Dhaka)". */
  when: string;
  /** "Chrome on Windows", if known. */
  device?: string | null;
  ipAddress?: string | null;
}

const NOTICES: Record<
  SecurityNoticeKind,
  { subject: string; heading: string; body: string }
> = {
  password_changed: {
    subject: 'Your password was changed',
    heading: 'Your password was changed',
    body: 'The password of your Salamat POS & ERP account was changed, and your other devices were signed out.',
  },
  password_reset: {
    subject: 'Your password was reset',
    heading: 'Your password was reset',
    body: 'The password of your Salamat POS & ERP account was reset with a code sent to this email, and every device was signed out.',
  },
  mfa_enabled: {
    subject: 'Two-step sign-in is on',
    heading: 'Two-step sign-in is on',
    body: 'Signing in to your account now also needs a code from your authenticator app. Keep your recovery codes somewhere safe: each one lets you in once if you lose your phone.',
  },
  mfa_disabled: {
    subject: 'Two-step sign-in was turned off',
    heading: 'Two-step sign-in was turned off',
    body: 'Signing in to your account no longer needs a code from your authenticator app.',
  },
  mfa_reset: {
    subject: 'Your two-step sign-in was reset',
    heading: 'Your two-step sign-in was reset',
    body: 'An administrator removed the authenticator app from your account and signed you out everywhere. Sign in with your password and set up two-step sign-in again.',
  },
};

const NOT_YOU =
  'If this was not you, reset your password with "Forgot password" on the sign-in page and tell your administrator at once.';

export function renderSecurityNotice(mail: SecurityNoticeMail): RenderedMail {
  const notice = NOTICES[mail.kind];
  const details = [
    `When: ${mail.when}`,
    ...(mail.device ? [`Device: ${mail.device}`] : []),
    ...(mail.ipAddress ? [`IP address: ${mail.ipAddress}`] : []),
  ];

  const text = [
    `Hello ${mail.name},`,
    '',
    notice.body,
    '',
    ...details,
    '',
    NOT_YOU,
    '',
    'Salamat Innovation POS & ERP',
  ].join('\n');

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e0e0e0; border-radius: 6px;">
      <h2 style="color: #1a1a1a; margin-top: 0;">${escapeHtml(notice.heading)}</h2>
      <p style="color: #4a4a4a; font-size: 15px;">Hello ${escapeHtml(mail.name)},</p>
      <p style="color: #4a4a4a; font-size: 15px;">${escapeHtml(notice.body)}</p>
      <ul style="color: #4a4a4a; font-size: 14px;">${details
        .map((line) => `<li>${escapeHtml(line)}</li>`)
        .join('')}</ul>
      <p style="color: #b91c1c; font-size: 14px;">${escapeHtml(NOT_YOU)}</p>
      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
      <p style="color: #94a3b8; font-size: 12px; margin-bottom: 0;">Salamat Innovation POS & ERP Platform</p>
    </div>
  `;

  return { subject: notice.subject, text, html };
}
