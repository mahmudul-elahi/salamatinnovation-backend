import { z } from 'zod';
import { defineSettingsGroup } from './settings-group.js';
import { optionalText } from './shared-fields.js';

const text = (max: number, description: string) =>
  optionalText(max).default(null).describe(description);
const secret = (description: string) => text(1000, description);

/**
 * The Meta apps behind the chat inbox (step 29). A channel without its
 * token cannot send; the webhook takes a message signed with any of the
 * app secrets.
 */
export const CHAT_SETTINGS = defineSettingsGroup({
  name: 'chat',
  schema: z.object({
    graphApiVersion: z
      .string()
      .regex(/^v\d+\.\d+$/, 'Like v21.0')
      .default('v21.0')
      .describe('Meta Graph API version'),
    webhookVerifyToken: secret(
      'What you type as "Verify token" when adding the webhook in the Meta app',
    ),
    whatsappPhoneNumberId: text(50, 'WhatsApp Cloud API phone number ID'),
    whatsappBusinessAccountId: text(
      50,
      'WhatsApp Business Account ID (for templates)',
    ),
    whatsappAccessToken: secret('WhatsApp system user access token'),
    whatsappAppSecret: secret('App secret of the WhatsApp Meta app'),
    messengerPageId: text(50, 'Facebook page ID'),
    messengerPageAccessToken: secret('Page access token'),
    messengerAppSecret: secret('App secret of the Messenger Meta app'),
    instagramAccountId: text(50, 'Instagram professional account ID'),
    instagramAccessToken: secret('Instagram access token'),
    instagramAppSecret: secret('App secret of the Instagram Meta app'),
  }),
  secretKeys: [
    'webhookVerifyToken',
    'whatsappAccessToken',
    'whatsappAppSecret',
    'messengerPageAccessToken',
    'messengerAppSecret',
    'instagramAccessToken',
    'instagramAppSecret',
  ],
});

export type ChatSettings = z.infer<typeof CHAT_SETTINGS.schema>;
