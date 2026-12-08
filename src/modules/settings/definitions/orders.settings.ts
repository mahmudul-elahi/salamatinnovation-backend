import { z } from 'zod';
import { defineSettingsGroup } from './settings-group.js';
import { optionalText } from './shared-fields.js';

const method = (gateway: string) =>
  z
    .uuid()
    .nullable()
    .default(null)
    .describe(
      `The payment method ${gateway} money is booked to when an order becomes a sale`,
    );
const charge = (amount: number) =>
  z.number().min(0).max(100_000).multipleOf(0.01).default(amount);

/** Online orders (step 25): the storefront, its gateways and sign-in. */
export const ORDERS_SETTINGS = defineSettingsGroup({
  name: 'orders',
  schema: z.object({
    storefrontUrl: z
      .url({ protocol: /^https?$/ })
      .max(190)
      .transform((value) => value.replace(/\/+$/, ''))
      .default('http://localhost:3001')
      .describe('Where customers return to after paying, and email links go'),
    websiteRefreshSecret: optionalText(200)
      .default(null)
      .describe(
        "The website's REVALIDATION_SECRET: tells it which pages changed; empty: off",
      ),
    cancelUnpaidAfterMinutes: z
      .number()
      .int()
      .min(0)
      .max(43_200)
      .default(0)
      .describe(
        'Cancel pending online-payment orders nothing was paid for after this long; 0: never',
      ),
    guestPhoneCodeRequired: z
      .boolean()
      .default(false)
      .describe(
        'Guests must confirm their phone number with an SMS code before ordering (needs the SMS settings)',
      ),
    sslcommerzSandbox: z.boolean().default(true),
    sslcommerzStoreId: optionalText(100).default(null),
    sslcommerzStorePassword: optionalText(200).default(null),
    sslcommerzPaymentMethodId: method('SSLCommerz'),
    bkashSandbox: z.boolean().default(true),
    bkashUsername: optionalText(100).default(null),
    bkashPassword: optionalText(200).default(null),
    bkashAppKey: optionalText(200).default(null),
    bkashAppSecret: optionalText(200).default(null),
    bkashPaymentMethodId: method('bKash'),
    googleClientId: optionalText(200).default(null),
    facebookAppId: optionalText(100).default(null),
    facebookAppSecret: optionalText(200).default(null),
    appleClientId: optionalText(200).default(null),
  }),
  secretKeys: [
    'websiteRefreshSecret',
    'sslcommerzStorePassword',
    'bkashPassword',
    'bkashAppKey',
    'bkashAppSecret',
    'facebookAppSecret',
  ],
});

export type OrdersSettings = z.infer<typeof ORDERS_SETTINGS.schema>;

/** What delivery costs, unless the area has its own charge. */
export const DELIVERY_SETTINGS = defineSettingsGroup({
  name: 'delivery',
  schema: z.object({
    insideDhakaCharge: charge(70),
    outsideDhakaCharge: charge(120),
  }),
});
