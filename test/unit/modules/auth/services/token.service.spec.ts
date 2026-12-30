import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { LoginMethod, SessionEndReason } from '@prisma/client';
import { FakeRedis } from '../../../../helpers/fake-redis.js';
import { makeUser } from '../../../../helpers/fixtures.js';
import { TokenService } from '../../../../../src/modules/auth/services/token.service.js';
import type { SessionService } from '../../../../../src/modules/auth/services/session.service.js';
import type { UsersService } from '../../../../../src/modules/users/users.service.js';

const ACCESS_SECRET = 'a'.repeat(40);
const REFRESH_SECRET = 'r'.repeat(40);
const CLIENT = { ipAddress: '203.0.113.7', userAgent: 'test-agent' };

/** In-memory SessionService: just enough state for the token flows. */
function fakeSessions() {
  const active = new Map<
    string,
    { userId: string; expiresAt: Date; loginMethod: LoginMethod }
  >();
  return {
    active,
    create: vi.fn(
      async (s: {
        id: string;
        userId: string;
        expiresAt: Date;
        loginMethod: LoginMethod;
      }) => {
        active.set(s.id, {
          userId: s.userId,
          expiresAt: s.expiresAt,
          loginMethod: s.loginMethod,
        });
      },
    ),
    findActive: vi.fn(async (id: string, userId: string) =>
      active.get(id)?.userId === userId ? { id } : null,
    ),
    isActive: vi.fn(
      async (id: string, userId: string) => active.get(id)?.userId === userId,
    ),
    loginMethodOf: vi.fn(
      async (id: string) => active.get(id)?.loginMethod ?? LoginMethod.PASSWORD,
    ),
    extend: vi.fn(async (id: string, expiresAt: Date) => {
      active.get(id)!.expiresAt = expiresAt;
    }),
    revoke: vi.fn(async (_userId: string, id: string) => active.delete(id)),
  };
}

