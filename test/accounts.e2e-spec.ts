import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import type { RenderedMail } from '../src/infrastructure/mail/mail.constants.js';
import { MailService } from '../src/infrastructure/mail/mail.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Covers /users (accounts without an employee
// profile, directors), make-employee, giving several accounts a role, the
// set-password link check, and /me.

const ACCOUNTS = {
  superAdmin: {
    email: 'admin@salamatinnovation.com',
    password: 'Admin@123456',
  },
  manager: {
    email: 'manager@salamatinnovation.com',
    password: 'Manager@123456',
  },
};
type Who = keyof typeof ACCOUNTS;

describe('Accounts (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens = {} as Record<Who, string>;
  const ids = {
    branch: {} as Record<string, string>,
    role: {} as Record<string, string>,
    department: '',
    designation: '',
    status: '',
  };
  const sentMail: { to: string; mail: RenderedMail }[] = [];
  const tag = randomBytes(3).toString('hex');
  const emailFor = (who: string) => `e2e-${tag}-${who}@example.com`;

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const as = (who: Who) => auth(tokens[who]);
  const tokenFromMail = (to: string) => {
    const mail = sentMail.filter((m) => m.to === to).at(-1);
    return /token=([0-9a-f-]{36})/.exec(mail?.mail.text ?? '')?.[1];
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue({
        isConfigured: () => true,
        send: async (to: string, mail: RenderedMail) => {
          sentMail.push({ to, mail });
        },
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

    for (const [who, credentials] of Object.entries(ACCOUNTS) as [
      Who,
      { email: string; password: string },
    ][]) {
      const res = await http().post('/api/auth/login').send(credentials);
      expect(res.status).toBe(200);
      tokens[who] = data(res).accessToken;
    }
    for (const b of await prisma.branch.findMany()) ids.branch[b.code] = b.id;
    for (const r of await prisma.role.findMany()) ids.role[r.name] = r.id;
    ids.department = (await prisma.department.findFirstOrThrow()).id;
    ids.designation = (await prisma.designation.findFirstOrThrow()).id;
    ids.status = (await prisma.employeeStatus.findFirstOrThrow()).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { startsWith: `e2e-${tag}-` } },
    });
    await app.close();
  });

  const director = {
    id: '',
    email: '',
    token: '',
  };

  describe('a director', () => {
    it('is added without an employee profile and invited', async () => {
      director.email = emailFor('director');
      const res = await http().post('/api/users').set(as('superAdmin')).send({
        name: 'E2E Director',
        email: director.email,
        kind: 'DIRECTOR',
        title: 'Managing Director',
        roleId: ids.role['Accountant'],
      });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        kind: 'DIRECTOR',
        title: 'Managing Director',
        employeeCode: null,
        role: { name: 'Accountant' },
        branches: [],
        isActive: true,
      });
      director.id = data(res).id;
      expect(tokenFromMail(director.email)).toBeDefined();
    });

    it('is listed under /users but not under /employees', async () => {
      const users = await http()
        .get('/api/users')
        .query({ kind: 'DIRECTOR', search: director.email })
        .set(as('superAdmin'));
      expect(users.status).toBe(200);
      expect(data(users).items.map((u: { id: string }) => u.id)).toEqual([
        director.id,
      ]);
      const nonEmployees = await http()
        .get('/api/users')
        .query({ isEmployee: false, search: `e2e-${tag}` })
        .set(as('superAdmin'));
      expect(data(nonEmployees).items).toHaveLength(1);

      const employees = await http()
        .get('/api/employees')
        .query({ search: director.email })
        .set(as('superAdmin'));
      expect(data(employees).items).toEqual([]);
    });

    it('never lists the super admin', async () => {
      const res = await http()
        .get('/api/users')
        .query({ search: ACCOUNTS.superAdmin.email })
        .set(as('superAdmin'));
      expect(data(res).items).toEqual([]);
    });

    it('needs users:read, which the manager lacks', async () => {
      const res = await http().get('/api/users').set(as('manager'));
      expect(res.status).toBe(403);
    });

    it('checks the set-password link without using it up, then sets the password', async () => {
      const token = tokenFromMail(director.email)!;
      const check = await http().get(`/api/auth/set-password/${token}`);
      expect(check.status).toBe(200);
      expect(data(check)).toEqual({
        email: director.email,
        name: 'E2E Director',
      });
      // Still valid after the check.
      const set = await http()
        .post('/api/auth/reset-password')
        .send({ token, newPassword: 'Director@123456' });
      expect(set.status).toBe(200);
      const again = await http().get(`/api/auth/set-password/${token}`);
      expect(again.status).toBe(404);

      const login = await http()
        .post('/api/auth/login')
        .send({ email: director.email, password: 'Director@123456' });
      expect(login.status).toBe(200);
      director.token = data(login).accessToken;
    });

    it('rejects malformed tokens', async () => {
      const res = await http().get('/api/auth/set-password/not-a-uuid');
      expect(res.status).toBe(400);
    });
  });

  describe('your own profile', () => {
    it('shows kind, title and the default time zone', async () => {
      const res = await http().get('/api/auth/me').set(auth(director.token));
      expect(data(res)).toMatchObject({
        kind: 'DIRECTOR',
        title: 'Managing Director',
        timezone: 'Asia/Dhaka',
        timezoneIsDefault: true,
      });
    });

    it('edits your own name, phone and title', async () => {
      const res = await http()
        .patch('/api/me')
        .set(auth(director.token))
        .send({ name: 'E2E Director Renamed', phone: '+8801700000000' });
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        name: 'E2E Director Renamed',
        phone: '+8801700000000',
        title: 'Managing Director',
      });
      const cleared = await http()
        .patch('/api/me')
        .set(auth(director.token))
        .send({ title: null });
      expect(data(cleared).title).toBeNull();
    });

    it('refuses an email someone else has', async () => {
      const res = await http()
        .patch('/api/me')
        .set(auth(director.token))
        .send({ email: ACCOUNTS.manager.email });
      expect(res.status).toBe(409);
    });

    it('sets and resets the time zone', async () => {
      const set = await http()
        .patch('/api/me/timezone')
        .set(auth(director.token))
        .send({ timezone: 'Europe/London' });
      expect(set.status).toBe(200);
      expect(data(set)).toMatchObject({
        timezone: 'Europe/London',
        timezoneIsDefault: false,
      });
      const bad = await http()
        .patch('/api/me/timezone')
        .set(auth(director.token))
        .send({ timezone: 'Mars/Olympus' });
      expect(bad.status).toBe(400);
      const reset = await http()
        .patch('/api/me/timezone')
        .set(auth(director.token))
        .send({ timezone: null });
      expect(data(reset)).toMatchObject({
        timezone: 'Asia/Dhaka',
        timezoneIsDefault: true,
      });
    });

    it('lists time zones with their offsets', async () => {
      const res = await http().get('/api/timezones').set(auth(director.token));
      expect(res.status).toBe(200);
      expect(data(res)).toContainEqual({
        value: 'Asia/Dhaka',
        label: '(UTC+06:00) Asia/Dhaka',
        offset: '+06:00',
      });
    });
  });

  describe('editing accounts', () => {
    it('needs users:write, which the manager lacks', async () => {
      const res = await http()
        .patch(`/api/users/${director.id}`)
        .set(as('manager'))
        .send({ title: 'Anything' });
      expect(res.status).toBe(403);
    });

    it('changes the role, kind and branches of an account', async () => {
      const res = await http()
        .patch(`/api/users/${director.id}`)
        .set(as('superAdmin'))
        .send({
          kind: 'STAFF',
          branchIds: [ids.branch['GUL-01']],
          roleId: ids.role['Cashier'],
        });
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        kind: 'STAFF',
        role: { name: 'Cashier' },
        branches: [{ code: 'GUL-01' }],
      });
      const history = await prisma.auditLog.findMany({
        where: { entityType: 'User', entityId: director.id, action: 'UPDATED' },
      });
      expect(history.length).toBeGreaterThan(0);
    });
  });

  describe('make employee', () => {
    it('gives the account an employee profile with job history', async () => {
      const res = await http()
        .post(`/api/users/${director.id}/employee`)
        .set(as('superAdmin'))
        .send({
          gender: 'MALE',
          designationId: ids.designation,
          departmentId: ids.department,
          statusId: ids.status,
          joiningDate: '2026-03-01',
        });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        id: director.id,
        email: director.email,
        role: { name: 'Cashier' },
        salary: null,
      });
      expect(data(res).code).toMatch(/^EMP-\d{4,}$/);

      const history = await http()
        .get(`/api/employees/${director.id}/job-history`)
        .set(as('superAdmin'));
      expect(data(history).departments).toHaveLength(1);
      expect(data(history).departments[0]).toMatchObject({
        startDate: '2026-03-01',
        endDate: null,
        isCurrent: true,
      });
      expect(data(history).salaries).toEqual([]);

      const users = await http()
        .get(`/api/users/${director.id}`)
        .set(as('superAdmin'));
      expect(data(users).employeeCode).toBe(data(res).code);
    });

    it('happens only once', async () => {
      const res = await http()
        .post(`/api/users/${director.id}/employee`)
        .set(as('superAdmin'))
        .send({
          gender: 'MALE',
          designationId: ids.designation,
          departmentId: ids.department,
          statusId: ids.status,
          joiningDate: '2026-03-01',
        });
      expect(res.status).toBe(409);
    });

    it('then leaves only title and kind to /users', async () => {
      const name = await http()
        .patch(`/api/users/${director.id}`)
        .set(as('superAdmin'))
        .send({ name: 'Elsewhere' });
      expect(name.status).toBe(400);
      expect(name.body.message).toMatch(/PATCH \/employees\//);

      const title = await http()
        .patch(`/api/users/${director.id}`)
        .set(as('superAdmin'))
        .send({ title: 'Finance Lead', kind: 'DIRECTOR' });
      expect(title.status).toBe(200);
      // Recorded on the employee's history.
      const history = await http()
        .get(`/api/employees/${director.id}/history`)
        .set(as('superAdmin'));
      const fields = data(history).items.flatMap(
        (e: { changes: { field: string }[] }) => e.changes.map((c) => c.field),
      );
      expect(fields).toEqual(expect.arrayContaining(['title', 'kind']));

      const remove = await http()
        .delete(`/api/users/${director.id}`)
        .set(as('superAdmin'));
      expect(remove.status).toBe(400);
    });
  });

  describe('deleting and restoring', () => {
    let id = '';

    it('deletes an account without an employee profile', async () => {
      const created = await http()
        .post('/api/users')
        .set(as('superAdmin'))
        .send({
          name: 'E2E Investor',
          email: emailFor('investor'),
          kind: 'DIRECTOR',
          roleId: ids.role['Cashier'],
          isActive: false,
        });
      expect(created.status).toBe(201);
      id = data(created).id;
      // Inactive: no link sent.
      expect(tokenFromMail(emailFor('investor'))).toBeUndefined();

      const res = await http().delete(`/api/users/${id}`).set(as('superAdmin'));
      expect(res.status).toBe(204);
      const gone = await http().get(`/api/users/${id}`).set(as('superAdmin'));
      expect(gone.status).toBe(404);
    });

    it('keeps the email reserved, pointing at /users', async () => {
      const res = await http()
        .post('/api/users')
        .set(as('superAdmin'))
        .send({
          name: 'Again',
          email: emailFor('investor'),
          roleId: ids.role['Cashier'],
        });
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/GET \/users\?deleted=true/);
    });

    it('restores it', async () => {
      const deleted = await http()
        .get('/api/users')
        .query({ deleted: true, search: emailFor('investor') })
        .set(as('superAdmin'));
      expect(data(deleted).items.map((u: { id: string }) => u.id)).toEqual([
        id,
      ]);
      const res = await http()
        .post(`/api/users/${id}/restore`)
        .set(as('superAdmin'));
      expect(res.status).toBe(200);
      expect(data(res).isActive).toBe(true);
    });
  });

  describe('retries with an Idempotency-Key', () => {
    const key = `e2e-${tag}-create-once`;
    const body = () => ({
      name: 'E2E Retried',
      email: emailFor('retried'),
      kind: 'DIRECTOR',
      roleId: ids.role['Cashier'],
    });

    it('creates the account once and replays the result to a retry', async () => {
      const first = await http()
        .post('/api/users')
        .set(as('superAdmin'))
        .set('Idempotency-Key', key)
        .send(body());
      const retry = await http()
        .post('/api/users')
        .set(as('superAdmin'))
        .set('Idempotency-Key', key)
        .send(body());

      expect([first.status, retry.status]).toEqual([201, 201]);
      expect(data(retry).id).toBe(data(first).id);
      expect(
        await prisma.user.count({ where: { email: emailFor('retried') } }),
      ).toBe(1);
      // One invitation, not two.
      expect(sentMail.filter((m) => m.to === emailFor('retried'))).toHaveLength(
        1,
      );
    });

    it('refuses the same key for a different request', async () => {
      const res = await http()
        .post('/api/users')
        .set(as('superAdmin'))
        .set('Idempotency-Key', key)
        .send({ ...body(), name: 'Someone Else' });
      expect(res.status).toBe(422);
    });
  });

  describe('giving several accounts a role', () => {
    it('replaces their roles in one go', async () => {
      const a = await prisma.user.findUniqueOrThrow({
        where: { email: emailFor('investor') },
      });
      const res = await http()
        .post(`/api/roles/${ids.role['Inventory Clerk']}/members`)
        .set(as('superAdmin'))
        .send({ userIds: [a.id, director.id] });
      expect(res.status).toBe(200);
      expect(data(res)).toEqual({ updated: 2 });
      const roles = await prisma.user.findMany({
        where: { id: { in: [a.id, director.id] } },
        select: { roleId: true },
      });
      expect(roles.map((r) => r.roleId)).toEqual([
        ids.role['Inventory Clerk'],
        ids.role['Inventory Clerk'],
      ]);

      const again = await http()
        .post(`/api/roles/${ids.role['Inventory Clerk']}/members`)
        .set(as('superAdmin'))
        .send({ userIds: [a.id] });
      expect(data(again)).toEqual({ updated: 0 });
    });

    it('lists the accounts that could be given a role', async () => {
      const role = ids.role['Inventory Clerk'];
      const res = await http()
        .get(`/api/roles/${role}/member-candidates`)
        .query({ search: `e2e-${tag}`, limit: 100 })
        .set(as('superAdmin'));
      expect(res.status).toBe(200);
      // Both test accounts already have the role, so neither is offered.
      const offered = data(res).items.map((u: { email: string }) => u.email);
      expect(offered).not.toContain(emailFor('investor'));
      expect(offered).not.toContain(director.email);

      const other = await http()
        .get(`/api/roles/${ids.role['Cashier']}/member-candidates`)
        .query({ search: `e2e-${tag}`, limit: 100 })
        .set(as('superAdmin'));
      expect(data(other).items.map((u: { email: string }) => u.email)).toEqual(
        expect.arrayContaining([emailFor('investor'), director.email]),
      );
      // Never the super admin, nor yourself.
      const admins = await http()
        .get(`/api/roles/${ids.role['Cashier']}/member-candidates`)
        .query({ search: 'admin@salamatinnovation.com' })
        .set(as('superAdmin'));
      expect(data(admins).items).toEqual([]);

      const unknown = await http()
        .get(
          '/api/roles/00000000-0000-4000-8000-000000000000/member-candidates',
        )
        .set(as('superAdmin'));
      expect(unknown.status).toBe(404);
      const manager = await http()
        .get(`/api/roles/${role}/member-candidates`)
        .set(as('manager'));
      expect(manager.status).toBe(403);
    });

    it('is all or nothing for unknown accounts', async () => {
      const res = await http()
        .post(`/api/roles/${ids.role['Cashier']}/members`)
        .set(as('superAdmin'))
        .send({
          userIds: [director.id, '00000000-0000-4000-8000-000000000000'],
        });
      expect(res.status).toBe(404);
      const role = await prisma.user.findUniqueOrThrow({
        where: { id: director.id },
      });
      expect(role.roleId).toBe(ids.role['Inventory Clerk']);
    });

    it('needs users:write and a known role', async () => {
      const manager = await http()
        .post(`/api/roles/${ids.role['Cashier']}/members`)
        .set(as('manager'))
        .send({ userIds: [director.id] });
      expect(manager.status).toBe(403);
      const unknown = await http()
        .post('/api/roles/00000000-0000-4000-8000-000000000000/members')
        .set(as('superAdmin'))
        .send({ userIds: [director.id] });
      expect(unknown.status).toBe(404);
    });
  });
});
