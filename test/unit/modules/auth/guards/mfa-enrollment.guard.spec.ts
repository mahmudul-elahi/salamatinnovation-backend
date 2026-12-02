import { describe, expect, it } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../../../../src/common/decorators/public.decorator.js';
import { ALLOW_WITHOUT_MFA_KEY } from '../../../../../src/modules/auth/decorators/allow-without-mfa.decorator.js';
import { MfaEnrollmentGuard } from '../../../../../src/modules/auth/guards/mfa-enrollment.guard.js';

const context = (
  user: object | undefined,
  meta: Record<string, boolean> = {},
) => {
  const handler = () => undefined;
  for (const [key, value] of Object.entries(meta)) {
    Reflect.defineMetadata(key, value, handler);
  }
  return {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as never;
};

const guard = (mfaRequired: boolean) =>
  new MfaEnrollmentGuard(new Reflector(), {
    get: async () => ({ mfaRequired, sessionIdleTimeoutMinutes: null }),
  } as never);

const passwordOnly = { id: 'u', mfa: false };
const twoStep = { id: 'u', mfa: true };

describe('MfaEnrollmentGuard', () => {
  it('lets everyone through while two-step sign-in is optional', async () => {
    await expect(guard(false).canActivate(context(passwordOnly))).resolves.toBe(
      true,
    );
  });

  it('when required, stops password-only sessions with a code the client can act on', async () => {
    const attempt = guard(true).canActivate(context(passwordOnly));
    await expect(attempt).rejects.toBeInstanceOf(ForbiddenException);
    await expect(attempt).rejects.toMatchObject({
      response: { code: 'MFA_ENROLLMENT_REQUIRED' },
    });
  });

  it('when required, lets two-step sessions, setup routes and public routes through', async () => {
    const required = guard(true);
    await expect(required.canActivate(context(twoStep))).resolves.toBe(true);
    await expect(
      required.canActivate(
        context(passwordOnly, { [ALLOW_WITHOUT_MFA_KEY]: true }),
      ),
    ).resolves.toBe(true);
    await expect(
      required.canActivate(context(undefined, { [IS_PUBLIC_KEY]: true })),
    ).resolves.toBe(true);
  });
});
