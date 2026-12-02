import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import type { RenderedMail } from '../src/infrastructure/mail/mail.constants.js';
import { MailService } from '../src/infrastructure/mail/mail.service.js';
import { RedisService } from '../src/infrastructure/redis/redis.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { RedisKeys } from '../src/modules/auth/auth.constants.js';
import { totpCode, totpStep } from '../src/modules/auth/utils/totp.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Covers two-step sign-in (authenticator app, recovery
// codes), the security settings that require it and time out idle
// sessions, and the administrator reset. Leaves the settings as it found
// them.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const PASSWORD = 'TwoStep@123456';

describe('Two-step sign-in (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let adminToken = '';
  /** A settings administrator who passed two-step sign-in (see beforeAll). */
  let settingsToken = '';
  const sentMail: { to: string; mail: RenderedMail }[] = [];
  const tag = randomBytes(3).toString('hex');
  const emailFor = (who: string) => `e2e-${tag}-${who}@example.com`;

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const login = (email: string, password = PASSWORD) =>
    http().post('/api/auth/login').send({ email, password });
  const subjectsFor = (email: string) =>
    sentMail.filter((m) => m.to === email).map((m) => m.mail.subject);

  /** A current code, one step ahead of `usedStep` so it is never a replay. */
  const codeAfter = (secret: string, usedStep = 0) =>
    totpCode(secret, Math.max(totpStep(), usedStep + 1));

  /** Creates an account, sets its password from the emailed link. */
  async function newAccount(
    who: string,
    roleName = 'Cashier',
  ): Promise<{ id: string; email: string }> {
    const email = emailFor(who);
    const roleId = (
      await prisma.role.findFirstOrThrow({ where: { name: roleName } })
    ).id;
    const created = await http()
      .post('/api/users')
      .set(bearer(adminToken))
      .send({ name: `E2E ${who}`, email, roleId });
    expect(created.status).toBe(201);
    const link = sentMail.filter((m) => m.to === email).at(-1)!.mail.text;
    const token = /token=([0-9a-f-]{36})/.exec(link)![1];
    const set = await http()
      .post('/api/auth/reset-password')
      .send({ token, newPassword: PASSWORD });
    expect(set.status).toBe(200);
    return { id: data(created).id, email };
  }

  const setSecurity = (body: Record<string, unknown>) =>
    http()
      .patch('/api/settings/security')
      .set(bearer(settingsToken))
      .send(body);

  /** Sets up the authenticator app; returns the secret and a two-step token. */
  async function enrol(token: string) {
    const setup = await http()
      .post('/api/auth/mfa/totp/setup')
      .set(bearer(token));
    const secret: string = data(setup).secret;
    const enabled = await http()
      .post('/api/auth/mfa/totp/enable')
      .set(bearer(token))
      .send({ code: totpCode(secret, totpStep()) });
    expect(enabled.status).toBe(200);
    return { secret, accessToken: data(enabled).accessToken as string };
  }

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
    redis = app.get(RedisService);
    adminToken = data(await login(ADMIN.email, ADMIN.password)).accessToken;

    // The seeded super admin is used by every suite, so its sign-in must stay
    // password-only; a separate settings administrator gets the app instead.
    const permissions = await prisma.permission.findMany({
      where: { name: { in: ['settings:read', 'settings:write'] } },
    });
    await prisma.role.create({
      data: {
        name: `E2E ${tag} Settings`,
        permissions: {
          create: permissions.map((p) => ({ permissionId: p.id })),
        },
      },
    });
    const settingsAdmin = await newAccount(
      'settings-admin',
      `E2E ${tag} Settings`,
    );
    settingsToken = (
      await enrol(data(await login(settingsAdmin.email)).accessToken)
    ).accessToken;
  });

  afterAll(async () => {
    await prisma.setting.deleteMany({ where: { group: 'security' } });
    await prisma.user.deleteMany({
      where: { email: { startsWith: `e2e-${tag}-` } },
    });
    await prisma.role.deleteMany({ where: { name: `E2E ${tag} Settings` } });
    await app.close();
  });

  describe('security settings', () => {
    it('start with two-step sign-in optional and no idle timeout', async () => {
      await prisma.setting.deleteMany({ where: { group: 'security' } });
      const res = await http()
        .get('/api/settings/security')
        .set(bearer(adminToken));
      expect(res.status).toBe(200);
      expect(data(res)).toEqual({
        mfaRequired: false,
        sessionIdleTimeoutMinutes: null,
      });
    });

    it('can only be made to require two-step sign-in from a session that passed it', async () => {
      const res = await http()
        .patch('/api/settings/security')
        .set(bearer(adminToken))
        .send({ mfaRequired: true });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/for yourself first/);
    });

    it('refuse values out of range, and need settings:write', async () => {
      expect((await setSecurity({ sessionIdleTimeoutMinutes: 2 })).status).toBe(
        400,
      );
      expect((await setSecurity({ mfaRequired: 'yes' })).status).toBe(400);
      const cashier = await newAccount('settings');
      const token = data(await login(cashier.email)).accessToken;
      const res = await http()
        .patch('/api/settings/security')
        .set(bearer(token))
        .send({ mfaRequired: true });
      expect(res.status).toBe(403);
    });
  });

  describe('with an authenticator app', () => {
    let account: { id: string; email: string };
    let secret = '';
    let lastStep = 0;
    let recoveryCodes: string[] = [];

    it('is set up by scanning a secret and confirming a code', async () => {
      account = await newAccount('app');
      const token = data(await login(account.email)).accessToken;

      const setup = await http()
        .post('/api/auth/mfa/totp/setup')
        .set(bearer(token));
      expect(setup.status).toBe(200);
      secret = data(setup).secret;
      expect(data(setup).otpauthUrl).toMatch(/^otpauth:\/\/totp\//);

      const wrong = await http()
        .post('/api/auth/mfa/totp/enable')
        .set(bearer(token))
        .send({ code: '000000' });
      expect(wrong.status).toBe(400);

      lastStep = totpStep();
      const enabled = await http()
        .post('/api/auth/mfa/totp/enable')
        .set(bearer(token))
        .send({ code: totpCode(secret, lastStep) });
      expect(enabled.status).toBe(200);
      recoveryCodes = data(enabled).recoveryCodes;
      expect(recoveryCodes).toHaveLength(10);
      expect(data(enabled).accessToken).toEqual(expect.any(String));

      const status = await http()
        .get('/api/auth/mfa')
        .set(bearer(data(enabled).accessToken));
      expect(data(status)).toMatchObject({
        totpEnabled: true,
        recoveryCodesLeft: 10,
        sessionVerified: true,
      });
      expect(subjectsFor(account.email)).toContain('Two-step sign-in is on');

      // The secret is stored encrypted, never as typed into the app.
      const row = await prisma.user.findUniqueOrThrow({
        where: { id: account.id },
      });
      expect(row.totpSecret).toMatch(/^v1\./);
      expect(row.totpSecret).not.toContain(secret);
    });

    it('turns the password into the first of two steps', async () => {
      const first = await login(account.email);
      expect(first.status).toBe(200);
      expect(data(first)).toMatchObject({ mfaRequired: true });
      expect(data(first).accessToken).toBeUndefined();

      const wrong = await http()
        .post('/api/auth/mfa/verify')
        .send({ mfaToken: data(first).mfaToken, code: '000000' });
      expect(wrong.status).toBe(401);

      const code = codeAfter(secret, lastStep);
      lastStep = Math.max(totpStep(), lastStep + 1);
      const ok = await http()
        .post('/api/auth/mfa/verify')
        .send({ mfaToken: data(first).mfaToken, code });
      expect(ok.status).toBe(200);
      expect(data(ok).accessToken).toEqual(expect.any(String));

      // The challenge is used up, and the same code can't sign in again.
      const reused = await http()
        .post('/api/auth/mfa/verify')
        .send({ mfaToken: data(first).mfaToken, code });
      expect(reused.status).toBe(401);
      const again = await login(account.email);
      const replay = await http()
        .post('/api/auth/mfa/verify')
        .send({ mfaToken: data(again).mfaToken, code });
      expect(replay.status).toBe(401);
    });

    it('takes each recovery code once', async () => {
      const first = await login(account.email);
      const ok = await http()
        .post('/api/auth/mfa/verify')
        .send({
          mfaToken: data(first).mfaToken,
          recoveryCode: recoveryCodes[0].toUpperCase(),
        });
      expect(ok.status).toBe(200);

      const second = await login(account.email);
      const reused = await http()
        .post('/api/auth/mfa/verify')
        .send({
          mfaToken: data(second).mfaToken,
          recoveryCode: recoveryCodes[0],
        });
      expect(reused.status).toBe(401);
    });

    it('stops a second step after five wrong codes', async () => {
      const first = await login(account.email);
      for (let i = 0; i < 5; i++) {
        await http()
          .post('/api/auth/mfa/verify')
          .send({ mfaToken: data(first).mfaToken, code: '000000' });
      }
      const sixth = await http()
        .post('/api/auth/mfa/verify')
        .send({
          mfaToken: data(first).mfaToken,
          code: codeAfter(secret, lastStep),
        });
      expect(sixth.status).toBe(401);
      expect(sixth.body.message).toMatch(/Too many|expired/);
    });

    it('is reset by an administrator, which signs the person out everywhere', async () => {
      // A recovery code: app codes can't repeat, and one 30-second step
      // allows only so many sign-ins.
      const first = await login(account.email);
      const signedIn = await http()
        .post('/api/auth/mfa/verify')
        .send({
          mfaToken: data(first).mfaToken,
          recoveryCode: recoveryCodes[1],
        });
      expect(signedIn.status).toBe(200);
      const session = data(signedIn);

      const reset = await http()
        .post(`/api/users/${account.id}/mfa/reset`)
        .set(bearer(adminToken));
      expect(reset.status).toBe(204);
      const after = await http()
        .get('/api/auth/me')
        .set(bearer(session.accessToken));
      expect(after.status).toBe(401);
      expect(subjectsFor(account.email)).toContain(
        'Your two-step sign-in was reset',
      );

      // Back to the password alone.
      const login2 = await login(account.email);
      expect(data(login2).accessToken).toEqual(expect.any(String));
    });
  });

  describe('when the organisation requires it', () => {
    let account: { id: string; email: string };
    let token = '';

    beforeAll(async () => {
      account = await newAccount('required');
      expect((await setSecurity({ mfaRequired: true })).status).toBe(200);
    });

    afterAll(async () => {
      await setSecurity({ mfaRequired: false });
    });

    it('lets a password-only session do nothing but set it up', async () => {
      token = data(await login(account.email)).accessToken;

      const blocked = await http().get('/api/auth/sessions').set(bearer(token));
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('MFA_ENROLLMENT_REQUIRED');

      const me = await http().get('/api/auth/me').set(bearer(token));
      expect(me.status).toBe(200);
      const status = await http().get('/api/auth/mfa').set(bearer(token));
      expect(data(status)).toMatchObject({
        required: true,
        sessionVerified: false,
      });
    });

    it('opens up once the app is set up, and cannot be turned off', async () => {
      const setup = await http()
        .post('/api/auth/mfa/totp/setup')
        .set(bearer(token));
      const secret = data(setup).secret;
      const step = totpStep();
      const enabled = await http()
        .post('/api/auth/mfa/totp/enable')
        .set(bearer(token))
        .send({ code: totpCode(secret, step) });
      expect(enabled.status).toBe(200);
      const verified = data(enabled).accessToken;

      const sessions = await http()
        .get('/api/auth/sessions')
        .set(bearer(verified));
      expect(sessions.status).toBe(200);

      const off = await http()
        .post('/api/auth/mfa/totp/disable')
        .set(bearer(verified))
        .send({ code: totpCode(secret, step + 1) });
      expect(off.status).toBe(403);
    });
  });

  describe('idle timeout', () => {
    afterAll(async () => {
      await setSecurity({ sessionIdleTimeoutMinutes: null });
    });

    it('signs out a session with no request for longer than the timeout', async () => {
      const account = await newAccount('idle');
      const session = data(await login(account.email));
      expect(
        (await http().get('/api/auth/me').set(bearer(session.accessToken)))
          .status,
      ).toBe(200);

      expect((await setSecurity({ sessionIdleTimeoutMinutes: 5 })).status).toBe(
        200,
      );
      // Ten minutes of silence, and no cached "still active" answer.
      const [row] = await prisma.session.findMany({
        where: { userId: account.id },
      });
      await prisma.session.update({
        where: { id: row.id },
        data: { lastActiveAt: new Date(Date.now() - 10 * 60_000) },
      });
      await redis.del(RedisKeys.sessionState(row.id));

      const res = await http()
        .get('/api/auth/me')
        .set(bearer(session.accessToken));
      expect(res.status).toBe(401);
      const ended = await prisma.session.findUniqueOrThrow({
        where: { id: row.id },
      });
      expect(ended.revokedReason).toBe('IDLE_TIMEOUT');
      // The refresh token cannot bring it back either.
      const refresh = await http()
        .post('/api/auth/refresh')
        .send({ refreshToken: session.refreshToken });
      expect(refresh.status).toBe(401);
    });
  });

  it('emails a notice when a password is changed', async () => {
    const account = await newAccount('notice');
    const token = data(await login(account.email)).accessToken;
    const res = await http()
      .post('/api/auth/change-password')
      .set(bearer(token))
      .send({ currentPassword: PASSWORD, newPassword: 'Changed@123456' });
    expect(res.status).toBe(200);
    expect(subjectsFor(account.email)).toContain('Your password was changed');
    // Setting the first password from the invitation sent no such notice.
    expect(subjectsFor(account.email)).not.toContain('Your password was reset');
  });
});
