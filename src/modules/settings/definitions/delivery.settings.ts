import { z } from 'zod';
import { defineSettingsGroup } from './settings-group.js';
import { optionalText } from './shared-fields.js';

const secret = (description: string) =>
  optionalText(500).default(null).describe(description);

/** Courier accounts (step 28). A courier without its keys is off. */
export const COURIERS_SETTINGS = defineSettingsGroup({
  name: 'couriers',
  schema: z.object({
    pathaoSandbox: z.boolean().default(true),
    pathaoClientId: optionalText(200).default(null),
    pathaoClientSecret: secret('Client secret'),
    pathaoUsername: optionalText(200).default(null),
    pathaoPassword: secret('Password of the merchant account'),
    pathaoStoreId: optionalText(50)
      .default(null)
      .describe('Pick-up store used unless the booking names another'),
    pathaoWebhookSecret: secret('What Pathao sends as X-PATHAO-Signature'),
    pathaoWebhookIntegrationSecret: secret(
      'What Pathao expects back in X-Pathao-Merchant-Webhook-Integration-Secret',
    ),
    steadfastApiKey: secret('API key'),
    steadfastSecretKey: secret('Secret key'),
    steadfastWebhookToken: secret('Bearer token Steadfast sends'),
    redxSandbox: z.boolean().default(true),
    redxAccessToken: secret('API access token, without "Bearer"'),
    redxStoreId: optionalText(50)
      .default(null)
      .describe('Pick-up store used unless the booking names another'),
    redxWebhookToken: secret('The ?token= of the webhook address'),
    bdcourierApiKey: secret('bdcourier.com key, for fraud checks'),
  }),
  secretKeys: [
    'pathaoClientSecret',
    'pathaoPassword',
    'pathaoWebhookSecret',
    'pathaoWebhookIntegrationSecret',
    'steadfastApiKey',
    'steadfastSecretKey',
    'steadfastWebhookToken',
    'redxAccessToken',
    'redxWebhookToken',
    'bdcourierApiKey',
  ],
});

export type CouriersSettings = z.infer<typeof COURIERS_SETTINGS.schema>;

/** Text messages through REVE SMS. Off without its keys. */
export const SMS_SETTINGS = defineSettingsGroup({
  name: 'sms',
  schema: z.object({
    reveApiKey: secret('API key'),
    reveSecretKey: secret('Secret key'),
    reveSenderId: optionalText(30).default(null),
    dailyLimit: z
      .number()
      .int()
      .min(0)
      .max(1_000_000)
      .default(1000)
      .describe('Most messages a day, so nobody can run up the bill'),
  }),
  secretKeys: ['reveApiKey', 'reveSecretKey'],
});
