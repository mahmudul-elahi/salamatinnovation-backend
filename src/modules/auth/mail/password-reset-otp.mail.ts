import { defineEmailTemplate } from '../../email-templates/email-template.js';

/** Sent by "Forgot password": the one-time code. */
export const PASSWORD_RESET_OTP_EMAIL = defineEmailTemplate({
  key: 'auth.password_reset_otp',
  group: 'auth',
  name: 'Password reset code',
  description:
    'Sent when someone asks to reset their password ("Forgot password"). Holds the 6-digit code.',
  tags: {
    name: { description: "The person's name", sample: 'Farhana Akter' },
    otp: {
      description: 'The 6-digit code',
      sample: '482913',
      required: true,
    },
    expires_minutes: {
      description: 'Minutes the code stays valid',
      sample: '10',
    },
  },
  subject: 'Your password reset code - {app_name}',
  body: `<h2 style="color: #1a1a1a; margin-top: 0;">Password reset request</h2>
<p>Hello {name},</p>
<p>You asked to reset your account password. Use this one-time code to finish:</p>
<p style="background-color: #f4f6f8; padding: 15px; text-align: center; border-radius: 6px; margin: 24px 0; font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #0f172a;">{otp}</p>
<p style="color: #64748b; font-size: 13px;">The code expires in <strong>{expires_minutes} minutes</strong>. If you did not ask for it, ignore this email: your account stays safe.</p>`,
});
