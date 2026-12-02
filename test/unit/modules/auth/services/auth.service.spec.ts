import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { hash } from '@node-rs/bcrypt';
import { AuditAction, LoginMethod, SessionEndReason } from '@prisma/client';
import { AuthService } from '../../../../../src/modules/auth/services/auth.service.js';
import type { RequestUser } from '../../../../../src/common/types/authenticated-user.js';
import { makeUser } from '../../../../helpers/fixtures.js';

const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const CLIENT = { ipAddress: '203.0.113.7', userAgent: CHROME };

const requestUser = (): RequestUser => ({
  id: 'user-1',
  email: 'jane@example.com',
  name: 'Jane Doe',
  isSuperAdmin: false,
  role: { id: 'role-1', name: 'Store Manager' },
  permissions: [],
  branches: [],
  sessionId: 'session-1',
  mfa: false,
});

describe('AuthService', () => {
  let users: Record<string, ReturnType<typeof vi.fn>>;
  let tokens: Record<string, ReturnType<typeof vi.fn>>;
  let sessions: Record<string, ReturnType<typeof vi.fn>>;
  let audit: { record: ReturnType<typeof vi.fn> };
  let service: AuthService;

  beforeEach(async () => {
    const password = await hash('Right@123', { cost: 4 });
    users = {
      findWithPermissionsByEmail: vi
        .fn()
        .mockResolvedValue(makeUser({ password })),
      revokeAllTokens: vi.fn(),
    };
    tokens = { startSession: vi.fn().mockResolvedValue({ accessToken: 'a' }) };
    sessions = {
      revokeAll: vi.fn().mockResolvedValue(3),
      revoke: vi.fn().mockResolvedValue(true),
      findActive: vi.fn().mockResolvedValue({ deviceName: 'Safari on iPhone' }),
    };
    audit = { record: vi.fn() };
    service = new AuthService(
      users as never,
      tokens as never,
      sessions as never,
      audit as never,
      { createChallenge: vi.fn() } as never,
      { get: () => 'Asia/Dhaka' } as never,
    );
  });

  const failedReason = () => audit.record.mock.calls[0][0].after.reason;

  it('signs in without a failure entry', async () => {
    await service.login(
      { email: 'jane@example.com', password: 'Right@123' },
      CLIENT,
    );
    expect(tokens.startSession).toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('audits a wrong password with the real reason and device', async () => {
    await expect(
      service.login({ email: 'jane@example.com', password: 'Wrong' }, CLIENT),
    ).rejects.toThrow('Invalid email or password');
    expect(audit.record).toHaveBeenCalledWith({
      entityType: 'User',
      entityId: 'user-1',
      entityLabel: 'jane@example.com',
      action: AuditAction.LOGIN_FAILED,
      actorId: null,
      after: {
        method: LoginMethod.PASSWORD,
        reason: 'Wrong password',
        device: 'Chrome on Windows',
      },
    });
  });

  it('audits an unknown email without a record, labelled with the email', async () => {
    users.findWithPermissionsByEmail.mockResolvedValue(null);
    await expect(
      service.login({ email: ' Ghost@Example.com ', password: 'x' }, CLIENT),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(audit.record.mock.calls[0][0]).toMatchObject({
      entityId: null,
      entityLabel: 'ghost@example.com',
    });
    expect(failedReason()).toBe('Unknown email');
  });

  it('tells deleted and inactive accounts apart in the log only', async () => {
    users.findWithPermissionsByEmail.mockResolvedValue(
      makeUser({
        password: await hash('Right@123', { cost: 4 }),
        deletedAt: new Date(),
      }),
    );
    await expect(
      service.login(
        { email: 'jane@example.com', password: 'Right@123' },
        CLIENT,
      ),
    ).rejects.toThrow('Invalid email or password');
    expect(failedReason()).toBe('Account deleted');

    audit.record.mockClear();
    users.findWithPermissionsByEmail.mockResolvedValue(
      makeUser({
        password: await hash('Right@123', { cost: 4 }),
        isActive: false,
      }),
    );
    await expect(
      service.login(
        { email: 'jane@example.com', password: 'Right@123' },
        CLIENT,
      ),
    ).rejects.toThrow(/deactivated/);
    expect(failedReason()).toBe('Account inactive');
  });

  it('audits log out everywhere with how many sessions ended', async () => {
    await service.logoutAll(requestUser());
    expect(sessions.revokeAll).toHaveBeenCalledWith(
      'user-1',
      SessionEndReason.LOGOUT_ALL,
    );
    expect(audit.record.mock.calls[0][0]).toMatchObject({
      action: AuditAction.LOGOUT_ALL,
      after: { sessionsEnded: '3' },
    });
  });

  it('audits signing out another device, or your own as a logout', async () => {
    await service.signOutSession(requestUser(), 'session-2');
    expect(audit.record.mock.calls[0][0]).toMatchObject({
      action: AuditAction.SESSION_REVOKED,
      before: { device: 'Safari on iPhone', session: 'session-2' },
    });
    await service.signOutSession(requestUser(), 'session-1');
    expect(audit.record.mock.calls[1][0].action).toBe(AuditAction.LOGOUT);
  });

  it('does not audit signing out a session that was not active', async () => {
    sessions.revoke.mockResolvedValue(false);
    expect(await service.signOutSession(requestUser(), 'gone')).toBe(false);
    expect(audit.record).not.toHaveBeenCalled();
  });
});
