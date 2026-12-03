import { z } from 'zod';
import { defineSettingsGroup } from './settings-group.js';
import { optionalText } from './shared-fields.js';

/**
 * Text messages and which events notify the administrators (frontend
 * Settings › Notifications). Email goes through the email settings.
 */
export const NOTIFICATION_SETTINGS = defineSettingsGroup({
  name: 'notifications',
  schema: z.object({
    smsProvider: optionalText(50)
      .default(null)
      .describe('SMS gateway; none until one is chosen and connected'),
    smsApiKey: optionalText(500).default(null),
    smsSenderId: optionalText(20).default(null),
    notifyOnBranchCreate: z.boolean().default(true),
    notifyOnPayrun: z.boolean().default(true),
  }),
  secretKeys: ['smsApiKey'],
});

export type NotificationSettings = z.infer<typeof NOTIFICATION_SETTINGS.schema>;
