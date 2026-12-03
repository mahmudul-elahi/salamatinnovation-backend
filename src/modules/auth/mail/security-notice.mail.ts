import {
  defineEmailTemplate,
  type EmailTemplateDefinition,
} from '../../email-templates/email-template.js';

/** Security changes a person is told about by email. */
export type SecurityNoticeKind =
  | 'password_changed'
  | 'password_reset'
  | 'mfa_enabled'
  | 'mfa_disabled'
  | 'mfa_reset';

type SecurityTag = 'name' | 'when' | 'device' | 'ip_address';

const TAGS = {
  name: { description: "The person's name", sample: 'Farhana Akter' },
  when: {
    description: "When it happened, in the person's time zone",
    sample: '2 Dec 2026, 19:40 (Asia/Dhaka)',
  },
  device: {
    description: 'Browser and system, or "Unknown device"',
    sample: 'Chrome on Windows',
  },
  ip_address: {
    description: 'IP address, or "unknown"',
    sample: '203.0.113.7',
  },
};

const NOT_YOU =
  'If this was not you, reset your password with "Forgot password" on the sign-in page and tell your administrator at once.';

function notice(
  kind: SecurityNoticeKind,
  name: string,
  heading: string,
  message: string,
): EmailTemplateDefinition<SecurityTag> {
  return defineEmailTemplate({
    key: `auth.${kind}`,
    group: 'auth',
    name,
    description: `Security notice sent to the person: ${name.toLowerCase()}.`,
    tags: TAGS,
    subject: heading,
    body: `<h2 style="color: #1a1a1a; margin-top: 0;">${heading}</h2>
<p>Hello {name},</p>
<p>${message}</p>
<ul style="font-size: 14px;">
<li>When: {when}</li>
<li>Device: {device}</li>
<li>IP address: {ip_address}</li>
</ul>
<p style="color: #b91c1c; font-size: 14px;">${NOT_YOU}</p>`,
  });
}

export const SECURITY_NOTICE_EMAILS: Record<
  SecurityNoticeKind,
  EmailTemplateDefinition<SecurityTag>
> = {
  password_changed: notice(
    'password_changed',
    'Password changed',
    'Your password was changed',
    'The password of your {app_name} account was changed, and your other devices were signed out.',
  ),
  password_reset: notice(
    'password_reset',
    'Password reset',
    'Your password was reset',
    'The password of your {app_name} account was reset with a code sent to this email, and every device was signed out.',
  ),
  mfa_enabled: notice(
    'mfa_enabled',
    'Two-step sign-in turned on',
    'Two-step sign-in is on',
    'Signing in to your account now also needs a code from your authenticator app. Keep your recovery codes somewhere safe: each one lets you in once if you lose your phone.',
  ),
  mfa_disabled: notice(
    'mfa_disabled',
    'Two-step sign-in turned off',
    'Two-step sign-in was turned off',
    'Signing in to your account no longer needs a code from your authenticator app.',
  ),
  mfa_reset: notice(
    'mfa_reset',
    'Two-step sign-in reset',
    'Your two-step sign-in was reset',
    'An administrator removed the authenticator app from your account and signed you out everywhere. Sign in with your password and set up two-step sign-in again.',
  ),
};
