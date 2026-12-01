import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PERMISSIONS } from '../src/common/constants/permissions.constants.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`): super admin admin@..., demo roles "Store Manager",
// "Cashier", "Accountant" and their demo users.

const ACCOUNTS = {
  superAdmin: {
    email: 'admin@salamatinnovation.com',
    password: 'Admin@123456',
  },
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
type Who = keyof typeof ACCOUNTS;

describe('Roles and the super admin (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens = {} as Record<Who, string>;
  const userIds = {} as Record<Who, string>;
  const roleIds: Record<string, string> = {};
  // Roles created by this run, removed afterwards.
  const prefix = `E2E ${randomBytes(3).toString('hex')}`;

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const auth = (who: Who) => ({ Authorization: `Bearer ${tokens[who]}` });
  const me = async (who: Who) =>
    data(await http().get('/api/auth/me').set(auth(who)));
  const setRole = (who: Who, roleId: string, actor: Who = 'superAdmin') =>
    http()
      .patch(`/api/employees/${userIds[who]}`)
      .set(auth(actor))
      .send({ roleId });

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

    for (const [who, credentials] of Object.entries(ACCOUNTS) as [
      Who,
      { email: string; password: string },
    ][]) {
      const res = await http().post('/api/auth/login').send(credentials);
      expect(res.status).toBe(200);
      tokens[who] = data(res).accessToken;
      userIds[who] = data(res).user.id;
    }
    const roles = data(await http().get('/api/roles').set(auth('superAdmin')));
    for (const role of roles) roleIds[role.name] = role.id;
  });

  afterAll(async () => {
    // Back to the seeded roles, then drop this run's roles.
    await setRole('cashier', roleIds['Cashier']);
    await setRole('accountant', roleIds['Accountant']);
    await prisma.role.deleteMany({ where: { name: { startsWith: prefix } } });
    await app.close();
  });

  describe('super admin', () => {
    it('has no role and every permission', async () => {
      const profile = await me('superAdmin');
      expect(profile.role).toEqual({
        id: null,
        name: 'Super Admin',
        isSuperAdmin: true,
      });
      expect(profile.permissions).toEqual(PERMISSIONS.map((p) => p.name));
    });

    it('is the only one: other users are not super admins', async () => {
      expect((await me('manager')).role).toMatchObject({
        id: expect.any(String),
        name: 'Store Manager',
        isSuperAdmin: false,
      });
      expect(await prisma.user.count({ where: { isSuperAdmin: true } })).toBe(
        1,
      );
    });

    it('is not an employee, so cannot be given a role', async () => {
      const res = await setRole('superAdmin', roleIds['Cashier']);
      expect(res.status).toBe(404);
    });
  });

  it('lists the permission catalog for building roles', async () => {
    const res = await http().get('/api/permissions').set(auth('manager'));
    expect(res.status).toBe(200);
    expect(data(res).map((p: { name: string }) => p.name)).toEqual(
      PERMISSIONS.map((p) => p.name),
    );
  });

  it('requires roles:write to create roles', async () => {
    const res = await http()
      .post('/api/roles')
      .set(auth('manager'))
      .send({ name: `${prefix} Nope`, permissions: [] });
    expect(res.status).toBe(403);
  });

  describe('a role created at runtime', () => {
    let roleId: string;

    it('is created by the super admin', async () => {
      const res = await http()
        .post('/api/roles')
        .set(auth('superAdmin'))
        .send({
          name: `${prefix} Supervisor`,
          description: 'Created by the e2e suite',
          permissions: ['employees:read', 'branches:read'],
        });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        permissions: ['branches:read', 'employees:read'],
        userCount: 0,
      });
      roleId = data(res).id;
    });

    it('rejects a duplicate name and unknown permissions', async () => {
      const duplicate = await http()
        .post('/api/roles')
        .set(auth('superAdmin'))
        .send({ name: `${prefix} Supervisor`, permissions: [] });
      expect(duplicate.status).toBe(409);

      const unknown = await http()
        .post('/api/roles')
        .set(auth('superAdmin'))
        .send({ name: `${prefix} Odd`, permissions: ['sales:everything'] });
      expect(unknown.status).toBe(400);
    });

    it('applies to a user immediately once assigned', async () => {
      expect((await me('cashier')).permissions).toEqual([]);

      const res = await setRole('cashier', roleId);
      expect(res.status).toBe(200);
      expect(data(res).role.name).toBe(`${prefix} Supervisor`);

      // Same access token: the cached profile was dropped.
      const profile = await me('cashier');
      expect(profile.permissions).toEqual(['branches:read', 'employees:read']);
      expect(
        (await http().get('/api/branches').set(auth('cashier'))).status,
      ).toBe(200);
    });

    it('changes reach its users immediately', async () => {
      const res = await http()
        .patch(`/api/roles/${roleId}`)
        .set(auth('superAdmin'))
        .send({ permissions: ['employees:read'] });
      expect(res.status).toBe(200);

      expect((await me('cashier')).permissions).toEqual(['employees:read']);
      expect(
        (await http().get('/api/branches').set(auth('cashier'))).status,
      ).toBe(403);
    });

    it('cannot be deleted while users have it', async () => {
      const blocked = await http()
        .delete(`/api/roles/${roleId}`)
        .set(auth('superAdmin'));
      expect(blocked.status).toBe(409);

      await setRole('cashier', roleIds['Cashier']);
      const deleted = await http()
        .delete(`/api/roles/${roleId}`)
        .set(auth('superAdmin'));
      expect(deleted.status).toBe(204);
    });
  });

  describe('delegated role management', () => {
    // The accountant gets a role that may manage roles and users (but lacks
    // employees:read and branches:access_all). It must not be able to hand out,
    // or reach, more than it has.
    let delegateRoleId: string;

    beforeAll(async () => {
      const res = await http()
        .post('/api/roles')
        .set(auth('superAdmin'))
        .send({
          name: `${prefix} Delegate`,
          permissions: [
            'roles:read',
            'roles:write',
            'employees:write',
            'branches:read',
          ],
        });
      delegateRoleId = data(res).id;
      expect((await setRole('accountant', delegateRoleId)).status).toBe(200);
    });

    it('can create roles within its own permissions', async () => {
      const res = await http()
        .post('/api/roles')
        .set(auth('accountant'))
        .send({ name: `${prefix} Viewer`, permissions: ['branches:read'] });
      expect(res.status).toBe(201);
    });

    it('cannot grant permissions it lacks', async () => {
      const res = await http()
        .post('/api/roles')
        .set(auth('accountant'))
        .send({
          name: `${prefix} Escalated`,
          permissions: ['branches:access_all'],
        });
      expect(res.status).toBe(403);
    });

    it('cannot raise its own role', async () => {
      const res = await http()
        .patch(`/api/roles/${delegateRoleId}`)
        .set(auth('accountant'))
        .send({
          permissions: [
            'roles:write',
            'employees:write',
            'branches:access_all',
          ],
        });
      expect(res.status).toBe(403);
    });

    it('cannot change a user whose role is above its own', async () => {
      // The manager's role has employees:read, which the delegate lacks.
      const res = await setRole('manager', roleIds['Cashier'], 'accountant');
      expect(res.status).toBe(403);
    });
  });
});
