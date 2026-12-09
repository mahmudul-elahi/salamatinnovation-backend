import { BadRequestException } from '@nestjs/common';
import { PaymentMethodType } from '@prisma/client';
import { BRANCH_SETTINGS } from '../../../src/modules/settings/definitions/branch.settings.js';
import { COMPANY_SETTINGS } from '../../../src/modules/settings/definitions/company.settings.js';
import { EMAIL_SETTINGS } from '../../../src/modules/settings/definitions/email.settings.js';
import { HR_SETTINGS } from '../../../src/modules/settings/definitions/hr.settings.js';
import type { SettingsGroup } from '../../../src/modules/settings/definitions/settings-group.js';
import { titleFromKey } from '../../../src/modules/policies/policies.service.js';
import { normalizePhone } from '../../../src/common/validation/phone.js';
import { text, type ImportContext, type ImportStep } from '../lib/context.js';
import { appServices } from '../lib/services.js';

interface SettingRow {
  name: string;
  value: string | null;
  context: string;
  settingable_id: number | null;
}

const camel = (s: string) =>
  s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

const COMPANY_KEYS: Record<string, string> = {
  company_tax_id: 'taxNumber',
  time_zone: 'timeZone',
  number_of_decimal: 'decimals',
};
const BRANCH_KEYS: Record<string, string> = {
  company_name: 'displayName',
  primary_phone_number: 'primaryPhone',
  secondary_phone_number: 'secondaryPhone',
  youtube_link_for_home_section: 'homeVideoLink',
};
const BRANCH_COLUMNS: Record<string, 'address' | 'phone' | 'email'> = {
  company_address: 'address',
  company_phone: 'phone',
  company_email: 'email',
};
/** Images come with the media step: their URLs are not reachable yet. */
const IMAGE_KEYS = new Set([
  'company_logo',
  'company_secondary_logo',
  'company_icon',
  'company_banner',
  'share_icon',
]);

/** Laravel values that changed shape. */
function convert(key: string, value: string): unknown {
  if (key === 'dateFormat') {
    return value.replace('d', 'DD').replace('m', 'MM').replace('Y', 'YYYY');
  }
  if (key === 'timeFormat') return value === 'H' ? '24h' : '12h';
  if (key === 'decimals' || key === 'smtpPort') return Number(value);
  return value;
}

/**
 * Settings by group (step 07 mapping), payment methods with their director
 * and shops, and policy texts. Each value is checked like an API PATCH; a
 * value the new rules refuse is reported and left at its default.
 */
export const settingsStep: ImportStep = {
  name: 'settings',
  description: 'settings, payment methods, policies',
  async run(ctx) {
    await settings(ctx);
    await paymentMethods(ctx);
    await policies(ctx);
  },
};

