import { z } from 'zod';
import type { CompanySettings } from './company.settings.js';
import { defineSettingsGroup } from './settings-group.js';
import {
  imageKey,
  optionalEmail,
  optionalText,
  optionalUrl,
} from './shared-fields.js';

/**
 * One shop's or online store's own details (Laravel `context = tenant`,
 * `shop-settings/{tenant}`): what its receipts and storefront show. Every
 * key is optional; null means "use the company's" where the company has
 * the same thing (see BRANCH_FALLBACKS).
 */
export const BRANCH_SETTINGS = defineSettingsGroup({
  name: 'branch',
  schema: z.object({
    displayName: optionalText(50)
      .default(null)
      .describe('Name shown to customers, e.g. "Tekzo"'),
    businessEmail: optionalEmail.default(null),
    supportEmail: optionalEmail.default(null),
    primaryPhone: optionalText(20).default(null),
    secondaryPhone: optionalText(20).default(null),
    primaryAddress: optionalText(190).default(null),
    secondaryAddress: optionalText(190).default(null),
    metaTitle: optionalText(190).default(null),
    metaDescription: optionalText(1000).default(null),
    homeVideoLink: optionalUrl()
      .default(null)
      .describe('YouTube video on the storefront home page'),
    facebookLink: optionalUrl().default(null),
    twitterLink: optionalUrl().default(null),
    youtubeLink: optionalUrl().default(null),
    linkedinLink: optionalUrl().default(null),
    instagramLink: optionalUrl().default(null),
    tiktokLink: optionalUrl().default(null),
    locationLink: optionalUrl(500)
      .default(null)
      .describe('Google Maps link to the shop'),
    logo: imageKey.default(null),
    icon: imageKey.default(null),
    shareIcon: imageKey.default(null),
  }),
  images: {
    logo: { maxEdge: 1024, description: 'Logo of this shop or online store' },
    icon: { maxEdge: 512, description: 'Square icon (favicon)' },
    shareIcon: {
      maxEdge: 1200,
      description: 'Image shown when a link is shared (1200x630 works best)',
    },
  },
});

export type BranchSettings = z.infer<typeof BRANCH_SETTINGS.schema>;

/** Branch keys that fall back to a company key when not set. */
export const BRANCH_FALLBACKS = {
  displayName: 'companyName',
  businessEmail: 'companyEmail',
  primaryPhone: 'companyPhone',
  primaryAddress: 'companyAddress',
  logo: 'logo',
  icon: 'icon',
  shareIcon: 'shareIcon',
} as const satisfies Partial<
  Record<keyof BranchSettings, keyof CompanySettings>
>;