describe('TokenService', () => {
  let redis: FakeRedis;
  let jwt: JwtService;
  let users: Record<string, ReturnType<typeof vi.fn>>;
  let audit: { record: ReturnType<typeof vi.fn> };
  let sessions: ReturnType<typeof fakeSessions>;
  let service: TokenService;
  const user = makeUser();

  beforeEach(() => {
    redis = new FakeRedis();
    jwt = new JwtService({
      secret: ACCESS_SECRET,
      signOptions: { expiresIn: '15m' },
    });
    sessions = fakeSessions();
    users = {
      getAuthUser: vi.fn().mockResolvedValue({ ...user, tokenVersion: 0 }),
      findById: vi.fn().mockResolvedValue(user),
      presentUser: vi.fn(async (u) => u),
    };
    audit = { record: vi.fn() };
    const config = {
      get: vi.fn(
        (key: string) =>
          ({
            JWT_REFRESH_SECRET: REFRESH_SECRET,
            JWT_REFRESH_EXPIRES_IN: '7d',
          })[key],
      ),
    };
    service = new TokenService(
      jwt,
      redis.asService(),
      users as unknown as UsersService,
      sessions as unknown as SessionService,
      audit as never,
      config as never,
    );
  });

  it('signs access and refresh tokens with different secrets and types', async () => {
    const { accessToken, refreshToken } = await service.startSession(
      user,
      LoginMethod.PASSWORD,
      CLIENT,
    );

    const access = await jwt.verifyAsync(accessToken, {
      secret: ACCESS_SECRET,
    });
    expect(access).toMatchObject({ sub: user.id, type: 'access', tv: 0 });
    expect(access.sid).toEqual(expect.any(String));

    await expect(
      jwt.verifyAsync(refreshToken, { secret: ACCESS_SECRET }),
    ).rejects.toThrow();
    const refresh = await jwt.verifyAsync(refreshToken, {
      secret: REFRESH_SECRET,
    });
    expect(refresh).toMatchObject({
      sub: user.id,
      type: 'refresh',
      sid: access.sid,
    });
  });

  it('marks two-step sessions in the access token, also after a refresh', async () => {
    const decode = (token: string) =>
      jwt.verifyAsync(token, { secret: ACCESS_SECRET });

    const password = await service.startSession(
      user,
      LoginMethod.PASSWORD,
      CLIENT,
    );
    expect((await decode(password.accessToken)).mfa).toBe(false);

    for (const method of [
      LoginMethod.PASSWORD_TOTP,
      LoginMethod.PASSWORD_RECOVERY_CODE,
      LoginMethod.PASSKEY,
    ]) {
      const session = await service.startSession(user, method, CLIENT);
      expect((await decode(session.accessToken)).mfa).toBe(true);
      const refreshed = await service.rotateRefreshToken(session.refreshToken);
      expect((await decode(refreshed.accessToken)).mfa).toBe(true);
    }
  });

  it('audits the sign-in with its method, device and session', async () => {
    const { refreshToken } = await service.startSession(
      user,
      LoginMethod.PASSKEY,
      CLIENT,
    );
    const sid = jwt.decode<{ sid: string }>(refreshToken).sid;
    expect(audit.record).toHaveBeenCalledWith({
      entityType: 'User',
      entityId: user.id,
      entityLabel: user.email,
      action: 'LOGIN',
      actorId: user.id,
      after: {
        method: LoginMethod.PASSKEY,
        // "test-agent" is no recognisable browser or app.
        device: null,
        session: sid,
      },
    });
  });

  it('accepts a replaced refresh token for 30 seconds, then no more', async () => {
    vi.useFakeTimers();
    try {
      const { refreshToken } = await service.startSession(
        user,
        LoginMethod.PASSWORD,
        CLIENT,
      );
      const rotate = (token: string) => service.rotateRefreshToken(token);
      const sid = (token: string) => jwt.decode<{ sid: string }>(token).sid;

      const answers = await Promise.all([
        rotate(refreshToken),
        rotate(refreshToken),
      ]);
      vi.advanceTimersByTime(29_000);
      answers.push(await rotate(refreshToken));
      const tokens = answers.map((a) => a.refreshToken);
      expect(new Set([refreshToken, ...tokens]).size).toBe(4);
      expect(new Set(tokens.map(sid))).toEqual(new Set([sid(refreshToken)]));

      // The last use did not make it live longer.
      vi.advanceTimersByTime(1_000);
      await expect(rotate(refreshToken)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      // Being late with it does not end the session.
      for (const token of tokens) {
        await expect(rotate(token)).resolves.toBeDefined();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives no extra time after signing out or a password change', async () => {
    const start = () =>
      service.startSession(user, LoginMethod.PASSWORD, CLIENT);
    const out = await start();
    const { refreshToken: next } = await service.rotateRefreshToken(
      out.refreshToken,
    );
    await service.revokeRefreshToken(next);
    const changed = await start();
    await service.rotateRefreshToken(changed.refreshToken);
    await expect(
      service.rotateRefreshToken(out.refreshToken),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    users.getAuthUser.mockResolvedValue({ ...user, tokenVersion: 1 });
    await expect(
      service.rotateRefreshToken(changed.refreshToken),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('gives a new refresh token each time', async () => {
    const { refreshToken } = await service.startSession(
      user,
      LoginMethod.PASSWORD,
      CLIENT,
    );

    const rotated = await service.rotateRefreshToken(refreshToken);
    expect(rotated.refreshToken).not.toBe(refreshToken);
    await expect(
      service.rotateRefreshToken(rotated.refreshToken),
    ).resolves.toBeDefined();
  });

  it('rejects an access token used as a refresh token', async () => {
    const { accessToken } = await service.startSession(
      user,
      LoginMethod.PASSWORD,
      CLIENT,
    );
    await expect(
      service.rotateRefreshToken(accessToken),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a refresh token issued before the tokenVersion was bumped', async () => {
    const { refreshToken } = await service.startSession(
      user,
      LoginMethod.PASSWORD,
      CLIENT,
    );
    users.getAuthUser.mockResolvedValue({ ...user, tokenVersion: 1 });

    await expect(
      service.rotateRefreshToken(refreshToken),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a refresh token for a user that is no longer usable', async () => {
    const { refreshToken } = await service.startSession(
      user,
      LoginMethod.PASSWORD,
      CLIENT,
    );
    users.getAuthUser.mockResolvedValue(null);

    await expect(
      service.rotateRefreshToken(refreshToken),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('records a session for the login with its expiry and client', async () => {
    const { refreshToken } = await service.startSession(
      user,
      LoginMethod.PASSKEY,
      CLIENT,
    );
    const { sid, exp } = jwt.decode<{ sid: string; exp: number }>(refreshToken);

    expect(sessions.create).toHaveBeenCalledWith({
      id: sid,
      userId: user.id,
      loginMethod: LoginMethod.PASSKEY,
      client: CLIENT,
      expiresAt: new Date(exp * 1000),
    });
  });

  it('keeps the same session across refreshes and extends it', async () => {
    const { refreshToken } = await service.startSession(
      user,
      LoginMethod.PASSWORD,
      CLIENT,
    );
    const rotated = await service.rotateRefreshToken(refreshToken);

    const before = jwt.decode<{ sid: string }>(refreshToken).sid;
    const after = jwt.decode<{ sid: string }>(rotated.refreshToken).sid;
    expect(after).toBe(before);
    expect(sessions.extend).toHaveBeenCalledWith(before, expect.any(Date));
  });

  it('rejects refreshing a session that was signed out', async () => {
    const { refreshToken } = await service.startSession(
      user,
      LoginMethod.PASSWORD,
      CLIENT,
    );
    sessions.active.clear();

    await expect(service.rotateRefreshToken(refreshToken)).rejects.toThrow(
      /signed out/,
    );
  });

  it('continues an existing session with a fresh token pair', async () => {
    const { refreshToken } = await service.startSession(
      user,
      LoginMethod.PASSWORD,
      CLIENT,
    );
    const sid = jwt.decode<{ sid: string }>(refreshToken).sid;

    const next = await service.continueSession(user, sid);
    expect(jwt.decode<{ sid: string }>(next.accessToken).sid).toBe(sid);
    expect(next.user.email).toBe(user.email);
    expect(sessions.create).toHaveBeenCalledOnce();
  });

  it('logs out the session on logout and ignores garbage tokens', async () => {
    const { refreshToken } = await service.startSession(
      user,
      LoginMethod.PASSWORD,
      CLIENT,
    );
    const sid = jwt.decode<{ sid: string }>(refreshToken).sid;

    await service.revokeRefreshToken(refreshToken);
    expect(sessions.revoke).toHaveBeenCalledWith(
      user.id,
      sid,
      SessionEndReason.LOGOUT,
    );
    expect(audit.record).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'LOGOUT',
        entityId: user.id,
        actorId: user.id,
      }),
    );
    await expect(
      service.rotateRefreshToken(refreshToken),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.revokeRefreshToken('not-a-token'),
    ).resolves.toBeUndefined();
  });

  it('rejects refresh tokens issued before sessions existed (no sid)', async () => {
    const legacy = await jwt.signAsync(
      { sub: user.id, tv: 0, jti: 'old-jti', type: 'refresh' },
      { secret: REFRESH_SECRET, expiresIn: '7d' },
    );
    await redis.set('refresh_token:old-jti', user.id, 60_000);

    await expect(service.rotateRefreshToken(legacy)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
