import { z } from 'zod';
import { defineSettingsGroup } from './settings-group.js';

/** Sign-in rules for every account (frontend: Settings › Security). */
export const SECURITY_SETTINGS = defineSettingsGroup({
  name: 'security',
  schema: z.object({
    /**
     * Everyone must use two-step sign-in: an authenticator-app code after the
     * password, or a passkey. Someone without either gets a session that can
     * only set it up.
     */
    mfaRequired: z.boolean().default(false),
    /**
     * Sign a session out after this many minutes without any request; null
     * turns it off. Between 5 minutes and 24 hours.
     */
    sessionIdleTimeoutMinutes: z
      .number()
      .int()
      .min(5)
      .max(24 * 60)
      .nullable()
      .default(null),
  }),
});

export type SecuritySettings = z.infer<typeof SECURITY_SETTINGS.schema>;
