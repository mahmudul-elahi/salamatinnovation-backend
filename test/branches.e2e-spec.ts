import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`): demo branches GUL-01, DHN-01, CTG-01; the manager is
// assigned to GUL-01 and DHN-01, the cashier to GUL-01.

const ACCOUNTS = {
  admin: { email: 'admin@salamatinnovation.com', password: 'Admin@123456' },
  manager: {
    email: 'manager@salamatinnovation.com',
    password: 'Manager@123456',
  },
  cashier: {
    email: 'cashier@salamatinnovation.com',
    password: 'Cashier@123456',
  },
  accountant: {
    email: 'accountant@salamatinnovation.com',
    password: 'Accountant@123456',
  },
};

interface LoggedIn {
  token: string;
  user: {
    id: string;
    branches: { id: string; code: string }[];
    permissions: string[];
  };
}

describe('Branches (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const as: Record<keyof typeof ACCOUNTS, LoggedIn> = {} as never;
  const branchIds: Record<string, string> = {};
  // Branches created by this run, removed afterwards.
  const runPrefix = `E2E${randomBytes(3).toString('hex').toUpperCase()}`;

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const auth = (who: keyof typeof ACCOUNTS, branchId?: string) => ({
    Authorization: `Bearer ${as[who].token}`,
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
      as[who as keyof typeof ACCOUNTS] = {
        token: data(res).accessToken,
        user: data(res).user,
      };
    }
    for (const branch of await prisma.branch.findMany()) {
      branchIds[branch.code] = branch.id;
    }
  });

  afterAll(async () => {
    // Put the cashier back on the seeded assignment, then drop this run's branches.
    await http()
      .patch(`/api/employees/${as.cashier.user.id}`)
      .set(auth('admin'))
      .send({ branchIds: [branchIds['GUL-01']] });
    await prisma.branch.deleteMany({
      where: { code: { startsWith: runPrefix } },
    });
    await app.close();
  });

  it('returns the branches each user can work in on login and profile', async () => {
    expect(as.manager.user.branches.map((b) => b.code)).toEqual([
      'DHN-01',
      'GUL-01',
    ]);
    expect(as.manager.user.permissions).not.toContain('branches:access_all');
    const me = await http().get('/api/auth/me').set(auth('cashier'));
    expect(data(me).branches.map((b: { code: string }) => b.code)).toEqual([
      'GUL-01',
    ]);

    // The super admin and branches:access_all users get every active branch.
    const active = (
      await prisma.branch.findMany({
        where: { isActive: true },
        orderBy: { code: 'asc' },
      })
    ).map((b) => b.code);
    for (const who of ['admin', 'accountant'] as const) {
      const profile = data(await http().get('/api/auth/me').set(auth(who)));
      expect(profile.permissions).toContain('branches:access_all');
      expect(profile.branches.map((b: { code: string }) => b.code)).toEqual(
        active,
      );
    }
    expect(as.admin.user.branches.length).toBe(active.length);
    expect(as.admin.user).not.toHaveProperty('allBranches');
  });

  it('accepts an assigned branch and rejects any other', async () => {
    const ok = await http()
      .get('/api/auth/me')
      .set(auth('manager', branchIds['DHN-01']));
    expect(ok.status).toBe(200);

    const denied = await http()
      .get('/api/auth/me')
      .set(auth('manager', branchIds['CTG-01']));
    expect(denied.status).toBe(403);

    const malformed = await http()
      .get('/api/auth/me')
      .set(auth('manager', 'GUL-01'));
    expect(malformed.status).toBe(400);
  });

  it('lets the super admin and branches:access_all users select any branch', async () => {
    for (const who of ['admin', 'accountant'] as const) {
      const res = await http()
        .get('/api/auth/me')
        .set(auth(who, branchIds['CTG-01']));
      expect(res.status).toBe(200);
    }
  });

  it('enforces branch permissions', async () => {
    const list = await http().get('/api/branches').set(auth('manager'));
    expect(list.status).toBe(200);
    expect(data(list).meta.total).toBeGreaterThanOrEqual(3);

    expect(
      (await http().get('/api/branches').set(auth('cashier'))).status,
    ).toBe(403);
    expect(
      (
        await http()
          .post('/api/branches')
          .set(auth('manager'))
          .send({ code: `${runPrefix}-X`, name: 'X', timezone: 'Asia/Dhaka' })
      ).status,
    ).toBe(403);
  });

  it('validates list sorting', async () => {
    const res = await http()
      .get('/api/branches?sortBy=password')
      .set(auth('admin'));
    expect(res.status).toBe(400);

    const byName = await http()
      .get('/api/branches?sortBy=name&sortOrder=asc&limit=100')
      .set(auth('admin'));
    const names = data(byName).items.map((b: { name: string }) => b.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  describe('lifecycle', () => {
    let branchId: string;
    const code = `${runPrefix}-01`;

    it('creates a branch with a normalized code', async () => {
      const res = await http()
        .post('/api/branches')
        .set(auth('admin'))
        .send({
          code: ` ${code.toLowerCase()} `,
          name: 'Test Branch',
          timezone: 'Asia/Dhaka',
        });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        code,
        isActive: true,
        // A shop unless told otherwise, with the code as its slug.
        type: 'STORE',
        slug: code.toLowerCase(),
      });
      branchId = data(res).id;
    });

    it('creates an online store with its own slug, and refuses a taken or malformed one', async () => {
      const slug = `${runPrefix.toLowerCase()}-shop`;
      const online = await http()
        .post('/api/branches')
        .set(auth('admin'))
        .send({
          code: `${runPrefix}-W`,
          name: 'Test Online Store',
          type: 'ONLINE',
          slug: ` ${slug.toUpperCase()} `,
          timezone: 'Asia/Dhaka',
        });
      expect(online.status).toBe(201);
      expect(data(online)).toMatchObject({ type: 'ONLINE', slug });

      const taken = await http()
        .post('/api/branches')
        .set(auth('admin'))
        .send({
          code: `${runPrefix}-X`,
          name: 'Same slug',
          slug,
          timezone: 'Asia/Dhaka',
        });
      expect(taken.status).toBe(409);
      for (const bad of ['two  words', 'under_score', '-dash', 'a--b']) {
        const res = await http()
          .post('/api/branches')
          .set(auth('admin'))
          .send({
            code: `${runPrefix}-Y`,
            name: 'Bad slug',
            slug: bad,
            timezone: 'Asia/Dhaka',
          });
        expect(res.status, bad).toBe(400);
      }
      const badType = await http()
        .post('/api/branches')
        .set(auth('admin'))
        .send({
          code: `${runPrefix}-Z`,
          name: 'Bad type',
          type: 'KIOSK',
          timezone: 'Asia/Dhaka',
        });
      expect(badType.status).toBe(400);
    });

    it('has a logo of its own', async () => {
      const branch = await prisma.branch.findFirstOrThrow({
        where: { code: { startsWith: runPrefix } },
      });
      const png = await sharp({
        create: { width: 60, height: 30, channels: 3, background: '#288' },
      })
        .png()
        .toBuffer();
      const path = `/api/branches/${branch.id}/logo`;
      const set = await http()
        .put(path)
        .set(auth('admin'))
        .attach('file', png, 'logo.png');
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(data(set).logoUrl).toContain('/api/public/files/');
      const denied = await http().delete(path).set(auth('cashier'));
      expect(denied.status).toBe(403);
      const removed = await http().delete(path).set(auth('admin'));
      expect(data(removed).logoUrl).toBeNull();
    });

    it('lists branches by type and status', async () => {
      const online = await http()
        .get('/api/branches')
        .query({ type: 'ONLINE', limit: 100 })
        .set(auth('admin'));
      expect(online.status).toBe(200);
      const types = data(online).items.map((b: { type: string }) => b.type);
      expect(types.length).toBeGreaterThan(0);
      expect(new Set(types)).toEqual(new Set(['ONLINE']));
      // The seeded storefronts are found by their slugs.
      const slugs = data(online).items.map((b: { slug: string }) => b.slug);
      expect(slugs).toEqual(expect.arrayContaining(['salamat', 'tekzo']));

      const inactive = await http()
        .get('/api/branches')
        .query({ isActive: false, limit: 100 })
        .set(auth('admin'));
      expect(
        data(inactive).items.every((b: { isActive: boolean }) => !b.isActive),
      ).toBe(true);
      // Totals count the filtered list, not the page.
      expect(data(inactive).meta.total).toBe(data(inactive).items.length);
    });

    it('rejects a duplicate code and an invalid time zone', async () => {
      const duplicate = await http()
        .post('/api/branches')
        .set(auth('admin'))
        .send({ code, name: 'Again', timezone: 'Asia/Dhaka' });
      expect(duplicate.status).toBe(409);

      const badZone = await http()
        .post('/api/branches')
        .set(auth('admin'))
        .send({ code: `${runPrefix}-02`, name: 'Z', timezone: 'Mars/Base' });
      expect(badZone.status).toBe(400);
    });

    it('assigns a user, who can then work in the branch', async () => {
      const res = await http()
        .patch(`/api/employees/${as.cashier.user.id}`)
        .set(auth('admin'))
        .send({ branchIds: [branchIds['GUL-01'], branchId] });
      expect(res.status).toBe(200);
      expect(data(res).branches).toHaveLength(2);

      // Takes effect immediately, on the same access token.
      const me = await http()
        .get('/api/auth/me')
        .set(auth('cashier', branchId));
      expect(me.status).toBe(200);
      expect(data(me).branches).toHaveLength(2);
    });

    it('cuts off access as soon as the branch is deactivated', async () => {
      const res = await http()
        .patch(`/api/branches/${branchId}`)
        .set(auth('admin'))
        .send({ isActive: false });
      expect(res.status).toBe(200);
      expect(data(res).isActive).toBe(false);

      expect(
        (await http().get('/api/auth/me').set(auth('cashier', branchId)))
          .status,
      ).toBe(403);
      expect(
        (await http().get('/api/auth/me').set(auth('admin', branchId))).status,
      ).toBe(403);
    });

    it('refuses to assign an inactive branch', async () => {
      const res = await http()
        .patch(`/api/employees/${as.cashier.user.id}`)
        .set(auth('admin'))
        .send({ branchIds: [branchId] });
      expect(res.status).toBe(400);
    });

    it('requires employees:write to change assignments', async () => {
      // The accountant can read employees but not edit them.
      const res = await http()
        .patch(`/api/employees/${as.cashier.user.id}`)
        .set(auth('accountant'))
        .send({ branchIds: [branchIds['GUL-01']] });
      expect(res.status).toBe(403);
    });
  });
});
