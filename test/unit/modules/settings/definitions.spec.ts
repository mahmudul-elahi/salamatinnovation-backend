import { describe, expect, it } from 'vitest';
import { BRANCH_SETTINGS } from '../../../../src/modules/settings/definitions/branch.settings.js';
import { COMPANY_SETTINGS } from '../../../../src/modules/settings/definitions/company.settings.js';
import {
  EMAIL_SETTINGS,
  hasSmtp,
} from '../../../../src/modules/settings/definitions/email.settings.js';
import { HR_SETTINGS } from '../../../../src/modules/settings/definitions/hr.settings.js';
import { NOTIFICATION_SETTINGS } from '../../../../src/modules/settings/definitions/notifications.settings.js';
import { SECURITY_SETTINGS } from '../../../../src/modules/settings/definitions/security.settings.js';
import { effectiveBranchSettings } from '../../../../src/modules/settings/settings-admin.service.js';
import { settingsApiSchema } from '../../../../src/modules/settings/settings-openapi.js';

const GROUPS = [
  COMPANY_SETTINGS,
  BRANCH_SETTINGS,
  EMAIL_SETTINGS,
  HR_SETTINGS,
  NOTIFICATION_SETTINGS,
  SECURITY_SETTINGS,
];

describe('settings groups', () => {
  it.each(GROUPS.map((g) => [g.name, g]))(
    '%s has a default for every key, and its secrets and images exist',
    (_name, group) => {
      const defaults = group.schema.parse({}) as Record<string, unknown>;
      expect(Object.keys(defaults).sort()).toEqual(
        Object.keys(group.schema.shape).sort(),
      );
      for (const key of [
        ...(group.secretKeys ?? []),
        ...Object.keys(group.images ?? {}),
      ]) {
        expect(group.schema.shape).toHaveProperty(key);
      }
    },
  );

  it('have unique names', () => {
    const names = GROUPS.map((g) => g.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('read blank optional text as null and check formats', () => {
    const company = COMPANY_SETTINGS.schema.partial();
    expect(company.parse({ companyPhone: '  ' }).companyPhone).toBeNull();
    expect(company.parse({ primaryColor: '#ABCDEF' }).primaryColor).toBe(
      '#abcdef',
    );
    expect(company.safeParse({ primaryColor: 'red' }).success).toBe(false);
    expect(company.safeParse({ timeZone: 'Mars/Base' }).success).toBe(false);
    expect(company.safeParse({ timeZone: 'Asia/Dhaka' }).success).toBe(true);
    expect(
      company.safeParse({ companyWebsite: 'javascript:alert(1)' }).success,
    ).toBe(false);
    expect(company.safeParse({ currency: 'bdt' }).success).toBe(false);
  });

  it('take a day off rate from 1 to 10', () => {
    const hr = HR_SETTINGS.schema.partial();
    const valid = (rate: unknown) =>
      hr.safeParse({ dayOffPayMultiplier: rate }).success;
    expect(HR_SETTINGS.schema.parse({}).dayOffPayMultiplier).toBe('2');
    expect(['1', '1.5', '2.25', '10', '10.00'].map(valid)).not.toContain(false);
    expect(['0.5', '10.5', '2.255', '', '-2', 2].map(valid)).not.toContain(
      true,
    );
  });

  it('send mail through the settings only with a host and a sender', () => {
    const email = EMAIL_SETTINGS.schema.parse({});
    expect(hasSmtp(email)).toBe(false);
    expect(hasSmtp({ ...email, smtpHost: 'smtp.example.com' })).toBe(false);
    expect(
      hasSmtp({
        ...email,
        smtpHost: 'smtp.example.com',
        fromEmail: 'shop@example.com',
      }),
    ).toBe(true);
  });
});

describe('effectiveBranchSettings', () => {
  it("fills what the branch left empty with the company's", () => {
    const company = COMPANY_SETTINGS.schema.parse({
      companyName: 'Salamat',
      companyPhone: '0171',
      logo: 'public/company.webp',
    });
    const branch = BRANCH_SETTINGS.schema.parse({
      displayName: 'Tekzo',
      supportEmail: 'help@tekzo.com',
    });
    expect(effectiveBranchSettings(branch, company)).toMatchObject({
      displayName: 'Tekzo',
      primaryPhone: '0171',
      logo: 'public/company.webp',
      supportEmail: 'help@tekzo.com',
      // No company counterpart: stays empty.
      facebookLink: null,
    });
  });
});

describe('settingsApiSchema', () => {
  it('writes OpenAPI 3.0 nullables, links for images and secret notes', () => {
    const view = settingsApiSchema(COMPANY_SETTINGS, 'view') as any;
    expect(view.$schema).toBeUndefined();
    expect(view.properties.companyPhone).toMatchObject({
      type: 'string',
      nullable: true,
    });
    expect(view.properties.logo).toMatchObject({ format: 'uri' });

    const patch = settingsApiSchema(EMAIL_SETTINGS, 'patch') as any;
    expect(patch.required).toBeUndefined();
    expect(patch.properties.smtpPassword.description).toMatch(/Secret/);
  });
});
