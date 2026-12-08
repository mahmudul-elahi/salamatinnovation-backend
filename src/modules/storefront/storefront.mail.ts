import { defineEmailTemplate } from '../email-templates/email-template.js';

export const CUSTOMER_CODE_EMAIL = defineEmailTemplate({
  key: 'storefront.code',
  group: 'storefront',
  name: 'Customer code',
  description:
    'Sent to a storefront customer who resets their password or confirms their email address. Holds the 6-digit code.',
  tags: {
    name: { description: "The customer's name", sample: 'Farhana Akter' },
    purpose: {
      description: 'What the code is for',
      sample: 'reset your password',
    },
    code: {
      description: 'The 6-digit code',
      sample: '482913',
      required: true,
    },
    expires_minutes: {
      description: 'Minutes the code stays valid',
      sample: '10',
    },
  },
  subject: 'Your code - {app_name}',
  body: `<p>Hello {name},</p>
<p>Use this code to {purpose}:</p>
<p style="background-color: #f4f6f8; padding: 15px; text-align: center; border-radius: 6px; margin: 24px 0; font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #0f172a;">{code}</p>
<p style="color: #64748b; font-size: 13px;">It works for <strong>{expires_minutes} minutes</strong>. If you did not ask for it, ignore this email.</p>`,
});
