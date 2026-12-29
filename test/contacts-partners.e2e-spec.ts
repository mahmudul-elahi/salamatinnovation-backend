import { randomInt } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';

// Requires the services from docker-compose.yml (Redis and MinIO) and a
// seeded database (`npm run db:seed`), geo tables included.

const ACCOUNTS = {
  admin: { email: 'admin@salamatinnovation.com', password: 'Admin@123456' },
  // No partners:write or partners:delete in any seed version.
  cashier: {
    email: 'cashier@salamatinnovation.com',
    password: 'Cashier@123456',
  },
};
type Who = keyof typeof ACCOUNTS;

const DHAKA = 1;
const MIRPUR_1 = 46; // Thana Shah Ali, postcode 1216, district Dhaka.
const GAZIPUR = 25;

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

/** A fresh Bangladeshi mobile: local form and E.164. */
function mobile() {
  const rest = String(randomInt(10_000_000, 99_999_999));
  return { local: `019${rest}`, e164: `+88019${rest}` };
}

describe('Contacts and partners (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens = {} as Record<Who, string>;
  const phones: string[] = [];
  const partnerPhones: string[] = [];

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const auth = (who: Who = 'admin') => ({
    Authorization: `Bearer ${tokens[who]}`,
  });
  const phone = () => {
    const p = mobile();
    phones.push(p.e164);
    return p;
  };
  const partnerPhone = () => {
    const p = mobile();
    partnerPhones.push(p.e164);
    return p;
  };

  async function customer(fields: Record<string, unknown> = {}) {
    const res = await http()
      .post('/api/contacts')
      .set(auth())
      .send({
        origin: 'POS',
        name: 'E2E Walk-in',
        phone: phone().local,
        ...fields,
      });
    expect(res.status).toBe(201);
    return data(res);
  }

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(RedisThrottlerStorage)
      .useValue({
        increment: async () => ({
          totalHits: 1,
          timeToExpire: 60,
          isBlocked: false,
          timeToBlockExpire: 0,
        }),
      })
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    for (const [who, credentials] of Object.entries(ACCOUNTS)) {
      const res = await http().post('/api/auth/login').send(credentials);
      expect(res.status).toBe(200);
      tokens[who as Who] = data(res).accessToken;
    }
  });

  afterAll(async () => {
    await prisma.contact.deleteMany({ where: { phone: { in: phones } } });
    await prisma.partner.deleteMany({
      where: { primaryPhone: { in: partnerPhones } },
    });
    await app.close();
  });

  describe('contacts', () => {
    it('stores the phone as E.164 and refuses the same number in another form (409)', async () => {
      const p = phone();
      const created = await customer({ phone: p.local });
      expect(created).toMatchObject({
        phone: p.e164,
        type: 'OFFLINE_CUSTOMER',
        origin: 'POS',
        roles: { customer: true, supplier: false },
      });

      const again = await http()
        .post('/api/contacts')
        .set(auth())
        .send({
          origin: 'PURCHASE',
          name: 'Someone',
          phone: `00${p.e164.slice(1)}`,
        });
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject({
        code: 'PHONE_EXISTS',
        existing: { id: created.id, phone: p.e164 },
      });

      const found = await http()
        .get(`/api/contacts/by-phone/${encodeURIComponent(p.e164.slice(1))}`)
        .set(auth());
      expect(data(found)).toMatchObject({
        status: 'matched',
        contact: { id: created.id },
      });
      const detail = await http()
        .get(`/api/contacts/${created.id}`)
        .set(auth());
      // No storefront account, so no email to verify.
      expect(data(detail).isEmailVerified).toBeNull();
      const invalid = await http()
        .get('/api/contacts/by-phone/123')
        .set(auth());
      expect(data(invalid).status).toBe('invalid');
    });

    it('adds a contact once when the create is retried with the same key', async () => {
      const body = { origin: 'POS', name: 'E2E Retry', phone: phone().local };
      const key = `e2e-${randomInt(1e9)}`;
      const first = await http()
        .post('/api/contacts')
        .set({ ...auth(), 'Idempotency-Key': key })
        .send(body);
      const retry = await http()
        .post('/api/contacts')
        .set({ ...auth(), 'Idempotency-Key': key })
        .send(body);
      expect(first.status).toBe(201);
      expect(retry.status).toBe(201);
      expect(data(retry).id).toBe(data(first).id);
    });

    it('is one contact as both customer and supplier; its type never changes', async () => {
      const created = await customer();
      const refused = await http()
        .patch(`/api/contacts/${created.id}`)
        .set(auth())
        .send({ isSupplier: true });
      expect(refused.status).toBe(400);
      expect(refused.body.message).toMatch(/businessName and address/);

      const both = await http()
        .patch(`/api/contacts/${created.id}`)
        .set(auth())
        .send({
          isSupplier: true,
          businessName: 'E2E Traders',
          address: 'Shop 4',
          areaId: MIRPUR_1,
        });
      expect(both.status).toBe(200);
      expect(data(both)).toMatchObject({
        type: 'OFFLINE_CUSTOMER',
        roles: { customer: true, supplier: true },
        district: { id: DHAKA },
        addressLine: 'Shop 4, Mirpur 1, Shah Ali, Dhaka, 1216, Bangladesh',
      });

      for (const role of ['customer', 'supplier']) {
        const list = await http()
          .get('/api/contacts')
          .query({ role, search: created.phone.slice(-8) })
          .set(auth());
        expect(data(list).items.map((c: { id: string }) => c.id)).toEqual([
          created.id,
        ]);
      }
    });

    it('needs a business name and address for a supplier, and links its branches', async () => {
      const missing = await http().post('/api/contacts').set(auth()).send({
        origin: 'PEOPLE_SUPPLIER',
        name: 'E2E Supplier',
        phone: mobile().local,
      });
      expect(missing.status).toBe(400);

      const res = await http().post('/api/contacts').set(auth()).send({
        origin: 'PEOPLE_SUPPLIER',
        name: 'E2E Supplier',
        businessName: 'E2E Wholesale',
        address: 'Road 1',
        phone: phone().local,
      });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        type: 'SUPPLIER',
        roles: { supplier: true, customer: false },
        country: { code: 'BD' },
      });

      const branch = await prisma.branch.findFirstOrThrow({
        where: { isActive: true },
      });
      const linked = await http()
        .put(`/api/contacts/${data(res).id}/branches`)
        .set(auth())
        .send({ branchIds: [branch.id] });
      expect(linked.status).toBe(200);
      expect(data(linked).branches).toEqual([
        expect.objectContaining({ id: branch.id }),
      ]);
      const serving = await http()
        .get('/api/lookups/suppliers')
        .query({ branchId: branch.id, search: 'E2E Wholesale' })
        .set(auth('cashier'));
      expect(serving.status).toBe(200);
    });

    it('refuses an area outside the given district', async () => {
      const res = await http().post('/api/contacts').set(auth()).send({
        origin: 'POS',
        name: 'E2E',
        phone: mobile().local,
        districtId: GAZIPUR,
        areaId: MIRPUR_1,
      });
      expect(res.status).toBe(400);
    });

    it('soft-deletes, lists deleted ones and restores', async () => {
      const created = await customer();
      expect(
        (await http().delete(`/api/contacts/${created.id}`).set(auth())).status,
      ).toBe(204);
      const deleted = await http()
        .get('/api/contacts')
        .query({ deleted: true, search: created.phone })
        .set(auth());
      expect(data(deleted).items).toHaveLength(1);
      expect(
        (
          await http()
            .patch(`/api/contacts/${created.id}`)
            .set(auth())
            .send({ note: 'x' })
        ).status,
      ).toBe(404);
      const restored = await http()
        .post(`/api/contacts/${created.id}/restore`)
        .set(auth());
      expect(data(restored).deletedAt).toBeNull();

      const bulk = await http()
        .post('/api/contacts/bulk-delete')
        .set(auth())
        .send({ ids: [created.id] });
      expect(data(bulk)).toEqual({ deleted: 1 });
    });

    it('keeps documents with a download link', async () => {
      const created = await customer();
      const up = await http()
        .post(`/api/contacts/${created.id}/documents`)
        .set(auth())
        .field('name', 'Price list')
        .field('kind', 'PRICE_LIST')
        .attach('file', PDF, {
          filename: 'prices.pdf',
          contentType: 'application/pdf',
        });
      expect(up.status).toBe(201);
      expect(data(up)).toMatchObject({
        name: 'Price list',
        kind: 'PRICE_LIST',
      });

      const list = await http()
        .get(`/api/contacts/${created.id}/documents`)
        .set(auth());
      expect(data(list)).toHaveLength(1);
      expect(data(list)[0].url).toEqual(expect.any(String));

      const html = await http()
        .post(`/api/contacts/${created.id}/documents`)
        .set(auth())
        .field('name', 'Bad')
        .attach('file', Buffer.from('<html><script>1</script>'), 'x.pdf');
      expect(html.status).toBe(400);

      expect(
        (
          await http()
            .delete(`/api/contacts/${created.id}/documents/${data(up).id}`)
            .set(auth())
        ).status,
      ).toBe(204);
    });

    it('sets a photo', async () => {
      const created = await customer();
      const res = await http()
        .put(`/api/contacts/${created.id}/photo`)
        .set(auth())
        .attach('file', PNG, { filename: 'me.png', contentType: 'image/png' });
      expect(res.status).toBe(200);
      expect(data(res).photoUrl).toEqual(expect.any(String));
      const removed = await http()
        .delete(`/api/contacts/${created.id}/photo`)
        .set(auth());
      expect(data(removed).photoUrl).toBeNull();
    });

    it('keeps one default address, which invoices use when the contact has none', async () => {
      const created = await customer();
      const first = await http()
        .post(`/api/contacts/${created.id}/addresses`)
        .set(auth())
        .send({ street: 'House 1', areaId: MIRPUR_1, isDefault: true });
      expect(first.status).toBe(201);
      const second = await http()
        .post(`/api/contacts/${created.id}/addresses`)
        .set(auth())
        .send({ street: 'Office 2', isDefault: true });
      expect(second.status).toBe(201);

      const list = await http()
        .get(`/api/contacts/${created.id}/addresses`)
        .set(auth());
      expect(
        data(list).map((a: { id: string; isDefault: boolean }) => [
          a.id,
          a.isDefault,
        ]),
      ).toEqual([
        [data(second).id, true],
        [data(first).id, false],
      ]);

      const detail = await http()
        .get(`/api/contacts/${created.id}`)
        .set(auth());
      expect(data(detail).invoiceAddress).toBe('Office 2');
    });

    it('shows a timeline with the profile events and a zero balance', async () => {
      const created = await customer();
      await http()
        .post(`/api/contacts/${created.id}/documents`)
        .set(auth())
        .field('name', 'Agreement')
        .attach('file', PDF, {
          filename: 'a.pdf',
          contentType: 'application/pdf',
        });

      const res = await http()
        .get(`/api/contacts/${created.id}/timeline`)
        .set(auth());
      expect(res.status).toBe(200);
      expect(data(res).items.map((i: { type: string }) => i.type)).toEqual([
        'contact.document',
        'contact.created',
      ]);
      expect(data(res).summary.due).toBe('0.0000');
      expect(data(res).sources).toContainEqual(
        expect.objectContaining({ type: 'contact' }),
      );

      const unknown = await http()
        .get(`/api/contacts/${created.id}/timeline`)
        .query({ types: 'nope' })
        .set(auth());
      expect(unknown.status).toBe(400);
    });

    it('imports new phone numbers and reports the rest', async () => {
      const existing = await customer();
      const fresh = phone();
      const supplier = phone();
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet('Contacts');
      sheet.addRow(['Name', 'Phone', 'Business Name', 'Supplier', 'Address']);
      sheet.addRow(['E2E Imported', fresh.local, null, null, null]);
      sheet.addRow(['E2E Taken', existing.phone, null, null, null]);
      sheet.addRow(['E2E Twice', fresh.e164, null, null, null]);
      sheet.addRow(['E2E Bad', '12', null, null, null]);
      sheet.addRow([
        'E2E Supplier',
        supplier.local,
        'E2E Imports Ltd',
        'yes',
        'Road 9',
      ]);
      const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

      const res = await http()
        .post('/api/contacts/import')
        .set(auth())
        .attach('file', buffer, 'contacts.xlsx');
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        total: 5,
        imported: 2,
        failedCount: 3,
      });
      expect(data(res).failures.map((f: { row: number }) => f.row)).toEqual([
        3, 4, 5,
      ]);
      expect(data(res).failureReportUrl).toEqual(expect.any(String));

      const imported = await prisma.contact.findUniqueOrThrow({
        where: { phone: supplier.e164 },
      });
      expect(imported).toMatchObject({
        origin: 'IMPORT',
        type: 'SUPPLIER',
        isSupplier: true,
        isCustomer: false,
      });

      const missing = await http()
        .post('/api/contacts/import')
        .set(auth())
        .attach('file', Buffer.from('Who,When\nA,B\n'), 'x.csv');
      expect(missing.status).toBe(422);

      const template = await http()
        .get('/api/contacts/import/template')
        .set(auth());
      expect(template.status).toBe(200);
      expect(template.headers['content-type']).toMatch(/spreadsheetml/);
      expect(template.text ?? '').not.toContain('"success"');
    });

    it('finds contacts in the lookups for any signed-in user', async () => {
      const created = await customer({ name: 'E2E Lookup Person' });
      const res = await http()
        .get('/api/lookups/customers')
        .query({ search: created.phone.slice(-8) })
        .set(auth('cashier'));
      expect(res.status).toBe(200);
      expect(data(res).items).toEqual([
        expect.objectContaining({ id: created.id, label: 'E2E Lookup Person' }),
      ]);
      const areas = await http()
        .get('/api/lookups/areas')
        .query({ districtId: DHAKA, search: 'Mirpur 1' })
        .set(auth('cashier'));
      expect(data(areas).items).toContainEqual(
        expect.objectContaining({ id: String(MIRPUR_1) }),
      );
    });
  });

  describe('partners', () => {
    async function partner(fields: Record<string, unknown> = {}) {
      const res = await http()
        .post('/api/partners')
        .set(auth())
        .send({
          type: 'DEALER',
          name: 'E2E Owner',
          businessName: 'E2E Dealer Shop',
          primaryPhone: partnerPhone().local,
          ownerNidNo: '1234567890',
          ...fields,
        });
      expect(res.status).toBe(201);
      return data(res);
    }

    it('gets a code, a history and a sealed NID', async () => {
      const created = await partner();
      expect(created).toMatchObject({
        code: expect.stringMatching(/^PT-\d+$/),
        status: 'ACTIVE',
        tier: 'STANDARD',
        ownerNidNo: '1234567890',
        history: [
          expect.objectContaining({ event: 'CREATED', toValue: 'ACTIVE' }),
        ],
      });
      const row = await prisma.partner.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(row.ownerNidNo).not.toContain('1234567890');

      const dup = await http().post('/api/partners').set(auth()).send({
        type: 'RETAILER',
        name: 'X',
        businessName: 'Y',
        primaryPhone: created.primaryPhone,
      });
      expect(dup.status).toBe(409);
    });

    it('approves an application into a type, or rejects it', async () => {
      const app1 = await partner({ type: 'APPLICATION' });
      expect(app1.status).toBe('PENDING');
      expect(
        (
          await http()
            .patch(`/api/partners/${app1.id}/status`)
            .set(auth())
            .send({ status: 'ACTIVE' })
        ).status,
      ).toBe(400);

      const approved = await http()
        .post(`/api/partners/${app1.id}/approve`)
        .set(auth())
        .send({ type: 'RETAILER', tier: 'GOLD' });
      expect(approved.status).toBe(200);
      expect(data(approved)).toMatchObject({
        type: 'RETAILER',
        status: 'ACTIVE',
        tier: 'GOLD',
      });
      expect(data(approved).history[0]).toMatchObject({
        event: 'APPROVED',
        fromValue: 'PENDING',
        toValue: 'RETAILER',
      });
      expect(
        (
          await http()
            .post(`/api/partners/${app1.id}/approve`)
            .set(auth())
            .send({ type: 'DEALER' })
        ).status,
      ).toBe(409);

      const app2 = await partner({ type: 'APPLICATION' });
      const rejected = await http()
        .post(`/api/partners/${app2.id}/reject`)
        .set(auth())
        .send({ reason: 'Outside our area' });
      expect(data(rejected)).toMatchObject({ status: 'REJECTED' });
      expect(data(rejected).history[0]).toMatchObject({
        event: 'REJECTED',
        note: 'Outside our area',
      });
    });

    it('filters dealers and counts by status and tier', async () => {
      const dealer = await partner({ tier: 'PLATINUM' });
      await partner({ type: 'FRANCHISE' });

      const dealers = await http()
        .get('/api/partners')
        .query({ type: 'DEALER', limit: 100, search: 'E2E Dealer' })
        .set(auth());
      const types = new Set(
        data(dealers).items.map((p: { type: string }) => p.type),
      );
      expect([...types]).toEqual(['DEALER']);
      expect(data(dealers).items.map((p: { id: string }) => p.id)).toContain(
        dealer.id,
      );

      const metrics = await http()
        .get('/api/partners/metrics')
        .query({ type: 'DEALER' })
        .set(auth());
      expect(metrics.status).toBe(200);
      expect(data(metrics).byTier.PLATINUM).toBeGreaterThanOrEqual(1);
      expect(data(metrics).newThisMonth).toBeGreaterThanOrEqual(1);
      expect(data(metrics).total).toBe(
        Object.values(data(metrics).byStatus as Record<string, number>).reduce(
          (a, b) => a + b,
          0,
        ),
      );
    });

    it('records tier changes and stores files by slot', async () => {
      const created = await partner();
      const tier = await http()
        .patch(`/api/partners/${created.id}`)
        .set(auth())
        .send({ tier: 'SILVER' });
      expect(data(tier).history[0]).toMatchObject({
        event: 'TIER_CHANGED',
        fromValue: 'STANDARD',
        toValue: 'SILVER',
      });

      const licence = await http()
        .put(`/api/partners/${created.id}/files/trade-license`)
        .set(auth())
        .attach('file', PDF, {
          filename: 'tl.pdf',
          contentType: 'application/pdf',
        });
      expect(licence.status).toBe(200);
      expect(data(licence).tradeLicenseUrl).toEqual(expect.any(String));
      expect(
        (
          await http()
            .put(`/api/partners/${created.id}/files/nope`)
            .set(auth())
            .attach('file', PDF, 'x.pdf')
        ).status,
      ).toBe(400);
    });

    it('needs partners permissions', async () => {
      expect(
        (
          await http()
            .post('/api/partners')
            .set(auth('cashier'))
            .send({ type: 'DEALER' })
        ).status,
      ).toBe(403);
    });
  });

  describe('frontend asks', () => {
    it('takes the district and area by name', async () => {
      const created = await customer({
        districtName: 'Dhaka District',
        areaName: '  mirpur 1 ',
      });
      expect(created).toMatchObject({
        district: expect.objectContaining({ id: DHAKA }),
        area: expect.objectContaining({ id: MIRPUR_1 }),
      });
      const bad = await http().post('/api/contacts').set(auth()).send({
        origin: 'POS',
        name: 'E2E',
        phone: mobile().local,
        districtName: 'Nowhere',
      });
      expect(bad.status).toBe(400);
    });

    it('shows the price type of a dealer with the same phone', async () => {
      const p = partnerPhone();
      const res = await http().post('/api/partners').set(auth()).send({
        type: 'DEALER',
        name: 'E2E Owner',
        businessName: 'E2E Dealer Shop',
        primaryPhone: p.local,
      });
      expect(res.status).toBe(201);
      phones.push(p.e164);
      const created = await customer({ phone: p.local });
      const one = await http().get(`/api/contacts/${created.id}`).set(auth());
      expect(data(one).priceType).toBe('DEALER');
      const list = await http()
        .get('/api/contacts')
        .query({ search: p.e164 })
        .set(auth());
      expect(data(list).items[0].priceType).toBe('DEALER');
      expect((await customer()).priceType).toBe('RETAIL');
    });

    it('sets, replaces and removes the price document', async () => {
      const created = await customer();
      const put = (name: string) =>
        http()
          .put(`/api/contacts/${created.id}/price-document`)
          .set(auth())
          .attach('file', PDF, {
            filename: name,
            contentType: 'application/pdf',
          });
      const first = await put('old.pdf');
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(data(first).priceDocument).toMatchObject({
        name: 'old.pdf',
        url: expect.any(String),
      });
      const second = await put('new.pdf');
      expect(data(second).priceDocument.name).toBe('new.pdf');
      expect(
        await prisma.contactDocument.count({
          where: { contactId: created.id, kind: 'PRICE_LIST' },
        }),
      ).toBe(1);
      const removed = await http()
        .delete(`/api/contacts/${created.id}/price-document`)
        .set(auth());
      expect(removed.status).toBe(200);
      expect(data(removed).priceDocument).toBeNull();
    });

    it('lists up to 1000 contacts but no more', async () => {
      const ok = await http()
        .get('/api/contacts')
        .query({ limit: 1000 })
        .set(auth());
      expect(ok.status).toBe(200);
      const over = await http()
        .get('/api/contacts')
        .query({ limit: 1001 })
        .set(auth());
      expect(over.status).toBe(400);
    });
  });
});
