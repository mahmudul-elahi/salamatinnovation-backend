import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import { SECURITY_SETTINGS } from '../../settings/definitions/security.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import { ALLOW_WITHOUT_MFA_KEY } from '../decorators/allow-without-mfa.decorator.js';

/** The `code` a client checks to send the person to the two-step setup screen. */
export const MFA_ENROLLMENT_REQUIRED = 'MFA_ENROLLMENT_REQUIRED';

/**
 * When the organisation requires two-step sign-in (security settings), a
 * session that did not pass it (password only) may only use the routes
 * marked `@AllowWithoutMfa()`: enough to set it up, or to sign out and sign
 * in with a passkey. Everything else answers 403 with
 * `code: "MFA_ENROLLMENT_REQUIRED"`. Runs after authentication.
 */
@Injectable()
export class MfaEnrollmentGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly settings: SettingsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }
    const user = context
      .switchToHttp()
      .getRequest<{ user?: RequestUser }>().user;
    if (!user || user.mfa) return true;
    if (
      this.reflector.getAllAndOverride<boolean>(ALLOW_WITHOUT_MFA_KEY, targets)
    ) {
      return true;
    }
    const { mfaRequired } = await this.settings.get(SECURITY_SETTINGS);
    if (!mfaRequired) return true;
    throw new ForbiddenException({
      code: MFA_ENROLLMENT_REQUIRED,
      message:
        'Your organisation requires two-step sign-in. Set up an authenticator app (POST /auth/mfa/totp/setup), or sign in with a passkey.',
    });
  }
}
