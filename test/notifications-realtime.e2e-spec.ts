import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { REALTIME_PATH } from '../src/infrastructure/realtime/realtime.constants.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { ACCOUNT_INVITE_EMAIL } from '../src/modules/accounts/mail/account-invite.mail.js';
import { EmailTemplatesService } from '../src/modules/email-templates/email-templates.service.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';

// Requires the services from docker-compose.yml (Redis, MinIO) and a seeded
// database (`npm run db:seed`). Sockets connect to this app on a free port.

const ACCOUNTS = {
  // Super admin: every permission.
  admin: { email: 'admin@salamatinnovation.com', password: 'Admin@123456' },
  // Store Manager: no email_templates permissions.
  manager: {
    email: 'manager@salamatinnovation.com',
    password: 'Manager@123456',
  },
};

describe('Notifications, realtime, email templates (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let origin: string;
  const tokens = {} as Record<keyof typeof ACCOUNTS, string>;
  const userIds = {} as Record<keyof typeof ACCOUNTS, string>;
  const sockets: Socket[] = [];

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const auth = (who: keyof typeof ACCOUNTS) => ({
    Authorization: `Bearer ${tokens[who]}`,
  });

  const login = async (who: keyof typeof ACCOUNTS) => {
    const res = await http().post('/api/auth/login').send(ACCOUNTS[who]);
    expect(res.status).toBe(200);
    return data(res) as { accessToken: string; refreshToken: string };
  };

  /** A socket for this token; resolves once connected, rejects on refusal. */
  const connect = (token?: string) =>
    new Promise<Socket>((resolve, reject) => {
      const socket = io(origin, {
        path: REALTIME_PATH,
        transports: ['websocket'],
        auth: token ? { token } : {},
        reconnection: false,
      });
      sockets.push(socket);
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
    });

  /** The next `event` this socket receives. */
  const next = <T>(socket: Socket, event: string, ms = 5_000) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`no ${event} within ${ms} ms`)),
        ms,
      );
      socket.once(event, (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      });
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
    await app.listen(0);
    origin = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    prisma = app.get(PrismaService);

    for (const who of Object.keys(ACCOUNTS) as (keyof typeof ACCOUNTS)[]) {
      tokens[who] = (await login(who)).accessToken;
      userIds[who] = (
        await prisma.user.findUniqueOrThrow({
          where: { email: ACCOUNTS[who].email },
        })
      ).id;
    }
    await prisma.notification.deleteMany({
      where: { userId: { in: Object.values(userIds) } },
    });
  });

  afterAll(async () => {
    for (const socket of sockets) socket.disconnect();
    await prisma.notification.deleteMany({
      where: { userId: { in: Object.values(userIds) } },
    });
    await prisma.emailTemplate.deleteMany({
      where: { key: ACCOUNT_INVITE_EMAIL.key },
    });
    await app.close();
  });

  describe('realtime connection', () => {
    it.each([
      ['no token', undefined],
      ['a bad token', 'not-a-jwt'],
    ])('refuses %s, saying why', async (_, token) => {
      const error = (await connect(token).catch((e: unknown) => e)) as Error & {
        data?: { code: string };
      };
      expect(error).toBeInstanceOf(Error);
      expect(error.data?.code).toBe('UNAUTHORIZED');
    });

    it('closes the sockets of a session that signs out', async () => {
      const session = await login('manager');
      const socket = await connect(session.accessToken);
      const closed = next<string>(socket, 'disconnect');
      expect(
        (
          await http()
            .post('/api/auth/logout')
            .send({ refreshToken: session.refreshToken })
        ).status,
      ).toBe(200);
      expect(await closed).toBe('io server disconnect');
      // And the token no longer connects.
      await expect(connect(session.accessToken)).rejects.toMatchObject({
        data: { code: 'UNAUTHORIZED' },
      });
    });
  });

  describe('notifications', () => {
    it('are stored, pushed live, listed, read and deleted by their owner only', async () => {
      const tabA = await connect(tokens.admin);
      const tabB = await connect(tokens.admin);
      const managerTab = await connect(tokens.manager);
      let managerGot = false;
      managerTab.on('notification.new', () => (managerGot = true));

      const pushed = next<{ id: string; title: string; readAt: null }>(
        tabA,
        'notification.new',
      );
      const count = await app
        .get(NotificationsService)
        .notify([userIds.admin], {
          type: 'test.hello',
          title: 'Stock count due',
          body: 'Count the Gulshan store today.',
          link: '/admin/inventory',
          data: { branchId: 'x' },
        });
      expect(count).toBe(1);
      const live = await pushed;
      expect(live).toMatchObject({ title: 'Stock count due', readAt: null });

      const list = data(
        await http().get('/api/notifications?status=unread').set(auth('admin')),
      );
      expect(list.unreadCount).toBe(1);
      expect(list.items).toEqual([
        expect.objectContaining({
          id: live.id,
          type: 'test.hello',
          link: '/admin/inventory',
          data: { branchId: 'x' },
        }),
      ]);
      expect(
        data(
          await http()
            .get('/api/notifications?search=gulshan')
            .set(auth('admin')),
        ).items,
      ).toHaveLength(1);
      expect(
        data(
          await http()
            .get('/api/notifications?search=nothing')
            .set(auth('admin')),
        ).items,
      ).toHaveLength(0);

      // Someone else's: 404.
      expect(
        (
          await http()
            .patch(`/api/notifications/${live.id}/read`)
            .set(auth('manager'))
        ).status,
      ).toBe(404);

      // Reading in one tab updates the other.
      const synced = next<{ ids: string[]; unreadCount: number }>(
        tabB,
        'notifications.read',
      );
      const read = await http()
        .patch(`/api/notifications/${live.id}/read`)
        .set(auth('admin'));
      expect(read.status).toBe(200);
      expect(data(read).readAt).not.toBeNull();
      expect(await synced).toEqual({ ids: [live.id], unreadCount: 0 });
      expect(
        data(
          await http()
            .get('/api/notifications/unread-count')
            .set(auth('admin')),
        ),
      ).toEqual({ unreadCount: 0 });

      await app.get(NotificationsService).notify([userIds.admin], {
        type: 'test.hello',
        title: 'Second',
      });
      expect(
        data(
          await http().patch('/api/notifications/read-all').set(auth('admin')),
        ),
      ).toEqual({ updated: 1 });

      expect(
        (
          await http()
            .delete(`/api/notifications/${live.id}`)
            .set(auth('admin'))
        ).status,
      ).toBe(204);
      expect(
        await prisma.notification.findUnique({ where: { id: live.id } }),
      ).toBeNull();
      expect(managerGot).toBe(false);
    });

    it('tells the requester when their document is ready', async () => {
      const socket = await connect(tokens.admin);
      const updates: { status: string }[] = [];
      socket.on('document.updated', (u: { status: string }) => updates.push(u));
      const notified = next<{ type: string; data: { documentJobId: string } }>(
        socket,
        'notification.new',
        30_000,
      );
      const res = await http()
        .post('/api/documents')
        .set(auth('admin'))
        .send({ kind: 'employees.list', format: 'csv' });
      expect(res.status).toBe(201);
      const notification = await notified;
      expect(notification).toMatchObject({
        type: 'documents.ready',
        data: { documentJobId: data(res).id },
      });
      expect(updates.at(-1)).toMatchObject({ status: 'DONE', progress: 100 });
      await http()
        .delete(`/api/documents/${data(res).id}`)
        .set(auth('admin'));
    });
  });

  describe('email templates', () => {
    const key = ACCOUNT_INVITE_EMAIL.key;

    it('lists every template the app sends, for holders of email_templates:read', async () => {
      const list = data(
        await http().get('/api/email-templates').set(auth('admin')),
      );
      expect(list.items.map((t: { key: string }) => t.key)).toEqual(
        expect.arrayContaining([
          'accounts.invite',
          'auth.password_reset_otp',
          'auth.password_changed',
          'notifications.notice',
        ]),
      );
      const auth_ = data(
        await http().get('/api/email-templates?group=auth').set(auth('admin')),
      );
      expect(
        auth_.items.every((t: { group: string }) => t.group === 'auth'),
      ).toBe(true);
      expect(
        (await http().get('/api/email-templates').set(auth('manager'))).status,
      ).toBe(403);
      expect(
        (await http().get('/api/email-templates/nope').set(auth('admin')))
          .status,
      ).toBe(404);
    });

    it('saves a custom version, uses it, and resets to the default', async () => {
      const template = data(
        await http().get(`/api/email-templates/${key}`).set(auth('admin')),
      );
      expect(template).toMatchObject({ customized: false, updatedBy: null });
      expect(template.tags).toContainEqual(
        expect.objectContaining({ name: 'setup_url', required: true }),
      );

      // Problems are refused with every reason.
      const bad = await http()
        .patch(`/api/email-templates/${key}`)
        .set(auth('admin'))
        .send({ subject: 'Hi {nme}', body: '<p onclick="x()">no link</p>' });
      expect(bad.status).toBe(400);
      expect(bad.body.code).toBe('INVALID_EMAIL_TEMPLATE');
      expect(bad.body.message).toHaveLength(3);

      const preview = data(
        await http()
          .post(`/api/email-templates/${key}/preview`)
          .set(auth('admin'))
          .send({
            body: '<p>Welcome {name}: <a href="{setup_url}">start</a></p>',
          }),
      );
      expect(preview.text).toContain('Welcome Farhana Akter: start (https://');

      const saved = await http()
        .patch(`/api/email-templates/${key}`)
        .set(auth('admin'))
        .send({
          subject: 'Your {app_name} account, {name}',
          body: '<p>Begin at <a href="{setup_url}">this link</a>.</p>',
        });
      expect(saved.status).toBe(200);
      expect(data(saved)).toMatchObject({
        customized: true,
        updatedBy: { id: userIds.admin },
        defaultSubject: ACCOUNT_INVITE_EMAIL.subject,
      });
      const mail = await app
        .get(EmailTemplatesService)
        .render(ACCOUNT_INVITE_EMAIL, {
          name: 'Rahim',
          setup_url: 'https://x.test/s?t=1',
          expires_days: 7,
        });
      expect(mail.subject).toMatch(/^Your .+ account, Rahim$/);
      expect(mail.text).toContain('Begin at this link (https://x.test/s?t=1).');

      const reset = await http()
        .post(`/api/email-templates/${key}/reset`)
        .set(auth('admin'));
      expect(data(reset)).toMatchObject({
        customized: false,
        subject: ACCOUNT_INVITE_EMAIL.subject,
      });
      const after = await app
        .get(EmailTemplatesService)
        .render(ACCOUNT_INVITE_EMAIL, {
          name: 'Rahim',
          setup_url: 'https://x.test/s?t=1',
          expires_days: 7,
        });
      expect(after.text).toContain('Set your password (https://x.test/s?t=1)');

      // Both changes are in the audit log.
      const audit = await prisma.auditLog.findMany({
        where: { entityType: 'EmailTemplate', entityLabel: key },
        orderBy: { createdAt: 'desc' },
        take: 2,
      });
      expect(audit.map((a) => a.action)).toEqual(['DELETED', 'CREATED']);
    });

    it('needs email_templates:write to change one', async () => {
      const res = await http()
        .patch(`/api/email-templates/${key}`)
        .set(auth('manager'))
        .send({ subject: 'x', body: '{setup_url}' });
      expect(res.status).toBe(403);
    });
  });
});
