import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Setting } from '@prisma/client';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';

// Requires the services from docker-compose.yml (MinIO included) and a
// seeded database (`npm run db:seed`).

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
};

/** Groups this file changes; their rows are put back afterwards. */
const GROUPS = ['company', 'branch', 'email', 'hr', 'notifications'];

describe('Settings (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let saved: Setting[];
  const tokens = {} as Record<keyof typeof ACCOUNTS, string>;
  const branchIds: Record<string, string> = {};

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const auth = (who: keyof typeof ACCOUNTS) => ({
    Authorization: `Bearer ${tokens[who]}`,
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

    saved = await prisma.setting.findMany({
      where: { group: { in: GROUPS } },
    });
    for (const [who, credentials] of Object.entries(ACCOUNTS)) {
      const res = await http().post('/api/auth/login').send(credentials);
      expect(res.status).toBe(200);
      tokens[who as keyof typeof ACCOUNTS] = data(res).accessToken;
    }
    for (const branch of await prisma.branch.findMany()) {
      branchIds[branch.code] = branch.id;
    }
  });

  afterAll(async () => {
    await prisma.setting.deleteMany({ where: { group: { in: GROUPS } } });
    if (saved.length) {
      await prisma.setting.createMany({
        data: saved.map(({ value, ...row }) => ({
          ...row,
          value: value as never,
        })),
      });
    }
    await app.close();
  });

  describe('company settings', () => {
    it('return every key with its default, to people with settings:read', async () => {
      const res = await http().get('/api/settings/company').set(auth('admin'));
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        currency: expect.any(String),
        dateFormat: expect.any(String),
        maintenanceMode: expect.any(Boolean),
      });
      expect(data(res)).toHaveProperty('logo');

      const denied = await http()
        .get('/api/settings/company')
        .set(auth('cashier'));
      expect(denied.status).toBe(403);
    });

    it('change only the keys sent, and refuse bad ones with reasons', async () => {
      const first = await http()
        .patch('/api/settings/company')
        .set(auth('admin'))
        .send({ companyName: 'E2E Company', taxRate: 7.5 });
      expect(first.status).toBe(200);

      const second = await http()
        .patch('/api/settings/company')
        .set(auth('admin'))
        .send({ primaryColor: '#123ABC' });
      expect(data(second)).toMatchObject({
        companyName: 'E2E Company',
        taxRate: 7.5,
        primaryColor: '#123abc',
      });

      const bad = await http()
        .patch('/api/settings/company')
        .set(auth('admin'))
        .send({ currency: 'taka', unknownKey: 1 });
      expect(bad.status).toBe(400);
      expect(JSON.stringify(bad.body)).toMatch(/currency/);
      expect(JSON.stringify(bad.body)).toMatch(/unknownKey/);

      const audit = await prisma.auditLog.findFirst({
        where: { entityType: 'Setting', entityLabel: 'company' },
        orderBy: { createdAt: 'desc' },
      });
      expect(audit).not.toBeNull();
    });

    it('take a logo upload, serve it publicly and remove it again', async () => {
      const png = await sharp({
        create: {
          width: 2000,
          height: 500,
          channels: 4,
          background: { r: 10, g: 170, b: 141, alpha: 1 },
        },
      })
        .png()
        .toBuffer();

      const upload = await http()
        .put('/api/settings/company/images/logo')
        .set(auth('admin'))
        .attach('file', png, 'logo.png');
      expect(upload.status).toBe(200);
      const url: string = data(upload).logo;
      expect(url).toMatch(/\/api\/public\/images\/[0-9a-f-]{36}\.webp$/);

      const image = await http().get(url.slice(url.indexOf('/api/')));
      expect(image.status).toBe(200);
      expect(image.headers['content-type']).toBe('image/webp');
      expect(image.headers['cross-origin-resource-policy']).toBe(
        'cross-origin',
      );
      const meta = await sharp(image.body as Buffer).metadata();
      expect([meta.width, meta.height]).toEqual([1024, 256]);

      const misplaced = await http()
        .patch('/api/settings/company')
        .set(auth('admin'))
        .send({ logo: 'https://example.com/logo.png' });
      expect(misplaced.status).toBe(400);

      const notImage = await http()
        .put('/api/settings/company/images/logo')
        .set(auth('admin'))
        .attach('file', Buffer.from('<html></html>'), 'logo.png');
      expect(notImage.status).toBe(400);

      const unknownSlot = await http()
        .put('/api/settings/company/images/avatar')
        .set(auth('admin'))
        .attach('file', png, 'logo.png');
      expect(unknownSlot.status).toBe(404);

      const removed = await http()
        .delete('/api/settings/company/images/logo')
        .set(auth('admin'));
      expect(data(removed).logo).toBeNull();
      const gone = await http().get(url.slice(url.indexOf('/api/')));
      expect(gone.status).toBe(404);
    });

    it('are readable without login, with a storefront’s own details', async () => {
      await http()
        .patch(`/api/branches/${branchIds['TKZ-WEB']}/settings`)
        .set(auth('admin'))
        .send({ displayName: 'Tekzo E2E', facebookLink: 'https://fb.com/t' });

      const res = await http().get('/api/public/settings?storefront=tekzo');
      expect(res.status).toBe(200);
      expect(data(res).company.companyName).toBe('E2E Company');
      expect(data(res).storefront).toMatchObject({
        slug: 'tekzo',
        displayName: 'Tekzo E2E',
        facebookLink: 'https://fb.com/t',
      });

      const shop = await http().get('/api/public/settings?storefront=gul-01');
      expect(shop.status).toBe(404);
    });
  });

  describe('branch settings', () => {
    it("fall back to the company's where the branch set nothing", async () => {
      await http()
        .patch('/api/settings/company')
        .set(auth('admin'))
        .send({ companyPhone: '01700000000' });
      const res = await http()
        .patch(`/api/branches/${branchIds['GUL-01']}/settings`)
        .set(auth('manager'))
        .send({ secondaryPhone: '01800000000' });
      expect(res.status).toBe(403); // the manager lacks settings:write

      const admin = await http()
        .patch(`/api/branches/${branchIds['GUL-01']}/settings`)
        .set(auth('admin'))
        .send({ secondaryPhone: '01800000000' });
      expect(admin.status).toBe(200);
      expect(data(admin).values).toMatchObject({
        primaryPhone: null,
        secondaryPhone: '01800000000',
      });
      expect(data(admin).effective).toMatchObject({
        displayName: 'E2E Company',
        primaryPhone: '01700000000',
        secondaryPhone: '01800000000',
      });

      const company = await http()
        .get('/api/settings/company')
        .set(auth('admin'));
      expect(data(company)).not.toHaveProperty('secondaryPhone');
    });

    it('404 for an unknown branch', async () => {
      const res = await http()
        .get('/api/branches/00000000-0000-4000-8000-000000000000/settings')
        .set(auth('admin'));
      expect(res.status).toBe(404);
    });
  });

  describe('email settings', () => {
    it('mask the password and report where mail goes', async () => {
      const res = await http()
        .patch('/api/settings/email')
        .set(auth('admin'))
        .send({
          smtpHost: '127.0.0.1',
          smtpPort: 1,
          encryption: 'none',
          smtpUsername: 'shop',
          smtpPassword: 'e2e-smtp-password',
          fromEmail: 'shop@example.com',
        });
      expect(res.status).toBe(200);
      expect(data(res).smtpPassword).toBe('••••');
      expect(JSON.stringify(res.body)).not.toContain('e2e-smtp-password');

      const stored = await prisma.setting.findFirst({
        where: { group: 'email', key: 'smtpPassword' },
      });
      expect(JSON.stringify(stored?.value)).not.toContain('e2e-smtp-password');

      const status = await http()
        .get('/api/settings/email/status')
        .set(auth('admin'));
      expect(data(status)).toEqual({ configured: true, route: 'settings' });
    });

    it('report a failing test mail at once', async () => {
      const res = await http()
        .post('/api/settings/email/test')
        .set(auth('admin'))
        .send({ to: 'someone@example.com' });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/could not be sent/);
    });

    it('send the test mail to the console when no server is set (development)', async () => {
      await http()
        .patch('/api/settings/email')
        .set(auth('admin'))
        .send({ smtpHost: null });
      const res = await http()
        .post('/api/settings/email/test')
        .set(auth('admin'))
        .send({ to: 'someone@example.com', subject: 'Hello' });
      expect(res.status).toBe(200);
      expect(['console', 'environment']).toContain(data(res).route);
    });
  });

  describe('hr and notification settings', () => {
    it('check employee statuses and keep API keys secret', async () => {
      const status = await prisma.employeeStatus.findFirstOrThrow();
      const ok = await http()
        .patch('/api/settings/hr')
        .set(auth('admin'))
        .send({
          paidLeaveStatusIds: [status.id],
          geolocationProvider: 'google',
          googleMapsApiKey: 'e2e-maps-key',
        });
      expect(ok.status).toBe(200);
      expect(data(ok)).toMatchObject({
        paidLeaveStatusIds: [status.id],
        googleMapsApiKey: '••••',
      });

      const missing = await http()
        .patch('/api/settings/hr')
        .set(auth('admin'))
        .send({ paidLeaveStatusIds: ['00000000-0000-4000-8000-000000000000'] });
      expect(missing.status).toBe(400);

      const notifications = await http()
        .patch('/api/settings/notifications')
        .set(auth('admin'))
        .send({ notifyOnPayrun: false, smsApiKey: 'e2e-sms' });
      expect(data(notifications)).toMatchObject({
        notifyOnPayrun: false,
        notifyOnBranchCreate: true,
        smsApiKey: '••••',
      });
    });
  });
});