async function settings({ prisma, legacy, ids, report }: ImportContext) {
  const { settings } = appServices(prisma);
  const actor = (
    await prisma.user.findFirstOrThrow({ where: { isSuperAdmin: true } })
  ).id;
  const rows = await legacy.rows<SettingRow>(
    'SELECT name, value, context, settingable_id FROM settings',
  );

  const put = async (
    group: SettingsGroup,
    key: string,
    value: unknown,
    branchId?: string,
  ) => {
    if (value === null || value === undefined || value === '') return;
    if (!(key in group.schema.shape)) {
      report.problem(
        'Setting with no place in the new system',
        `${group.name}.${key}`,
      );
      return;
    }
    try {
      await settings.update(
        group,
        { [key]: value },
        actor,
        branchId ? { branchId } : {},
      );
      report.count(`settings (${group.name})`);
    } catch (err) {
      const why =
        err instanceof BadRequestException
          ? JSON.stringify((err.getResponse() as { message: unknown }).message)
          : String(err);
      report.problem(
        'Setting refused: left at its default',
        `${group.name}.${key}${branchId ? ' (branch)' : ''} = ${String(value).slice(0, 60)}: ${why}`,
      );
    }
  };

  for (const r of rows) {
    const value = text(r.value);
    if (IMAGE_KEYS.has(r.name)) {
      if (value) report.count('settings images left for the media step');
      continue;
    }
    switch (r.context) {
      case 'app': {
        const key = COMPANY_KEYS[r.name] ?? camel(r.name);
        if (value) await put(COMPANY_SETTINGS, key, convert(key, value));
        break;
      }
      case 'tenant': {
        const branchId = await ids.get('tenants', r.settingable_id);
        if (!branchId) {
          report.problem(
            'Shop setting of an unknown shop',
            `${r.name} (tenant ${r.settingable_id})`,
          );
          break;
        }
        // The shop's own contact details live on the branch.
        const column = BRANCH_COLUMNS[r.name];
        if (column) {
          const v =
            column === 'phone' ? (value ? normalizePhone(value) : null) : value;
          if (value && !v) {
            report.problem(
              'Shop phone not a valid number',
              `${r.name} = ${value}`,
            );
          } else if (v) {
            await prisma.branch.update({
              where: { id: branchId },
              data: { [column]: v.slice(0, 191) },
            });
            report.count('branch contact details');
          }
          break;
        }
        await put(
          BRANCH_SETTINGS,
          BRANCH_KEYS[r.name] ?? camel(r.name),
          value,
          branchId,
        );
        break;
      }
      case 'smtp':
      case 'mail':
      case 'default_mail_email_name': {
        const key = {
          from_name: 'fromName',
          from_email: 'fromEmail',
          smtp_host: 'smtpHost',
          smtp_port: 'smtpPort',
          smtp_username: 'smtpUsername',
          email_password: 'smtpPassword',
          encryption_type: 'encryption',
        }[r.name];
        if (key && value) await put(EMAIL_SETTINGS, key, convert(key, value));
        break;
      }
      case 'leave':
      case 'payrun':
        // Below, with the ids converted.
        break;
      default:
        report.problem(
          'Setting with no place in the new system',
          `${r.context}.${r.name}`,
        );
    }
  }

  // HR (steps 23 and 24): Laravel ids → new ids.
  const list = (name: string) =>
    JSON.parse(rows.find((r) => r.name === name)?.value ?? '[]') as number[];
  const mapped = async (entity: string, legacyIds: number[]) =>
    (await Promise.all(legacyIds.map((id) => ids.get(entity, id)))).filter(
      (x): x is string => !!x,
    );
  const startMonth = rows.find((r) => r.name === 'start_month')?.value;
  if (startMonth)
    await put(HR_SETTINGS, 'leaveYearStartMonth', Number(startMonth));
  await put(
    HR_SETTINGS,
    'paidLeaveStatusIds',
    await mapped('employee_statuses', list('statuses_for_paid_leave')),
  );
  await put(
    HR_SETTINGS,
    'unpaidLeaveStatusIds',
    await mapped('employee_statuses', list('statuses_for_unpaid_leave')),
  );
  await put(
    HR_SETTINGS,
    'payrunExcludedDepartmentIds',
    await mapped('departments', list('restricted_departments')),
  );
  await put(
    HR_SETTINGS,
    'payrunExcludedStatusIds',
    await mapped('employee_statuses', list('restricted_employee_statuses')),
  );
  await put(
    HR_SETTINGS,
    'payrunExcludedEmployeeIds',
    await mapped('users', list('restricted_employees')),
  );
}

/** What a payment method is, from its name. */
function methodType(name: string): PaymentMethodType {
  const n = name.toLowerCase();
  if (n.startsWith('cash')) return PaymentMethodType.CASH;
  if (/sslcommerz/.test(n)) return PaymentMethodType.GATEWAY;
  if (/^pos\b/.test(n)) return PaymentMethodType.CARD;
  if (/bkash|nagad|rocket|pathao pay|steadfast/.test(n))
    return PaymentMethodType.MOBILE_WALLET;
  if (/bank|brac|city|pubali|dbbl|ab bank/.test(n))
    return PaymentMethodType.BANK;
  return PaymentMethodType.OTHER;
}

async function paymentMethods({ prisma, legacy, ids, report }: ImportContext) {
  for (const m of await legacy.rows<{
    id: number;
    name: string;
    tenant_id: number | null;
    director_id: number | null;
  }>(
    'SELECT id, name, tenant_id, director_id FROM payment_methods ORDER BY id',
  )) {
    if (await ids.get('payment_methods', m.id)) continue;
    const name = text(m.name, 100)!;
    const directorId = await ids.get('users', m.director_id);
    if (m.director_id && !directorId) {
      report.problem(
        'Payment method of a director not imported',
        `${name} (user ${m.director_id})`,
      );
    }
    const branchId = await ids.get('tenants', m.tenant_id);
    // The seed's "Cash" is Laravel's "Cash".
    const row =
      (await prisma.paymentMethod.findUnique({ where: { name } })) ??
      (await prisma.paymentMethod.create({
        data: {
          name,
          type: methodType(name),
          directorId,
          branches: { create: branchId ? [{ branchId }] : [] },
        },
      }));
    await ids.set('payment_methods', m.id, row.id);
    report.count('payment methods');
    if (methodType(name) === PaymentMethodType.OTHER) {
      report.problem('Payment method type guessed as OTHER: check it', name);
    }
  }
}

async function policies({ prisma, legacy, ids, report }: ImportContext) {
  for (const w of await legacy.rows<{
    id: number;
    type: string;
    tenant_id: number | null;
    value: string | null;
  }>('SELECT id, type, tenant_id, value FROM widgets ORDER BY id')) {
    const key = text(w.type, 100);
    const body = w.value ?? '';
    if (!key || !body.trim()) continue;
    const branchId = (await ids.get('tenants', w.tenant_id)) ?? '';
    await prisma.policyText.upsert({
      where: { branchId_key: { branchId, key } },
      create: { branchId, key, title: titleFromKey(key), body },
      update: {},
    });
    report.count('policy texts');
  }
}
