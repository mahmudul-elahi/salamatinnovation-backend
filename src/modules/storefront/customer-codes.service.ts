import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomInt } from 'node:crypto';
import { MailService } from '../../infrastructure/mail/mail.service.js';
import { RedisService } from '../../infrastructure/redis/redis.service.js';
import {
  OTP_COOLDOWN_MS,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MS,
} from '../auth/auth.constants.js';
import { EmailTemplatesService } from '../email-templates/email-templates.service.js';
import { CUSTOMER_CODE_EMAIL } from './storefront.mail.js';

const PURPOSES = {
  reset: 'reset your password',
  email: 'confirm your email address',
} as const;
export type CodePurpose = keyof typeof PURPOSES;

const WRONG = 'The code is wrong or has expired. Please ask for a new one.';

/** 6-digit codes by email, for one purpose and owner at a time. */
@Injectable()
export class CustomerCodes {
  constructor(
    private readonly redis: RedisService,
    private readonly mail: MailService,
    private readonly templates: EmailTemplatesService,
  ) {}

  /**
   * `owner`: who may use it. `name` null: nobody has this email, so send
   * nothing but answer the same.
   */
  async send(
    purpose: CodePurpose,
    owner: string,
    email: string,
    name: string | null,
  ): Promise<void> {
    if (!(await this.mail.isConfigured())) {
      throw new ServiceUnavailableException(
        'Emails cannot be sent right now. Please try later.',
      );
    }
    const key = keyOf(purpose, owner);
    if (
      !(await this.redis.setIfAbsent(`${key}:cooldown`, '1', OTP_COOLDOWN_MS))
    ) {
      throw new HttpException(
        `Please wait ${OTP_COOLDOWN_MS / 1000} seconds before asking for another code.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (name === null) return;
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.redis.set(key, hashOf(email, code), OTP_TTL_MS);
    await this.redis.del(`${key}:attempts`);
    await this.mail.send(
      email,
      await this.templates.render(CUSTOMER_CODE_EMAIL, {
        name,
        code,
        purpose: PURPOSES[purpose],
        expires_minutes: OTP_TTL_MS / 60_000,
      }),
      { sensitive: true },
    );
  }

  /** Uses the code up, or a 400. Counted first, so guesses can't race. */
  async use(
    purpose: CodePurpose,
    owner: string,
    email: string,
    code: string,
  ): Promise<void> {
    const key = keyOf(purpose, owner);
    const attempt = await this.redis.increment(`${key}:attempts`, OTP_TTL_MS);
    if (attempt > OTP_MAX_ATTEMPTS) {
      await this.redis.del(key);
      throw new BadRequestException(WRONG);
    }
    if ((await this.redis.get(key)) !== hashOf(email, code)) {
      throw new BadRequestException(WRONG);
    }
    if ((await this.redis.consume(key)) === null) {
      throw new BadRequestException(WRONG);
    }
  }
}

const keyOf = (purpose: CodePurpose, owner: string) =>
  `customer_code:${purpose}:${owner}`;

const hashOf = (email: string, code: string) =>
  createHash('sha256').update(`${email}:${code}`).digest('hex');
