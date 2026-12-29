import {
  ContactOrigin,
  ContactStatus,
  ContactType,
  DocumentType,
  Gender,
  PartnerEventType,
  PartnerStatus,
  PartnerType,
  type Prisma,
} from '@prisma/client';
import { normalizePhone } from '../../../src/common/validation/phone.js';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';
import { areaIdOf } from '../lib/areas.js';
import { raiseSequence } from '../lib/sequences.js';

interface LegacyContact {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  phone_verified_at: Date | null;
  secondary_phone: string | null;
  business_name: string | null;
  country_id: number | null;
  new_district_id: number | null;
  area_id: number | null;
  address: string | null;
  type: 'consumer' | 'supplier';
  status: string;
  online: number;
  rating: number | null;
  note: string | null;
  platform_url: string | null;
  order_channel: string | null;
  trade_license_number: string | null;
  tin_number: string | null;
  gender: string | null;
  date_of_birth: Date | null;
  total_points: number | null;
  password: string | null;
  email_verified_at: Date | null;
  last_login_at: Date | null;
  created_at: Date | null;
  deleted_at: Date | null;
}

/** Tables whose rows point at a contact: a contact any of them uses is kept. */
const REFERENCES = [
  'sales',
  'sale_returns',
  'purchases',
  'purchase_returns',
  'ledgers',
  'advance_credits',
  'orders',
  'order_confirmations',
  'telesales',
  'chat_conversations',
  'reviews',
  'point_transactions',
  'sell_device_requests',
  'customer_coupon_logs',
  'customer_addresses',
  'carts',
  'wishlists',
];

/** A phone that was never a phone: such contacts get "LEGACY-<id>". */
const placeholder = (legacyId: number) => `LEGACY-${legacyId}`;

/**
 * The phone in E.164. Foreign numbers saved without their "+" (Chinese
 * suppliers: 8618682255082) are read as international.
 */
function phoneOf(raw: string | null): {
  phone: string | null;
  guessed: boolean;
} {
  const value = text(raw);
  if (!value) return { phone: null, guessed: false };
  const direct = normalizePhone(value);
  if (direct) return { phone: direct, guessed: false };
  const digits = value.replace(/\D/g, '');
  if (digits.length >= 10 && !digits.startsWith('0')) {
    const intl = normalizePhone(`+${digits}`);
    if (intl) return { phone: intl, guessed: true };
  }
  return { phone: null, guessed: false };
}

/**
 * Laravel `contacts` (what every sale, purchase and ledger points at)
 * become contacts; the older `customers`, `suppliers` and
 * `offline_customers` tables are not used by any document and are only
 * checked. Contacts are merged by phone (the phone is unique here); deleted
 * contacts nothing points at (spam sign-ups) are left out. Storefront
 * sign-ups keep their login as a customer account (same bcrypt hash).
 */
export const contactsStep: ImportStep = {
  name: 'contacts',
  description: 'contacts, addresses, supplier shops, storefront accounts',
  async run(ctx) {
    await contacts(ctx);
    await unknownContact(ctx);
    await addresses(ctx);
    await supplierBranches(ctx);
    await accounts(ctx);
    await partners(ctx);
    await oldTables(ctx);
  },
};

/**
 * Laravel saved a few sales and purchases with no contact; the app needs
 * one on a sale. They (and their balances) go to this contact, mapped from
 * Laravel's missing contact ("null").
 */
async function unknownContact({ prisma, ids, report }: ImportContext) {
  if (await ids.get('contacts', 'null')) return;
  const row = await prisma.contact.create({
    data: {
      name: 'Unknown (old system)',
      phone: 'LEGACY-UNKNOWN',
      isCustomer: true,
      isSupplier: true,
      origin: ContactOrigin.MIGRATION,
      type: ContactType.OFFLINE_CUSTOMER,
      note: 'Documents the old system saved without a contact.',
    },
  });
  await ids.set('contacts', 'null', row.id);
  report.count('contacts (unknown, for documents without one)');
}

