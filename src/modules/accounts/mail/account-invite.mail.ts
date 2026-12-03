import { defineEmailTemplate } from '../../email-templates/email-template.js';

/** Sent when an account is created or re-invited: the set-password link. */
export const ACCOUNT_INVITE_EMAIL = defineEmailTemplate({
  key: 'accounts.invite',
  group: 'accounts',
  name: 'Account invitation',
  description:
    'Sent when an account is created for someone (or the invitation is sent again), with the link to choose a password.',
  tags: {
    name: { description: "The person's name", sample: 'Farhana Akter' },
    setup_url: {
      description: 'The single-use link to choose a password',
      sample: 'https://app.example.com/set-password?token=…',
      required: true,
    },
    expires_days: {
      description: 'Days the link stays valid',
      sample: '7',
    },
  },
  subject: 'Welcome to {app_name} - set your password',
  body: `<h2 style="color: #1a1a1a; margin-top: 0;">Welcome to {app_name}</h2>
<p>Hello {name},</p>
<p>An account has been created for you. Choose your password to sign in:</p>
<p style="text-align: center; margin: 28px 0;"><a href="{setup_url}" style="background-color: #2b8768; color: #ffffff; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: bold;">Set your password</a></p>
<p style="color: #64748b; font-size: 13px;">This link works once and expires in <strong>{expires_days} days</strong>. Afterwards, use "Forgot password" on the sign-in page.</p>`,
});
