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

// Requires the services from docker-compose.yml and a seeded database.

interface AuditEntry {
  entityType: string;
  entityId: string;
  entityLabel: string | null;
  action: string;
  changes: {
    field: string;
    oldValue: string | null;
    newValue: string | null;
  }[];
  actor: { id: string; name: string } | null;
  ipAddress: string | null;
  userAgent: string | null;
}

describe('Audit log (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let adminId: string;
  const sentMail: { to: string; mail: RenderedMail }[] = [];
  const tag = randomBytes(3).toString('hex');
  const createdIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const asAdmin = () => ({
    Authorization: `Bearer ${adminToken}`,
    'User-Agent': 'audit-e2e',
  });
  const entriesFor = async (entityType: string, entityId: string) =>
    data(
      await http()
        .get(`/api/audit-logs?entityType=${entityType}&entityId=${entityId}`)
        .set(asAdmin()),
    ).items as AuditEntry[];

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

    const login = await http()
      .post('/api/auth/login')
      .send({ email: 'admin@salamatinnovation.com', password: 'Admin@123456' });
    adminToken = data(login).accessToken;
    adminId = data(login).user.id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { startsWith: `e2e-${tag}-` } },
    });
    await prisma.role.deleteMany({
      where: { name: { startsWith: `E2E ${tag}` } },
    });
    await prisma.department.deleteMany({
      where: { name: { startsWith: `E2E ${tag}` } },
    });
    // The log is append-only for the app; tests clean up their own entries.
    await prisma.auditLog.deleteMany({
      where: { entityId: { in: createdIds } },
    });
    await app.close();
  });

  it('records who created, changed and deleted a role, with the changes', async () => {
    const created = await http()
      .post('/api/roles')
      .set(asAdmin())
      .send({ name: `E2E ${tag} Auditor`, permissions: ['branches:read'] });
    const roleId = data(created).id as string;
    createdIds.push(roleId);
    await http()
      .patch(`/api/roles/${roleId}`)
      .set(asAdmin())
      .send({ permissions: ['branches:read', 'roles:read'] });
    await http().delete(`/api/roles/${roleId}`).set(asAdmin());

    const entries = await entriesFor('Role', roleId);
    expect(entries.map((e) => e.action)).toEqual([
      'DELETED',
      'UPDATED',
      'CREATED',
    ]);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        entityLabel: `E2E ${tag} Auditor`,
        actor: { id: adminId },
        userAgent: 'audit-e2e',
      });
      expect(entry.ipAddress).toBeTruthy();
    }
    expect(entries[1].changes).toEqual([
      {
        field: 'permissions',
        oldValue: 'branches:read',
        newValue: 'branches:read, roles:read',
      },
    ]);
    expect(entries[2].changes).toContainEqual({
      field: 'name',
      oldValue: null,
      newValue: `E2E ${tag} Auditor`,
    });
  });

  it('finds entries by record name and by who acted', async () => {
    const byLabel = await http()
      .get('/api/audit-logs')
      .query({ search: `e2e ${tag} AUDITOR`, limit: 100 })
      .set(asAdmin());
    expect(byLabel.status).toBe(200);
    const labels = data(byLabel).items.map(
      (e: { entityLabel: string }) => e.entityLabel,
    );
    expect(labels.length).toBeGreaterThanOrEqual(3);
    expect(new Set(labels)).toEqual(new Set([`E2E ${tag} Auditor`]));

    // The actor's email finds their actions; combined with other filters.
    const byActor = await http()
      .get('/api/audit-logs')
      .query({
        search: 'admin@salamatinnovation',
        entityType: 'Role',
        action: 'DELETED',
        limit: 100,
      })
      .set(asAdmin());
    expect(
      data(byActor).items.every(
        (e: { actor: { id: string }; action: string }) =>
          e.actor?.id === adminId && e.action === 'DELETED',
      ),
    ).toBe(true);
    expect(
      data(byActor).items.some(
        (e: { entityLabel: string }) => e.entityLabel === `E2E ${tag} Auditor`,
      ),
    ).toBe(true);

    const nothing = await http()
      .get('/api/audit-logs')
      .query({ search: `no-such-thing-${tag}` })
      .set(asAdmin());
    expect(data(nothing).items).toEqual([]);
  });

  it('records department changes, including the deleted values', async () => {
    const created = await http()
      .post('/api/departments')
      .set(asAdmin())
      .send({ name: `E2E ${tag} Dept` });
    const id = data(created).id as string;
    createdIds.push(id);
    await http()
      .patch(`/api/departments/${id}`)
      .set(asAdmin())
      .send({ name: `E2E ${tag} Dept 2` });
    await http().delete(`/api/departments/${id}`).set(asAdmin());

    const [deleted, renamed] = await entriesFor('Department', id);
    expect(renamed.changes).toEqual([
      {
        field: 'name',
        oldValue: `E2E ${tag} Dept`,
        newValue: `E2E ${tag} Dept 2`,
      },
    ]);
    expect(deleted.changes).toContainEqual({
      field: 'name',
      oldValue: `E2E ${tag} Dept 2`,
      newValue: null,
    });
  });

  it('writes nothing for an edit that changes nothing', async () => {
    const created = await http()
      .post('/api/departments')
      .set(asAdmin())
      .send({ name: `E2E ${tag} Same` });
    const id = data(created).id as string;
    createdIds.push(id);
    await http()
      .patch(`/api/departments/${id}`)
      .set(asAdmin())
      .send({ name: `E2E ${tag} Same` });

    expect((await entriesFor('Department', id)).map((e) => e.action)).toEqual([
      'CREATED',
    ]);
  });

  describe('an auditor without salaries:read', () => {
    let auditorToken: string;
    let employeeId: string;

    beforeAll(async () => {
      // A role that can read the audit log, but not salaries.
      const role = data(
        await http()
          .post('/api/roles')
          .set(asAdmin())
          .send({
            name: `E2E ${tag} Log Reader`,
            permissions: ['audit_logs:read'],
          }),
      );
      createdIds.push(role.id);
      const lookups = {
        statusId: (
          await prisma.employeeStatus.findUniqueOrThrow({
            where: { code: 'PROBATION' },
          })
        ).id,
        departmentId: (await prisma.department.findFirstOrThrow()).id,
        designationId: (await prisma.designation.findFirstOrThrow()).id,
      };
      const employee = data(
        await http()
          .post('/api/employees')
          .set(asAdmin())
          .send({
            name: `E2E ${tag} Auditor`,
            email: `e2e-${tag}-auditor@example.com`,
            gender: 'OTHER',
            joiningDate: '2026-11-01',
            salary: '40000',
            roleId: role.id,
            ...lookups,
          }),
      );
      employeeId = employee.id;
      createdIds.push(employeeId);

      // Sets the password from the emailed link, which is audited too.
      const link = sentMail.find(
        (m) => m.to === `e2e-${tag}-auditor@example.com`,
      );
      const token = /token=([0-9a-f-]+)/.exec(link!.mail.text)![1];
      await http()
        .post('/api/auth/reset-password')
        .send({ token, newPassword: 'Auditor@Pass123' });
      auditorToken = data(
        await http()
          .post('/api/auth/login')
          .send({
            email: `e2e-${tag}-auditor@example.com`,
            password: 'Auditor@Pass123',
          }),
      ).accessToken;
    });

    it('sees the log but not the salary entries', async () => {
      const res = await http()
        .get(`/api/audit-logs?entityType=Employee&entityId=${employeeId}`)
        .set('Authorization', `Bearer ${auditorToken}`);
      expect(res.status).toBe(200);
      const fields = (data(res).items as AuditEntry[]).flatMap((e) =>
        e.changes.map((c) => c.field),
      );
      expect(fields).toContain('role');
      expect(fields).not.toContain('salary');

      const admin = await entriesFor('Employee', employeeId);
      expect(admin.flatMap((e) => e.changes.map((c) => c.field))).toContain(
        'salary',
      );
    });

    it('logs the password set by the employee themselves', async () => {
      const reset = (await entriesFor('User', employeeId)).find(
        (e) => e.action === 'PASSWORD_RESET',
      );
      expect(reset).toMatchObject({
        action: 'PASSWORD_RESET',
        actor: { id: employeeId, name: `E2E ${tag} Auditor` },
      });
    });
  });

  describe('sign-in and security events', () => {
    const MANAGER = {
      email: 'manager@salamatinnovation.com',
      password: 'Manager@123456',
    };
    const CHROME =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
    const IPHONE =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    let managerId: string;

    const loginFrom = async (userAgent: string, body = MANAGER) =>
      http().post('/api/auth/login').set('User-Agent', userAgent).send(body);
    /** Newest entry of an action for a user (or any user when id is null). */
    const latest = async (action: string, entityId?: string | null) => {
      const query = new URLSearchParams({ action, limit: '20' });
      if (entityId) query.set('entityId', entityId);
      return data(await http().get(`/api/audit-logs?${query}`).set(asAdmin()))
        .items as AuditEntry[];
    };
    const field = (entry: AuditEntry, name: string) =>
      entry.changes.find((c) => c.field === name);

    beforeAll(async () => {
      managerId = (
        await prisma.user.findUniqueOrThrow({ where: { email: MANAGER.email } })
      ).id;
    });

    it('records a sign-in with method, device, IP and the user as actor', async () => {
      const res = await loginFrom(CHROME);
      const sid = JSON.parse(
        Buffer.from(
          data(res).accessToken.split('.')[1],
          'base64url',
        ).toString(),
      ).sid as string;

      const [entry] = await latest('LOGIN', managerId);
      expect(entry).toMatchObject({
        entityType: 'User',
        entityLabel: MANAGER.email,
        actor: { id: managerId },
        userAgent: CHROME,
      });
      expect(entry.ipAddress).toBeTruthy();
      expect(field(entry, 'method')?.newValue).toBe('PASSWORD');
      expect(field(entry, 'device')?.newValue).toBe('Chrome on Windows');
      expect(field(entry, 'session')?.newValue).toBe(sid);
    });

    it('records refused sign-ins with the reason, also for unknown emails', async () => {
      const wrong = await loginFrom(CHROME, {
        email: MANAGER.email,
        password: 'Not-the-password1',
      });
      expect(wrong.status).toBe(401);
      const [failed] = await latest('LOGIN_FAILED', managerId);
      expect(field(failed, 'reason')?.newValue).toBe('Wrong password');
      // Nobody was signed in, so there is no actor.
      expect(failed.actor).toBeNull();

      const ghost = `e2e-${tag}-ghost@example.com`;
      await loginFrom(CHROME, { email: ghost, password: 'Whatever1!' });
      const unknown = (await latest('LOGIN_FAILED')).find(
        (e) => e.entityLabel === ghost,
      );
      expect(unknown).toMatchObject({ entityId: null });
      expect(field(unknown!, 'reason')?.newValue).toBe('Unknown email');
    });

    it('records logout, remote sign-out and log out everywhere', async () => {
      const laptop = data(await loginFrom(CHROME));
      const phone = data(await loginFrom(IPHONE));
      const phoneSid = JSON.parse(
        Buffer.from(phone.accessToken.split('.')[1], 'base64url').toString(),
      ).sid as string;

      // From the laptop, sign out the phone.
      await http()
        .delete(`/api/auth/sessions/${phoneSid}`)
        .set('Authorization', `Bearer ${laptop.accessToken}`);
      const [revoked] = await latest('SESSION_REVOKED', managerId);
      expect(field(revoked, 'device')?.oldValue).toBe('Safari on iPhone');
      expect(revoked.actor?.id).toBe(managerId);

      // Then log the laptop out with its refresh token.
      await http()
        .post('/api/auth/logout')
        .send({ refreshToken: laptop.refreshToken });
      const [logout] = await latest('LOGOUT', managerId);
      expect(field(logout, 'device')?.oldValue).toBe('Chrome on Windows');

      // Log out everywhere, on the auditor created above (no shared accounts touched).
      const auditor = data(
        await http()
          .post('/api/auth/login')
          .send({
            email: `e2e-${tag}-auditor@example.com`,
            password: 'Auditor@Pass123',
          }),
      );
      await http()
        .post('/api/auth/logout-all')
        .set('Authorization', `Bearer ${auditor.accessToken}`);
      const [all] = await latest('LOGOUT_ALL', auditor.user.id);
      expect(Number(field(all, 'sessionsEnded')?.newValue)).toBeGreaterThan(0);
    });

    it('records password reset requests and wrong codes', async () => {
      const email = `e2e-${tag}-auditor@example.com`;
      await http().post('/api/auth/forgot-password').send({ email });
      const auditorId = (
        await prisma.user.findUniqueOrThrow({ where: { email } })
      ).id;
      const [requested] = await latest('PASSWORD_RESET_REQUESTED', auditorId);
      expect(field(requested, 'result')?.newValue).toBe('Code sent');

      const sent = [...sentMail].reverse().find((m) => m.to === email)!;
      const otp = /\b(\d{6})\b/.exec(sent.mail.text)![1];
      const wrong = otp === '000000' ? '111111' : '000000';
      await http().post('/api/auth/verify-otp').send({ email, otp: wrong });
      const [failed] = await latest('PASSWORD_RESET_FAILED', auditorId);
      expect(field(failed, 'reason')?.newValue).toMatch(/^Wrong code/);
    });

    it('records requests refused for lack of permission', async () => {
      const manager = data(await loginFrom(CHROME));
      const res = await http()
        .get('/api/audit-logs')
        .set('Authorization', `Bearer ${manager.accessToken}`);
      expect(res.status).toBe(403);

      // Written right after the response; allow it a moment.
      let entry: AuditEntry | undefined;
      for (let i = 0; i < 20 && !entry; i++) {
        entry = (await latest('ACCESS_DENIED')).find(
          (e) =>
            e.actor?.id === managerId &&
            e.entityLabel === 'GET /api/audit-logs',
        );
        if (!entry) await new Promise((r) => setTimeout(r, 50));
      }
      expect(entry).toMatchObject({ entityType: 'Request', entityId: null });
      expect(field(entry!, 'reason')?.newValue).toBeTruthy();
    });
  });

  it('needs audit_logs:read', async () => {
    const manager = data(
      await http().post('/api/auth/login').send({
        email: 'manager@salamatinnovation.com',
        password: 'Manager@123456',
      }),
    );
    const res = await http()
      .get('/api/audit-logs')
      .set('Authorization', `Bearer ${manager.accessToken}`);
    expect(res.status).toBe(403);
  });

  it('validates filters', async () => {
    for (const query of [
      'entityType=Banana',
      'action=EXPLODED',
      'from=yesterday',
    ]) {
      const res = await http().get(`/api/audit-logs?${query}`).set(asAdmin());
      expect(res.status, query).toBe(400);
    }
  });
});