async function contacts({ prisma, legacy, ids, report }: ImportContext) {
  const referenced = new Set<number>();
  for (const table of REFERENCES) {
    if (!(await legacy.hasTable(table))) continue;
    for (const r of await legacy.rows<{ id: number }>(
      `SELECT DISTINCT contact_id AS id FROM \`${table}\` WHERE contact_id IS NOT NULL`,
    )) {
      referenced.add(Number(r.id));
    }
  }

  // Merged by phone: the first contact with a phone keeps it.
  const byPhone = new Map<string, string>(
    (await prisma.contact.findMany({ select: { id: true, phone: true } })).map(
      (c) => [c.phone, c.id],
    ),
  );

  const done = await ids.of('contacts');
  for await (const batch of legacy.batches<LegacyContact>('contacts')) {
    for (const c of batch) {
      if (done.has(String(c.id))) {
        report.count('contacts (already imported)');
        continue;
      }
      const used = referenced.has(c.id);
      if (c.deleted_at && !used) {
        report.count('contacts skipped (deleted, nothing points at them)');
        continue;
      }
      let { phone, guessed } = phoneOf(c.phone);
      const name = text(c.name, 255) ?? text(c.business_name, 255) ?? 'Unknown';
      if (guessed) {
        report.problem(
          'Phone read as international (added the +)',
          `${name}: ${c.phone} → ${phone}`,
        );
      }
      if (!phone) {
        if (!used && !text(c.phone)) {
          report.count('contacts skipped (no phone, nothing points at them)');
          continue;
        }
        phone = placeholder(c.id);
        report.problem(
          `Phone not usable: saved as ${'LEGACY-<id>'}, fix it on the contact`,
          `${name}: ${JSON.stringify(c.phone)}${used ? ' (has documents)' : ''}`,
        );
      }

      const isSupplier = c.type === 'supplier';
      const email = text(c.email, 100)?.toLowerCase() ?? null;
      // Laravel's app:online-customer rule: a consumer with an email is online.
      const isOnline = !isSupplier && (c.online === 1 || !!email);

      const merged = byPhone.get(phone);
      if (merged) {
        // Another Laravel contact with the same number: one contact here.
        await prisma.contact.update({
          where: { id: merged },
          data: isSupplier ? { isSupplier: true } : { isCustomer: true },
        });
        await ids.set('contacts', c.id, merged);
        report.problem(
          'Same phone as another contact: merged',
          `${name} (${phone}) into the earlier one`,
        );
        report.count('contacts merged');
        continue;
      }

      const gender = text(c.gender)?.toUpperCase();
      const secondary = phoneOf(c.secondary_phone).phone;
      const data: Prisma.ContactUncheckedCreateInput = {
        name,
        businessName: text(c.business_name, 255),
        phone,
        secondaryPhone: secondary !== phone ? secondary : null,
        email,
        isCustomer: !isSupplier,
        isSupplier,
        isOnline,
        origin: ContactOrigin.MIGRATION,
        type: isSupplier
          ? ContactType.SUPPLIER
          : isOnline
            ? ContactType.ONLINE_CUSTOMER
            : ContactType.OFFLINE_CUSTOMER,
        status:
          c.status === 'inactive'
            ? ContactStatus.INACTIVE
            : ContactStatus.ACTIVE,
        rating:
          c.rating && c.rating >= 1 && c.rating <= 5 ? Number(c.rating) : null,
        note: text(c.note, 2000),
        gender:
          gender === 'MALE'
            ? Gender.MALE
            : gender === 'FEMALE'
              ? Gender.FEMALE
              : null,
        dateOfBirth: date(c.date_of_birth),
        platformUrl: text(c.platform_url, 255),
        orderChannel: text(c.order_channel, 50),
        tradeLicenseNo: text(c.trade_license_number, 100),
        tinNo: text(c.tin_number, 50),
        address: text(c.address, 500),
        countryId: c.country_id ? Number(c.country_id) : null,
        districtId: c.new_district_id ? Number(c.new_district_id) : null,
        areaId: areaIdOf(c.area_id),
        loyaltyPoints: Math.max(0, Number(c.total_points ?? 0)),
        createdAt: date(c.created_at) ?? undefined,
        deletedAt: date(c.deleted_at),
      };
      const created = await prisma.contact.create({
        data,
        select: { id: true },
      });
      byPhone.set(phone, created.id);
      await ids.set('contacts', c.id, created.id);
      report.count(
        isSupplier ? 'contacts (suppliers)' : 'contacts (customers)',
      );
    }
  }
}

