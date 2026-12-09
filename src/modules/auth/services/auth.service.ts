import {
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { compare } from '@node-rs/bcrypt';
import {
  AuditAction,
  LoginMethod,
  SessionEndReason,
  UserKind,
} from '@prisma/client';
import type { ClientInfo } from '../../../common/decorators/client-info.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import type { Env } from '../../../config/env.schema.js';
import { UsersService } from '../../users/users.service.js';
import type { LoginDto } from '../dto/login.dto.js';
import type {
  AuthResponseDto,
  MessageResponseDto,
  ProfileDto,
  TokenPairDto,
} from '../dto/auth-response.dto.js';
import { describeDevice } from '../utils/device-name.js';
import type { MfaChallengeDto } from '../dto/mfa.dto.js';
import { MfaService } from './mfa.service.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

// Compared against when the email is unknown, so response time does not reveal
// whether an account exists. (bcrypt hash of a random throwaway string.)
const DUMMY_PASSWORD_HASH =
  '$2b$12$eXtOrJmCFGZzhcJKkWtEIerJ1qpm4rMDfEw95V7fkw8pw/ObV9Bdm';

@Injectable()
export class AuthService {
  private readonly appTimezone: string;

  constructor(
    private readonly users: UsersService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly mfa: MfaService,
    config: ConfigService<Env, true>,
  ) {
    this.appTimezone = config.get('APP_TIMEZONE', { infer: true });
  }

  /**
   * Password sign-in. Every refusal is audited with its real reason, while
   * the caller only learns "invalid email or password" (or, for a correct
   * password, that the account is deactivated).
   */
  async login(
    { email, password }: LoginDto,
    client: ClientInfo,
  ): Promise<AuthResponseDto | MfaChallengeDto> {
    const user = await this.users.findWithPermissionsByEmail(email);

    const passwordValid = await compare(
      password,
      user?.password ?? DUMMY_PASSWORD_HASH,
    );
    const refusal = !user
      ? 'Unknown email'
      : user.deletedAt
        ? 'Account deleted'
        : user.kind === UserKind.API_CLIENT
          ? 'API client'
          : !passwordValid
            ? 'Wrong password'
            : !user.isActive
              ? 'Account inactive'
              : null;

    if (refusal) {
      await this.audit.record({
        entityType: AuditEntity.User,
        entityId: user?.id ?? null,
        entityLabel: user?.email ?? UsersService.normalizeEmail(email),
        action: AuditAction.LOGIN_FAILED,
        actorId: null,
        after: {
          method: LoginMethod.PASSWORD,
          reason: refusal,
          device: describeDevice(client.userAgent),
        },
      });
      if (refusal === 'Account inactive') {
        throw new UnauthorizedException(
          'Your account has been deactivated. Please contact your administrator.',
        );
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    // With an authenticator app, the password is only the first step.
    if (user!.totpEnabledAt) {
      return this.mfa.createChallenge(user!.id);
    }
    return this.tokens.startSession(user!, LoginMethod.PASSWORD, client);
  }

  refresh(refreshToken: string): Promise<TokenPairDto> {
    return this.tokens.rotateRefreshToken(refreshToken);
  }

  async logout(refreshToken: string): Promise<MessageResponseDto> {
    await this.tokens.revokeRefreshToken(refreshToken);
    return { message: 'Logged out successfully.' };
  }

  async logoutAll(user: RequestUser): Promise<MessageResponseDto> {
    await this.users.revokeAllTokens(user.id);
    const ended = await this.sessions.revokeAll(
      user.id,
      SessionEndReason.LOGOUT_ALL,
    );
    await this.audit.record({
      entityType: AuditEntity.User,
      entityId: user.id,
      entityLabel: user.email,
      action: AuditAction.LOGOUT_ALL,
      after: { sessionsEnded: String(ended) },
    });
    return { message: 'All sessions have been signed out.' };
  }

  /**
   * Ends one of the user's sessions from their session list. Returns false
   * if it was not active.
   */
  async signOutSession(user: RequestUser, sessionId: string): Promise<boolean> {
    const own = sessionId === user.sessionId;
    const session = await this.sessions.findActive(sessionId, user.id);
    const ended = await this.sessions.revoke(
      user.id,
      sessionId,
      own ? SessionEndReason.LOGOUT : SessionEndReason.SIGNED_OUT_REMOTELY,
    );
    if (ended) {
      await this.audit.record({
        entityType: AuditEntity.User,
        entityId: user.id,
        entityLabel: user.email,
        action: own ? AuditAction.LOGOUT : AuditAction.SESSION_REVOKED,
        before: { device: session?.deviceName, session: sessionId },
      });
    }
    return ended;
  }

  /** Ends every session but the caller's own. Returns how many ended. */
  async signOutOtherSessions(user: RequestUser): Promise<number> {
    const ended = await this.sessions.revokeAll(
      user.id,
      SessionEndReason.SIGNED_OUT_REMOTELY,
      user.sessionId,
    );
    if (ended > 0) {
      await this.audit.record({
        entityType: AuditEntity.User,
        entityId: user.id,
        entityLabel: user.email,
        action: AuditAction.SESSION_REVOKED,
        after: { sessionsEnded: String(ended), kept: user.sessionId },
      });
    }
    return ended;
  }

  async getProfile(userId: string): Promise<ProfileDto> {
    const user = await this.users.findWithPermissionsById(userId);
    if (!user || user.deletedAt) {
      throw new NotFoundException('User profile not found');
    }

    return {
      ...(await this.users.presentUser(UsersService.toAuthenticatedUser(user))),
      kind: user.kind,
      title: user.title,
      timezone: user.timezone ?? this.appTimezone,
      timezoneIsDefault: user.timezone === null,
      isActive: user.isActive,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }
}
