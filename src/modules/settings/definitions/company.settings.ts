import { z } from 'zod';
import { defineSettingsGroup } from './settings-group.js';
import {
  hexColor,
  imageKey,
  optionalEmail,
  optionalText,
  optionalUrl,
  timeZone,
} from './shared-fields.js';

/** Date formats, in date-fns/dayjs tokens. Laravel's d-m-Y is DD-MM-YYYY. */
export const DATE_FORMATS = [
  'DD-MM-YYYY',
  'MM-DD-YYYY',
  'YYYY-MM-DD',
  'DD/MM/YYYY',
  'MM/DD/YYYY',
  'YYYY/MM/DD',
  'DD.MM.YYYY',
  'MM.DD.YYYY',
  'YYYY.MM.DD',
] as const;

/** Where the currency symbol goes: "৳ 100", "৳100", "100 ৳", "100৳". */
export const CURRENCY_POSITIONS = [
  'prefix_with_space',
  'prefix_only',
  'suffix_with_space',
  'suffix_only',
] as const;

/**
 * The business: name, contact details, how numbers, money and dates are
 * shown, the theme colours, and the logos (Laravel `context = app`;
 * frontend Settings › General). Online stores and shops can override the
 * name, contact details and logos (see `branch.settings.ts`).
 */
export const COMPANY_SETTINGS = defineSettingsGroup({
  name: 'company',
  schema: z.object({
    companyName: z
      .string()
      .trim()
      .min(1)
      .max(50)
      .default('Salamat Innovation')
      .describe('Shown in the app, on receipts and in emails'),
    companyPhone: optionalText(30).default(null),
    companyEmail: optionalEmail.default(null),
    companyAddress: optionalText(190).default(null),
    companyWebsite: optionalUrl().default(null),
    taxNumber: optionalText(50)
      .default(null)
      .describe('VAT/BIN or TIN printed on invoices'),
    taxRate: z
      .number()
      .min(0)
      .max(100)
      .default(0)
      .describe('Default VAT % for new sales (0 = none)'),
    language: z.enum(['en', 'bn']).default('en'),
    timeZone: timeZone
      .default('Asia/Dhaka')
      .describe(
        'Business time zone: what "today" means in reports and when daily jobs run',
      ),
    dateFormat: z.enum(DATE_FORMATS).default('DD-MM-YYYY'),
    timeFormat: z.enum(['12h', '24h']).default('12h'),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/, 'Must be an ISO 4217 code such as BDT')
      .default('BDT'),
    currencySymbol: z.string().trim().min(1).max(5).default('৳'),
    currencyPosition: z.enum(CURRENCY_POSITIONS).default('prefix_with_space'),
    decimalSeparator: z.enum(['.', ',']).default('.'),
    thousandSeparator: z.enum([',', '.', 'space', 'none']).default(','),
    decimals: z
      .number()
      .int()
      .min(0)
      .max(4)
      .default(2)
      .describe('Digits after the decimal point when showing money'),
    primaryColor: hexColor.default('#2b8768').describe('Brand colour'),
    primaryDarkColor: hexColor.default('#2b8768'),
    primaryHoverColor: hexColor.default('#1f604a'),
    primaryHoverDarkColor: hexColor.default('#1f604a'),
    fontColor: hexColor.default('#4f5867'),
    fontDarkColor: hexColor.default('#eff2f6'),
    borderColor: hexColor.default('#ececec'),
    borderDarkColor: hexColor.default('#252c3b'),
    dashboardColor: hexColor.default('#f5f6fa'),
    dashboardDarkColor: hexColor.default('#0e1217'),
    backgroundColor: hexColor.default('#ffffff'),
    backgroundDarkColor: hexColor.default('#182028'),
    maintenanceMode: z
      .boolean()
      .default(false)
      .describe(
        'The online stores show a maintenance page; staff can still sign in and work',
      ),
    logo: imageKey.default(null),
    secondaryLogo: imageKey.default(null),
    icon: imageKey.default(null),
    banner: imageKey.default(null),
    shareIcon: imageKey.default(null),
  }),
  images: {
    logo: { maxEdge: 1024, description: 'Main logo' },
    secondaryLogo: {
      maxEdge: 1024,
      description: 'Logo for dark backgrounds or receipts',
    },
    icon: { maxEdge: 512, description: 'Square icon (favicon, app icon)' },
    banner: { maxEdge: 2400, description: 'Wide banner, e.g. the login page' },
    shareIcon: {
      maxEdge: 1200,
      description: 'Image shown when a link is shared (1200x630 works best)',
    },
  },
});

export type CompanySettings = z.infer<typeof COMPANY_SETTINGS.schema>;