async function addresses({ prisma, legacy, ids, report }: ImportContext) {
  for (const a of await legacy.rows<{
    id: number;
    contact_id: number | null;
    new_district_id: number | null;
    area_id: number | null;
    recipient_name: string | null;
    recipient_phone: string | null;
    street: string | null;
    label: string | null;
    is_default_shipping: number;
    created_at: Date | null;
  }>(
    'SELECT * FROM customer_addresses WHERE contact_id IS NOT NULL ORDER BY id',
  )) {
    if (await ids.get('customer_addresses', a.id)) continue;
    const contactId = await ids.get('contacts', a.contact_id);
    const street = text(a.street, 500);
    if (!contactId || !street) {
      report.count('addresses skipped (no contact or street)');
      continue;
    }
    const row = await prisma.contactAddress.create({
      data: {
        contactId,
        label: text(a.label, 50),
        recipient: text(a.recipient_name, 255),
        phone: phoneOf(a.recipient_phone).phone,
        street,
        areaId: areaIdOf(a.area_id),
        districtId: a.new_district_id ? Number(a.new_district_id) : null,
        isDefault: a.is_default_shipping === 1,
        createdAt: date(a.created_at) ?? undefined,
      },
    });
    await ids.set('customer_addresses', a.id, row.id);
    report.count('contact addresses');
  }
  const old = await legacy.rows<{ n: string }>(
    'SELECT COUNT(*) n FROM customer_addresses WHERE contact_id IS NULL',
  );
  if (Number(old[0]?.n)) {
    report.problem(
      'Addresses of the old customers table: not imported',
      `${old[0]!.n} address(es) with only a customer_id`,
    );
  }
}

/**
 * The shops a supplier deals with: where its purchases and returns were
 * made. (Laravel's supplier_tenant mostly points at the old suppliers
 * table, so it is not used.)
 */
async function supplierBranches({
  prisma,
  legacy,
  ids,
  report,
}: ImportContext) {
  const pairs = await legacy.rows<{ contact_id: number; tenant_id: number }>(
    `SELECT DISTINCT contact_id, tenant_id FROM purchases WHERE contact_id IS NOT NULL
     UNION SELECT DISTINCT contact_id, tenant_id FROM purchase_returns WHERE contact_id IS NOT NULL`,
  );
  const data: { contactId: string; branchId: string }[] = [];
  for (const p of pairs) {
    const contactId = await ids.get('contacts', p.contact_id);
    const branchId = await ids.get('tenants', p.tenant_id);
    if (contactId && branchId) data.push({ contactId, branchId });
  }
  const { count } = await prisma.contactBranch.createMany({
    data,
    skipDuplicates: true,
  });
  report.count('supplier shops', count);
}

/** Storefront sign-ups: their login, same password. */
async function accounts({ prisma, legacy, ids, report }: ImportContext) {
  const rows = await legacy.rows<LegacyContact>(
    `SELECT * FROM contacts WHERE password IS NOT NULL AND password <> '' AND deleted_at IS NULL ORDER BY id`,
  );
  for (const c of rows) {
    const contactId = await ids.get('contacts', c.id);
    if (!contactId) continue;
    if (await ids.get('customer_accounts', c.id)) continue;
    const contact = await prisma.contact.findUniqueOrThrow({
      where: { id: contactId },
      select: { phone: true },
    });
    const phone = contact.phone.startsWith('+') ? contact.phone : null;
    const email = text(c.email, 100)?.toLowerCase() ?? null;
    const clash = await prisma.customerAccount.findFirst({
      where: {
        OR: [...(email ? [{ email }] : []), ...(phone ? [{ phone }] : [])],
      },
      select: { id: true },
    });
    if (clash) {
      report.problem(
        'Storefront login with the same email or phone as another: linked to it',
        `${email ?? phone}`,
      );
      await ids.set('customer_accounts', c.id, clash.id);
      continue;
    }
    const gender = text(c.gender)?.toUpperCase();
    const row = await prisma.customerAccount.create({
      data: {
        name: text(c.name, 150) ?? 'Customer',
        email,
        emailVerifiedAt: date(c.email_verified_at),
        phone,
        phoneVerifiedAt: date(c.phone_verified_at),
        gender:
          gender === 'MALE'
            ? Gender.MALE
            : gender === 'FEMALE'
              ? Gender.FEMALE
              : null,
        dateOfBirth: date(c.date_of_birth),
        passwordHash: c.password,
        isActive: c.status !== 'inactive',
        contactId,
        lastLoginAt: date(c.last_login_at),
        createdAt: date(c.created_at) ?? undefined,
      },
    });
    await ids.set('customer_accounts', c.id, row.id);
    report.count('storefront accounts');
  }
}

