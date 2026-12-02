import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
// @node-rs/bcrypt defaults to cost 12.
import { compare, hash } from '@node-rs/bcrypt';
import { AuditAction, SessionEndReason } from '@prisma/client';
import {
  createHash,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { RedisService } from '../../../infrastructure/redis/redis.service.js';
import { MailService } from '../../../infrastructure/mail/mail.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import { UsersService } from '../../users/users.service.js';
import { renderPasswordResetOtp } from '../mail/password-reset-otp.mail.js';
import {
  OTP_COOLDOWN_MS,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MS,
  PASSWORD_SETUP_TOKEN_TTL_MS,
  RESET_TOKEN_TTL_MS,
  RedisKeys,
} from '../auth.constants.js';
import type {
  ChangePasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  VerifyOtpDto,
} from '../dto/password.dto.js';
import type {
  ChangePasswordResponseDto,
  MessageResponseDto,
  OtpRequestedDto,
  OtpVerifiedDto,
  SetupTokenDto,
} from '../dto/auth-response.dto.js';
import { SessionService } from './session.service.js';
import { TokenService } from './token.service.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest();

@Injectable()
export class PasswordService {
  constructor(
    private readonly users: UsersService,
    private readonly redis: RedisService,
    private readonly mail: MailService,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Sends a reset OTP. The response and the cooldown are identical whether or
   * not the email is registered, so the endpoint cannot be used to discover
   * accounts.
   */
  async forgotPassword(dto: ForgotPasswordDto): Promise<OtpRequestedDto> {
    const email = UsersService.normalizeEmail(dto.email);
    const response: OtpRequestedDto = {
      message:
        'If this email is registered, a 6-digit OTP code has been sent to your inbox.',
      expiresInSeconds: OTP_TTL_MS / 1000,
    };

    const acquired = await this.redis.setIfAbsent(
      RedisKeys.otpCooldown(email),
      '1',
      OTP_COOLDOWN_MS,
    );
    if (!acquired) {
      throw new HttpException(
        `Please wait ${OTP_COOLDOWN_MS / 1000} seconds before requesting another OTP code.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.users.findByEmail(email);
    const usable = UsersService.isUsable(user);
    await this.audit.record({
      entityType: AuditEntity.User,
      entityId: user?.id ?? null,
      entityLabel: email,
      action: AuditAction.PASSWORD_RESET_REQUESTED,
      actorId: null,
      after: { result: usable ? 'Code sent' : 'No active account' },
    });
    if (!usable) {
      return response;
    }

    const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');
    // Only a hash of the OTP is stored; a fresh OTP also resets the attempt counter.
    await this.redis.set(
      RedisKeys.otp(email),
      sha256(otp).toString('hex'),
      OTP_TTL_MS,
    );
    await this.redis.del(RedisKeys.otpAttempts(email));

    await this.mail.send(
      email,
      renderPasswordResetOtp({
        otp,
        name: user.name,
        expiresInMinutes: OTP_TTL_MS / 60_000,
      }),
      { sensitive: true },
    );

    return response;
  }

  async verifyOtp(dto: VerifyOtpDto): Promise<OtpVerifiedDto> {
    const email = UsersService.normalizeEmail(dto.email);
    const otpKey = RedisKeys.otp(email);
    const attemptsKey = RedisKeys.otpAttempts(email);

    const storedHash = await this.redis.get(otpKey);
    if (!storedHash) {
      throw new BadRequestException(
        'OTP code has expired or is invalid. Please request a new code.',
      );
    }

    // Counted atomically before comparing, so parallel guesses cannot exceed the limit.
    const attempt = await this.redis.increment(attemptsKey, OTP_TTL_MS);
    if (attempt > OTP_MAX_ATTEMPTS) {
      await this.redis.del(otpKey, attemptsKey);
      await this.recordResetFailure(
        email,
        'Too many wrong codes; code cancelled',
      );
      throw new BadRequestException(
        'Too many invalid attempts. This OTP has been invalidated. Please request a new code.',
      );
    }

    const matches = timingSafeEqual(
      Buffer.from(storedHash, 'hex'),
      sha256(dto.otp.trim()),
    );
    if (!matches) {
      const remaining = OTP_MAX_ATTEMPTS - attempt;
      await this.recordResetFailure(
        email,
        `Wrong code (${remaining} attempt(s) left)`,
      );
      throw new BadRequestException(
        `Invalid OTP code. ${remaining} attempt(s) remaining.`,
      );
    }

    // Consume the OTP so it cannot be verified twice.
    if ((await this.redis.consume(otpKey)) === null) {
      throw new BadRequestException(
        'OTP code has expired or is invalid. Please request a new code.',
      );
    }
    await this.redis.del(attemptsKey);

    const resetToken = randomUUID();
    await this.redis.set(
      RedisKeys.resetToken(resetToken),
      email,
      RESET_TOKEN_TTL_MS,
    );

    return {
      message:
        'OTP verified successfully. You may now proceed to reset your password.',
      resetToken,
    };
  }

  /**
   * A single-use token that lets a new account holder choose their password
   * with POST /auth/reset-password, like a reset token but valid for
   * PASSWORD_SETUP_TOKEN_TTL_MS. Only its holder (the email recipient) knows it.
   */
  async createSetupToken(email: string): Promise<string> {
    const token = randomUUID();
    await this.redis.set(
      RedisKeys.resetToken(token),
      UsersService.normalizeEmail(email),
      PASSWORD_SETUP_TOKEN_TTL_MS,
    );
    return token;
  }

  /**
   * Whether a set-password (or reset) token still works, without using it
   * up, so the set-password page can say so before the person types a
   * password. Returns whose account it is for.
   */
  async checkSetupToken(token: string): Promise<SetupTokenDto> {
    const email = await this.redis.get(RedisKeys.resetToken(token));
    const user = email ? await this.users.findByEmail(email) : null;
    if (!UsersService.isUsable(user)) {
      throw new NotFoundException(
        'This link has expired or was already used. Ask for a new one, or use "Forgot password".',
      );
    }
    return { email: user.email, name: user.name };
  }

  private async recordResetFailure(email: string, reason: string) {
    const user = await this.users.findByEmail(email);
    await this.audit.record({
      entityType: AuditEntity.User,
      entityId: user?.id ?? null,
      entityLabel: email,
      action: AuditAction.PASSWORD_RESET_FAILED,
      actorId: null,
      after: { reason },
    });
  }

  async resetPassword(dto: ResetPasswordDto): Promise<MessageResponseDto> {
    const email = await this.redis.consume(RedisKeys.resetToken(dto.token));
    if (!email) {
      throw new BadRequestException(
        'Reset token has expired or is invalid. Please restart the password reset process.',
      );
    }

    const user = await this.users.findByEmail(email);
    if (!UsersService.isUsable(user)) {
      throw new NotFoundException(
        'User account no longer exists or is inactive.',
      );
    }

    // Also revokes every existing token (tokenVersion bump).
    await this.users.updatePassword(user.id, await hash(dto.newPassword));
    await this.sessions.revokeAll(user.id, SessionEndReason.PASSWORD_RESET);
    // Not signed in: the account holder proved who they are with the token.
    await this.audit.record({
      entityType: AuditEntity.User,
      entityId: user.id,
      entityLabel: user.email,
      action: AuditAction.PASSWORD_RESET,
      actorId: user.id,
    });

    return {
      message:
        'Password has been reset successfully. You can now log in with your new password.',
    };
  }

  /**
   * Changes the password and signs out every other session. Returns a fresh
   * token pair so the caller's own session continues.
   */
  async changePassword(
    userId: string,
    sessionId: string,
    dto: ChangePasswordDto,
  ): Promise<ChangePasswordResponseDto> {
    const user = await this.users.findById(userId);
    if (!user || user.deletedAt) {
      throw new NotFoundException('User profile not found.');
    }

    if (!(await compare(dto.currentPassword, user.password))) {
      throw new BadRequestException('Current password does not match.');
    }

    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException(
        'New password must be different from your current password.',
      );
    }

    const updated = await this.users.updatePassword(
      user.id,
      await hash(dto.newPassword),
    );
    await this.sessions.revokeAll(
      user.id,
      SessionEndReason.PASSWORD_CHANGED,
      sessionId,
    );
    await this.audit.record({
      entityType: AuditEntity.User,
      entityId: user.id,
      entityLabel: user.email,
      action: AuditAction.PASSWORD_CHANGED,
    });
    const {
      accessToken,
      refreshToken,
      tokenType,
      user: profile,
    } = await this.tokens.continueSession(updated, sessionId);

    return {
      message:
        'Password changed successfully. Other sessions have been signed out.',
      accessToken,
      refreshToken,
      tokenType,
      user: profile,
    };
  }
}
