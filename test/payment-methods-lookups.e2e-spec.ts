import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { DocumentSequenceService } from '../src/modules/document-sequences/document-sequence.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`): branches GUL-01, DHN-01, CTG-01, the online stores
// salamat and tekzo; the cashier works in GUL-01 only.

const ACCOUNTS = {
  admin: { email: 'admin@salamatinnovation.com', password: 'Admin@123456' },
  cashier: {
    email: 'cashier@salamatinnovation.com',
    password: 'Cashier@123456',
  },
};

describe('Payment methods, policies, lookups, numbering (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens = {} as Record<keyof typeof ACCOUNTS, string>;
  const branchIds: Record<string, string> = {};
  const tag = `e2e-${randomBytes(3).toString('hex')}`;
  let directorId: string;

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const auth = (who: keyof typeof ACCOUNTS, branchId?: string) => ({
    Authorization: `Bearer ${tokens[who]}`,
    ...(branchId ? { 'X-Branch-Id': branchId } : {}),
  });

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
      tokens[who as keyof typeof ACCOUNTS] = data(res).accessToken;
    }
    for (const branch of await prisma.branch.findMany()) {
      branchIds[branch.code] = branch.id;
    }
    directorId = (
      await prisma.user.create({
        data: {
          email: `${tag}-director@example.com`,
          password: 'not-a-hash',
          name: `${tag} Director`,
          kind: 'DIRECTOR',
          role: { connect: { name: 'Accountant' } },
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.paymentMethod.deleteMany({
      where: { name: { startsWith: tag } },
    });
    await prisma.policyText.deleteMany({
      where: { key: { startsWith: tag } },
    });
    if (directorId) await prisma.user.delete({ where: { id: directorId } });
    await app.close();
  });

  describe('payment methods', () => {
    let bkashId: string;

    it('are created with a director and branches, Cash listed first', async () => {
      const res = await http()
        .post('/api/payment-methods')
        .set(auth('admin'))
        .send({
          name: `${tag} bKash`,
          type: 'MOBILE_WALLET',
          accountNo: '01711000000',
          directorId,
          branchIds: [branchIds['DHN-01']],
        });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        type: 'MOBILE_WALLET',
        director: { id: directorId },
        branches: [{ code: 'DHN-01' }],
        isActive: true,
        logoUrl: null,
      });
      bkashId = data(res).id;

      const list = await http()
        .get('/api/payment-methods')
        .set(auth('admin'))
        .query({ limit: 100 });
      expect(data(list).items[0].type).toBe('CASH');
    });

    it('refuse a director ID that is not a director, and a taken name', async () => {
      const cashier = await prisma.user.findUniqueOrThrow({
        where: { email: ACCOUNTS.cashier.email },
      });
      const notDirector = await http()
        .post('/api/payment-methods')
        .set(auth('admin'))
        .send({ name: `${tag} Bank`, type: 'BANK', directorId: cashier.id });
      expect(notDirector.status).toBe(400);

      const taken = await http()
        .post('/api/payment-methods')
        .set(auth('admin'))
        .send({ name: `${tag} bKash`, type: 'BANK' });
      expect(taken.status).toBe(409);
    });

    it('need payment_methods:read to list, but not to pick one at the till', async () => {
      const list = await http()
        .get('/api/payment-methods')
        .set(auth('cashier'));
      expect(list.status).toBe(403);

      const gul = await http()
        .get('/api/lookups/payment-methods')
        .set(auth('cashier', branchIds['GUL-01']));
      expect(gul.status).toBe(200);
      const names = data(gul).items.map((i: { label: string }) => i.label);
      expect(names).toContain('Cash');
      // bKash is limited to DHN-01.
      expect(names).not.toContain(`${tag} bKash`);

      const other = await http()
        .get('/api/lookups/payment-methods')
        .query({ branchId: branchIds['DHN-01'] })
        .set(auth('cashier'));
      expect(other.status).toBe(403);
    });

    it('are deactivated, edited and deleted', async () => {
      const off = await http()
        .patch(`/api/payment-methods/${bkashId}`)
        .set(auth('admin'))
        .send({ isActive: false, branchIds: [], directorId: null });
      expect(data(off)).toMatchObject({
        isActive: false,
        branches: [],
        director: null,
      });
      const gone = await http()
        .delete(`/api/payment-methods/${bkashId}`)
        .set(auth('admin'));
      expect(gone.status).toBe(204);
    });
  });

  describe('policies', () => {
    const key = `${tag}-return-policy`;

    it('have a list of keys, with which ones have a text', async () => {
      const keys = await http().get('/api/policies/keys').set(auth('admin'));
      expect(keys.status).toBe(200);
      expect(data(keys).items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ key: 'privacy-policy', isStandard: true }),
        ]),
      );
      const taken = await http()
        .put('/api/policies/keys')
        .set(auth('admin'))
        .send({ body: 'x' });
      expect(taken.status).toBe(400);
    });

    it('show a store its own text, and the shared one elsewhere', async () => {
      const shared = await http()
        .put(`/api/policies/${key}`)
        .set(auth('admin'))
        .send({ body: '<p>Shared</p>' });
      expect(shared.status).toBe(200);
      expect(data(shared)).toMatchObject({ storefront: null });

      const own = await http()
        .put(`/api/policies/${key}`)
        .set(auth('admin'))
        .send({
          body: '<p>Tekzo</p>',
          title: 'Returns',
          storefrontId: branchIds['TKZ-WEB'],
        });
      expect(data(own)).toMatchObject({
        title: 'Returns',
        storefront: { slug: 'tekzo' },
      });

      const tekzo = await http().get(
        `/api/public/storefronts/tekzo/policies/${key}`,
      );
      expect(data(tekzo).body).toBe('<p>Tekzo</p>');
      const salamat = await http().get(
        `/api/public/storefronts/salamat/policies/${key}`,
      );
      expect(data(salamat).body).toBe('<p>Shared</p>');

      const shop = await http()
        .put(`/api/policies/${key}`)
        .set(auth('admin'))
        .send({ body: 'x', storefrontId: branchIds['GUL-01'] });
      expect(shop.status).toBe(400);

      const denied = await http()
        .put(`/api/policies/${key}`)
        .set(auth('cashier'))
        .send({ body: 'x' });
      expect(denied.status).toBe(403);

      const removed = await http()
        .delete(`/api/policies/${key}`)
        .query({ storefrontId: branchIds['TKZ-WEB'] })
        .set(auth('admin'));
      expect(removed.status).toBe(204);
      const back = await http().get(
        `/api/public/storefronts/tekzo/policies/${key}`,
      );
      expect(data(back).body).toBe('<p>Shared</p>');
    });
  });

  describe('lookups', () => {
    it('list the kinds and refuse unknown kinds and parameters', async () => {
      const kinds = await http().get('/api/lookups').set(auth('cashier'));
      expect(data(kinds).items.map((k: { kind: string }) => k.kind)).toEqual(
        expect.arrayContaining([
          'branches',
          'stores',
          'warehouses',
          'online-stores',
          'employees',
          'sellers',
          'directors',
          'payment-methods',
        ]),
      );
      expect(
        (await http().get('/api/lookups/nope').set(auth('cashier'))).status,
      ).toBe(404);
      expect(
        (
          await http()
            .get('/api/lookups/directors')
            .query({ colour: 'red' })
            .set(auth('cashier'))
        ).status,
      ).toBe(400);
      expect(
        (
          await http()
            .get('/api/lookups/directors')
            .query({ limit: 500 })
            .set(auth('cashier'))
        ).status,
      ).toBe(400);
    });

    it('give areas with their thana and postcode, once each', async () => {
      const res = await http()
        .get('/api/lookups/areas')
        .query({ search: 'Gulshan', limit: 50 })
        .set(auth('admin'));
      expect(res.status).toBe(200);
      const items = data(res).items as { label: string; thana: string }[];
      expect(items.length).toBeGreaterThan(0);
      expect(items[0]).toMatchObject({
        districtId: expect.any(Number),
        thana: expect.any(String),
        postcode: expect.any(String),
      });
      expect(items.filter((i) => /^Gulshan[ -]1\b/.test(i.label))).toHaveLength(
        1,
      );
    });

    it('find an area by the full label they return', async () => {
      const { label, id } = data(
        await http()
          .get('/api/lookups/areas')
          .query({ search: '12 Tala' })
          .set(auth('admin')),
      ).items[0] as { label: string; id: string };
      expect(label).toMatch(/\(.+\)$/);
      const res = await http()
        .get('/api/lookups/areas')
        .query({ search: label })
        .set(auth('admin'));
      expect(res.status).toBe(200);
      expect((data(res).items as { id: string }[]).map((i) => i.id)).toContain(
        id,
      );
    });

    it('staff lists give up to 1000 rows a page', async () => {
      const { user } = await prisma.employee.findFirstOrThrow({
        select: { user: { select: { id: true } } },
      });
      for (const path of [
        'unrecorded-purchases',
        'sales/transactions',
        'sale-returns/transactions',
        `employees/${user.id}/history`,
        'audit-logs',
        'auth/sessions/history',
      ]) {
        const list = (limit: number) =>
          http().get(`/api/${path}`).query({ limit }).set(auth('admin'));
        expect((await list(1000)).status, path).toBe(200);
        expect((await list(1001)).status, path).toBe(400);
      }
    });

    it('limit branches and employees to the branches you work in', async () => {
      const stores = await http()
        .get('/api/lookups/stores')
        .set(auth('cashier'));
      expect(data(stores).items.map((b: { code: string }) => b.code)).toEqual([
        'GUL-01',
      ]);
      const online = await http()
        .get('/api/lookups/online-stores')
        .set(auth('cashier'));
      expect(
        data(online)
          .items.map((b: { slug: string }) => b.slug)
          .sort(),
      ).toEqual(['salamat', 'tekzo']);

      const employees = await http()
        .get('/api/lookups/employees')
        .set(auth('cashier'));
      expect(data(employees).items.length).toBeGreaterThan(0);
      expect(data(employees).items[0]).toMatchObject({
        employeeCode: expect.stringMatching(/^EMP-/),
      });
      const elsewhere = await http()
        .get('/api/lookups/employees')
        .query({ branchId: branchIds['CTG-01'] })
        .set(auth('cashier'));
      expect(elsewhere.status).toBe(403);
    });

    it('find directors by name and by id', async () => {
      const byName = await http()
        .get('/api/lookups/directors')
        .query({ search: tag })
        .set(auth('cashier'));
      expect(data(byName).items).toEqual([
        expect.objectContaining({ id: directorId, label: `${tag} Director` }),
      ]);
      const byId = await http()
        .get('/api/lookups/directors')
        .query({ ids: directorId })
        .set(auth('cashier'));
      expect(data(byId).items).toHaveLength(1);
    });
  });

  describe('document numbers', () => {
    it('are unique under 50 parallel transactions', async () => {
      const sequences = app.get(DocumentSequenceService);
      const before = await prisma.documentSequence.findUnique({
        where: { docType: 'WARRANTY_REQUEST' },
      });
      try {
        const numbers = await Promise.all(
          Array.from({ length: 50 }, () =>
            prisma.$transaction((tx) => sequences.next(tx, 'WARRANTY_REQUEST')),
          ),
        );
        const values = numbers.map((n) => n.value).sort((a, b) => a - b);
        const start = (before?.lastValue ?? 0) + 1;
        expect(values).toEqual(Array.from({ length: 50 }, (_, i) => start + i));
        expect(numbers[0].number).toMatch(/^WR-\d{6}$/);

        // A rolled-back document gives its number back.
        await prisma
          .$transaction(async (tx) => {
            await sequences.next(tx, 'WARRANTY_REQUEST');
            throw new Error('rollback');
          })
          .catch(() => undefined);
        const after = await prisma.documentSequence.findUniqueOrThrow({
          where: { docType: 'WARRANTY_REQUEST' },
        });
        expect(after.lastValue).toBe(start + 49);
      } finally {
        if (before) {
          await prisma.documentSequence.update({
            where: { docType: 'WARRANTY_REQUEST' },
            data: { lastValue: before.lastValue },
          });
        } else {
          await prisma.documentSequence.deleteMany({
            where: { docType: 'WARRANTY_REQUEST' },
          });
        }
      }
    }, 30_000);
  });
});
