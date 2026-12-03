import { z } from 'zod';
import { defineSettingsGroup } from './settings-group.js';
import { optionalEmail, optionalText } from './shared-fields.js';

/**
 * Outgoing mail (Laravel email-settings; `SetEmailConfig`). When `smtpHost`
 * and `fromEmail` are set, mail goes through this server; otherwise through
 * the SMTP_* variables of the environment.
 */
export const EMAIL_SETTINGS = defineSettingsGroup({
  name: 'email',
  schema: z.object({
    fromName: optionalText(100)
      .default(null)
      .describe('Sender name; the company name when empty'),
    fromEmail: optionalEmail.default(null),
    smtpHost: optionalText(190).default(null),
    smtpPort: z.number().int().min(1).max(65535).default(587),
    smtpUsername: optionalText(190).default(null),
    smtpPassword: optionalText(500).default(null),
    encryption: z
      .enum(['tls', 'ssl', 'none'])
      .default('tls')
      .describe(
        'tls: STARTTLS (usually port 587); ssl: TLS from the start (port 465); none: unencrypted (avoid)',
      ),
  }),
  secretKeys: ['smtpPassword'],
});

export type EmailSettings = z.infer<typeof EMAIL_SETTINGS.schema>;

/** Whether the stored settings are enough to send mail with. */
export const hasSmtp = (settings: EmailSettings) =>
  Boolean(settings.smtpHost && settings.fromEmail);
