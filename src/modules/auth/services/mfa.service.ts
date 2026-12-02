import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  AuditAction,
  LoginMethod,
  type Prisma,
  SessionEndReason,
} from '@prisma/client';
import type { ClientInfo } from '../../../common/decorators/client-info.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { SecretBox } from '../../../infrastructure/crypto/secret-box.js';
import { RedisService } from '../../../infrastructure/redis/redis.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import { SECURITY_SETTINGS } from '../../settings/definitions/security.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import { UsersService } from '../../users/users.service.js';
import {
  MFA_CHALLENGE_TTL_MS,
  MFA_MAX_ATTEMPTS,
  MFA_SETUP_TTL_MS,
  RECOVERY_CODE_COUNT,
  RedisKeys,
  TOTP_ISSUER,
} from '../auth.constants.js';
import type { AuthResponseDto } from '../dto/auth-response.dto.js';
import type {
  MfaChallengeDto,
  MfaStatusDto,
  RecoveryCodesDto,
  SecondFactorDto,
  TotpEnabledDto,
  TotpSetupDto,
} from '../dto/mfa.dto.js';
import { describeDevice } from '../utils/device-name.js';
import {
  base32Encode,
  generateTotpSecret,
  totpUri,
  verifyTotp,
} from '../utils/totp.js';
import { SecurityNoticeService } from './security-notice.service.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

type Db = Pick<Prisma.TransactionClient, 'user' | 'mfaRecoveryCode'>;

/** Recovery codes compare without case, spaces or dashes. */
const normalizeRecoveryCode = (code: string) =>
  code.toLowerCase().replace(/[\s-]/g, '');

const hashRecoveryCode = (code: string) =>
  createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');