/** Laravel CustomerTypeEnum (partners.partner_type). */
const PARTNER_TYPES: Record<number, PartnerType> = {
  1: PartnerType.DEALER,
  2: PartnerType.RETAILER,
  3: PartnerType.B2B,
  5: PartnerType.FRANCHISE,
};

/**
 * Laravel partners: approved ones (status 4) keep their type and are
 * active; pending and rejected ones are applications. The code is
 * PT-<Laravel id>. The documents (NID, licence, logo, photo) are files, and
 * come with the media step.
 */
async function partners({ prisma, legacy, ids, report }: ImportContext) {
  if (!(await legacy.hasTable('partners'))) return;
  let top = 0;
  for (const p of await legacy.rows<{
    id: number;
    partner_type: number;
    name: string | null;
    business_name: string | null;
    primary_phone: string | null;
    secondary_phone: string | null;
    email: string | null;
    area_id: number | null;
    street_address: string | null;
    trade_license_number: string | null;
    tin_number: string | null;
    platform_url: string | null;
    status: number;
    created_at: Date | null;
  }>('SELECT * FROM partners ORDER BY id')) {
    top = Math.max(top, p.id);
    if (await ids.get('partners', p.id)) continue;
    const name = text(p.name, 255) ?? text(p.business_name, 255) ?? 'Unknown';
    const phone = phoneOf(p.primary_phone).phone;
    if (!phone) {
      report.problem(
        'Partner without a usable phone: not imported',
        `${name}: ${p.primary_phone}`,
      );
      continue;
    }
    if (await prisma.partner.findUnique({ where: { primaryPhone: phone } })) {
      report.problem(
        'Partner with the same phone as another: not imported',
        `${name} (${phone})`,
      );
      continue;
    }
    const status = Number(p.status);
    const application = status === 2 || status === 3;
    const type = application
      ? PartnerType.APPLICATION
      : PARTNER_TYPES[p.partner_type];
    if (!type) {
      report.problem(
        'Partner type unknown: not imported',
        `${name}: ${p.partner_type}`,
      );
      continue;
    }
    const partnerStatus =
      status === 2
        ? PartnerStatus.PENDING
        : status === 3
          ? PartnerStatus.REJECTED
          : status === 0
            ? PartnerStatus.INACTIVE
            : PartnerStatus.ACTIVE;
    const area = p.area_id
      ? await prisma.area.findUnique({
          where: { id: areaIdOf(p.area_id)! },
          select: { id: true, districtId: true },
        })
      : null;
    const secondary = phoneOf(p.secondary_phone).phone;
    const createdAt = date(p.created_at) ?? undefined;
    const row = await prisma.partner.create({
      data: {
        code: `PT-${String(p.id).padStart(6, '0')}`,
        type,
        status: partnerStatus,
        name,
        businessName: text(p.business_name, 255) ?? name,
        email: text(p.email, 100)?.toLowerCase() ?? null,
        primaryPhone: phone,
        secondaryPhone: secondary !== phone ? secondary : null,
        tradeLicenseNo: text(p.trade_license_number, 100),
        tinNo: text(p.tin_number, 50),
        address: text(p.street_address, 500),
        areaId: area?.id ?? null,
        districtId: area?.districtId ?? null,
        platformUrl: text(p.platform_url, 255),
        createdAt,
        events: {
          create: {
            event: PartnerEventType.CREATED,
            toValue: partnerStatus,
            createdAt,
          },
        },
      },
    });
    await ids.set('partners', p.id, row.id);
    report.count(application ? 'partner applications' : 'partners');
  }
  await raiseSequence(prisma, DocumentType.PARTNER, top);
}

/** The older contact tables: reported, so nothing is lost unnoticed. */
async function oldTables({ prisma, legacy, report }: ImportContext) {
  const phones = new Set(
    (await prisma.contact.findMany({ select: { phone: true } })).map(
      (c) => c.phone,
    ),
  );
  for (const [table, column] of [
    ['customers', 'phone'],
    ['suppliers', 'phone'],
    ['offline_customers', 'primary_phone'],
  ] as const) {
    if (!(await legacy.hasTable(table))) continue;
    const rows = await legacy.rows<{ phone: string | null }>(
      `SELECT ${column} AS phone FROM ${table}`,
    );
    const missing = rows.filter((r) => {
      const p = phoneOf(r.phone).phone;
      return p && !phones.has(p);
    }).length;
    if (missing) {
      report.problem(
        'Old contact table rows whose phone is not among the contacts (not imported)',
        `${table}: ${missing} of ${rows.length}`,
      );
    }
  }
}