/** "k7pq-2xmd": 8 base32 characters (40 bits) in two groups. */
function newRecoveryCode(): string {
  const raw = base32Encode(randomBytes(5)).toLowerCase();
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

/**
 * Two-step sign-in with an authenticator app (TOTP) and one-time recovery
 * codes:
 * - set up: start (secret + QR link, kept 10 minutes) → confirm with a code;
 * - sign-in: after a right password, a user with the app gets a short-lived
 *   challenge instead of tokens, and finishes with a code (5 tries);
 * - turn off with a code, new recovery codes with a code, reset by an
 *   administrator when the phone is lost.
 * Passkeys count as two-step on their own and skip all of this. Every change
 * is audited and emailed to the account holder.
 */
@Injectable()
export class MfaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly secrets: SecretBox,
    private readonly users: UsersService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly notices: SecurityNoticeService,
  ) {}

  async status(actor: RequestUser): Promise<MfaStatusDto> {
    const [user, recoveryCodesLeft, passkeys, security] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: actor.id },
        select: { totpEnabledAt: true },
      }),
      this.prisma.mfaRecoveryCode.count({
        where: { userId: actor.id, usedAt: null },
      }),
      this.prisma.passkey.count({ where: { userId: actor.id } }),
      this.settings.get(SECURITY_SETTINGS),
    ]);
    return {
      totpEnabled: user.totpEnabledAt !== null,
      totpEnabledAt: user.totpEnabledAt,
      recoveryCodesLeft,
      passkeys,
      required: security.mfaRequired,
      sessionVerified: actor.mfa,
    };
  }

  /** A new secret to scan; nothing changes until a code confirms it. */
  async startTotpSetup(actor: RequestUser): Promise<TotpSetupDto> {
    const user = await this.loadUser(actor.id);
    if (user.totpEnabledAt) {
      throw new ConflictException(
        'Two-step sign-in is already on. Turn it off first to move it to another app.',
      );
    }
    const secret = generateTotpSecret();
    await this.redis.set(
      RedisKeys.mfaSetup(actor.id),
      this.secrets.seal(secret),
      MFA_SETUP_TTL_MS,
    );
    return {
      secret,
      otpauthUrl: totpUri(secret, user.email, TOTP_ISSUER),
      expiresInSeconds: MFA_SETUP_TTL_MS / 1000,
    };
  }

  /**
   * Turns the app on once a code from it matches. The current session now
   * counts as two-step, so it gets new tokens; the recovery codes are shown
   * only in this response.
   */
  async enableTotp(actor: RequestUser, code: string): Promise<TotpEnabledDto> {
    const sealed = await this.redis.get(RedisKeys.mfaSetup(actor.id));
    if (!sealed) {
      throw new BadRequestException(
        'The setup expired or was not started. Start again to get a new QR code.',
      );
    }
    const secret = this.secrets.open(sealed);
    const step = verifyTotp(secret, code);
    if (step === null) {
      throw new BadRequestException(
        'That code is not right. Check the time on your phone and try the newest code.',
      );
    }

    const recoveryCodes = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id: actor.id, totpEnabledAt: null },
        data: {
          totpSecret: this.secrets.seal(secret),
          totpEnabledAt: new Date(),
          totpLastStep: step,
        },
      });
      if (count === 0) {
        throw new ConflictException('Two-step sign-in is already on.');
      }
      const codes = await this.replaceRecoveryCodes(tx, actor.id);
      await this.audit.record(
        {
          entityType: AuditEntity.User,
          entityId: actor.id,
          entityLabel: actor.email,
          action: AuditAction.MFA_ENABLED,
          after: { method: 'Authenticator app' },
        },
        tx,
      );
      return codes;
    });
    await this.redis.del(RedisKeys.mfaSetup(actor.id));
    await this.sessions.markMultiFactor(actor.sessionId);
    await this.notify(actor.id, 'mfa_enabled');

    const { accessToken, refreshToken, tokenType, user } =
      await this.tokens.continueSession(
        await this.loadWithPermissions(actor.id),
        actor.sessionId,
      );
    return { accessToken, refreshToken, tokenType, user, recoveryCodes };
  }

  /** Turns the app off, with a code (or recovery code) as proof. */
  async disableTotp(actor: RequestUser, proof: SecondFactorDto): Promise<void> {
    const user = await this.loadUser(actor.id);
    if (!user.totpEnabledAt) {
      throw new BadRequestException('Two-step sign-in is not on.');
    }
    const { mfaRequired } = await this.settings.get(SECURITY_SETTINGS);
    if (mfaRequired) {
      throw new ForbiddenException(
        'Your organisation requires two-step sign-in, so it cannot be turned off. To move it to a new phone, ask an administrator to reset it.',
      );
    }
    await this.checkSecondFactor(user, proof);

    await this.prisma.$transaction(async (tx) => {
      await clearTotp(tx, actor.id);
      await this.audit.record(
        {
          entityType: AuditEntity.User,
          entityId: actor.id,
          entityLabel: actor.email,
          action: AuditAction.MFA_DISABLED,
          before: { method: 'Authenticator app' },
        },
        tx,
      );
    });
    await this.notify(actor.id, 'mfa_disabled');
  }

  /** New recovery codes (the old ones stop working); needs an app code. */
  async regenerateRecoveryCodes(
    actor: RequestUser,
    code: string,
  ): Promise<RecoveryCodesDto> {
    const user = await this.loadUser(actor.id);
    if (!user.totpEnabledAt) {
      throw new BadRequestException('Two-step sign-in is not on.');
    }
    await this.checkSecondFactor(user, { code });
    const recoveryCodes = await this.prisma.$transaction(async (tx) => {
      const codes = await this.replaceRecoveryCodes(tx, actor.id);
      await this.audit.record(
        {
          entityType: AuditEntity.User,
          entityId: actor.id,
          entityLabel: actor.email,
          action: AuditAction.MFA_RECOVERY_CODES_GENERATED,
        },
        tx,
      );
      return codes;
    });
    return { recoveryCodes };
  }

  /**
   * For an administrator, when someone lost their phone and recovery codes:
   * removes the app and signs the account out everywhere. Permission and
   * scope checks are the caller's (AccountsService).
   */
  async resetFor(target: { id: string; email: string }): Promise<void> {
    const user = await this.loadUser(target.id);
    if (!user.totpEnabledAt) {
      throw new BadRequestException(
        'This account does not use two-step sign-in.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await clearTotp(tx, target.id);
      await this.audit.record(
        {
          entityType: AuditEntity.User,
          entityId: target.id,
          entityLabel: target.email,
          action: AuditAction.MFA_RESET,
        },
        tx,
      );
    });
    await this.users.revokeAllTokens(target.id);
    await this.sessions.revokeAll(target.id, SessionEndReason.MFA_RESET);
    await this.notify(target.id, 'mfa_reset');
  }

  /**
   * What a right password returns for a user with the app: a token for the
   * second step instead of a session.
   */
  async createChallenge(userId: string): Promise<MfaChallengeDto> {
    const mfaToken = randomUUID();
    await this.redis.set(
      RedisKeys.mfaChallenge(mfaToken),
      userId,
      MFA_CHALLENGE_TTL_MS,
    );
    return {
      mfaRequired: true,
      mfaToken,
      methods: ['totp', 'recovery_code'],
      expiresInSeconds: MFA_CHALLENGE_TTL_MS / 1000,
    };
  }

  /** The second step: a right code starts the session. */
  async completeChallenge(
    mfaToken: string,
    proof: SecondFactorDto,
    client: ClientInfo,
  ): Promise<AuthResponseDto> {
    const challengeKey = RedisKeys.mfaChallenge(mfaToken);
    const attemptsKey = RedisKeys.mfaChallengeAttempts(mfaToken);
    const userId = await this.redis.get(challengeKey);
    if (!userId) {
      throw new UnauthorizedException(
        'This sign-in expired. Enter your email and password again.',
      );
    }
    const attempt = await this.redis.increment(
      attemptsKey,
      MFA_CHALLENGE_TTL_MS,
    );
    if (attempt > MFA_MAX_ATTEMPTS) {
      await this.redis.del(challengeKey, attemptsKey);
      throw new UnauthorizedException(
        'Too many wrong codes. Enter your email and password again.',
      );
    }

    const user = await this.users.findWithPermissionsById(userId);
    if (!UsersService.isUsable(user) || !user.totpEnabledAt) {
      await this.redis.del(challengeKey, attemptsKey);
      throw new UnauthorizedException('Invalid email or password');
    }
    let method: LoginMethod;
    try {
      method = await this.checkSecondFactor(user, proof);
    } catch (err) {
      await this.audit.record({
        entityType: AuditEntity.User,
        entityId: user.id,
        entityLabel: user.email,
        action: AuditAction.LOGIN_FAILED,
        actorId: null,
        after: {
          method: proof.recoveryCode
            ? LoginMethod.PASSWORD_RECOVERY_CODE
            : LoginMethod.PASSWORD_TOTP,
          reason: 'Wrong two-step code',
          device: describeDevice(client.userAgent),
        },
      });
      throw err;
    }
    // Single use: of two requests racing with right codes, one gets a session.
    if ((await this.redis.consume(challengeKey)) === null) {
      throw new UnauthorizedException(
        'This sign-in expired. Enter your email and password again.',
      );
    }
    await this.redis.del(attemptsKey);
    return this.tokens.startSession(user, method, client);
  }

  /**
   * Checks an app code (not used before) or an unused recovery code, and
   * uses it up. Returns how the user proved it.
   */
  private async checkSecondFactor(
    user: {
      id: string;
      totpSecret: string | null;
      totpLastStep: number | null;
    },
    proof: SecondFactorDto,
    db: Db = this.prisma,
  ): Promise<LoginMethod> {
    if (proof.code !== undefined) {
      const step = user.totpSecret
        ? verifyTotp(this.secrets.open(user.totpSecret), proof.code, {
            lastUsedStep: user.totpLastStep,
          })
        : null;
      // Compare-and-set, so the same code can't be used twice in parallel.
      const used =
        step !== null &&
        (
          await db.user.updateMany({
            where: {
              id: user.id,
              OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }],
            },
            data: { totpLastStep: step },
          })
        ).count === 1;
      if (!used) {
        throw new UnauthorizedException(
          'That code is not right, or was already used. Wait for the next code.',
        );
      }
      return LoginMethod.PASSWORD_TOTP;
    }

    const { count } = await db.mfaRecoveryCode.updateMany({
      where: {
        userId: user.id,
        codeHash: hashRecoveryCode(proof.recoveryCode ?? ''),
        usedAt: null,
      },
      data: { usedAt: new Date() },
    });
    if (count !== 1) {
      throw new UnauthorizedException(
        'That recovery code is not right, or was already used.',
      );
    }
    return LoginMethod.PASSWORD_RECOVERY_CODE;
  }

  private async replaceRecoveryCodes(
    db: Db,
    userId: string,
  ): Promise<string[]> {
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
    await db.mfaRecoveryCode.deleteMany({ where: { userId } });
    await db.mfaRecoveryCode.createMany({
      data: codes.map((code) => ({ userId, codeHash: hashRecoveryCode(code) })),
    });
    return codes;
  }

  private async loadUser(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        email: true,
        totpSecret: true,
        totpEnabledAt: true,
        totpLastStep: true,
      },
    });
    if (!user) throw new NotFoundException('User profile not found.');
    return user;
  }

  private async loadWithPermissions(id: string) {
    const user = await this.users.findWithPermissionsById(id);
    if (!user) throw new NotFoundException('User profile not found.');
    return user;
  }

  private async notify(
    userId: string,
    kind: 'mfa_enabled' | 'mfa_disabled' | 'mfa_reset',
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, name: true, timezone: true },
    });
    if (user) await this.notices.send(user, kind);
  }
}

async function clearTotp(db: Db, userId: string): Promise<void> {
  await db.user.update({
    where: { id: userId },
    data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null },
  });
  await db.mfaRecoveryCode.deleteMany({ where: { userId } });
}
