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
import { SmsService } from '../../infrastructure/sms/sms.service.js';
import {
  OTP_COOLDOWN_MS,
  OTP_MAX_ATTEMPTS,
  OTP_TTL_MS,
} from '../auth/auth.constants.js';
import { EmailTemplatesService } from '../email-templates/email-templates.service.js';
import { COMPANY_SETTINGS } from '../settings/definitions/company.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { CUSTOMER_CODE_EMAIL } from './storefront.mail.js';

const PURPOSES = {
  reset: 'reset your password',
  email: 'confirm your email address',
} as const;
type EmailPurpose = keyof typeof PURPOSES;
/** `phone`: a customer's own number. `guest`: a number at checkout. */
type SmsPurpose = 'phone' | 'guest';
export type CodePurpose = EmailPurpose | SmsPurpose;

/** Codes one phone number gets in a day, whoever asks. */
const SMS_PER_DAY = 5;
const DAY_MS = 86_400_000;

const WRONG = 'The code is wrong or has expired. Please ask for a new one.';

/** 6-digit codes by email or SMS, for one purpose and owner at a time. */
@Injectable()
export class CustomerCodes {
  constructor(
    private readonly redis: RedisService,
    private readonly mail: MailService,
    private readonly templates: EmailTemplatesService,
    private readonly sms: SmsService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * `owner`: who may use it. `name` null: nobody has this email, so send
   * nothing but answer the same.
   */
  async send(
    purpose: EmailPurpose,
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
    await this.coolDown(key);
    if (name === null) return;
    const code = await this.make(key, email);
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

  /** `phone` in E.164; texts cost money, so only Bangladeshi mobiles. */
  async text(purpose: SmsPurpose, owner: string, phone: string): Promise<void> {
    if (!/^\+8801\d{9}$/.test(phone)) {
      throw new BadRequestException(
        'Codes go to Bangladeshi mobile numbers only.',
      );
    }
    if (!(await this.sms.isConfigured())) {
      throw new ServiceUnavailableException(
        'Text messages cannot be sent right now. Please try later.',
      );
    }
    // Per number: several accounts must not flood one phone.
    await this.coolDown(`customer_code:sms:${phone}`);
    const sent = await this.redis.increment(
      `customer_code:sms:${phone}:day`,
      DAY_MS,
    );
    if (sent > SMS_PER_DAY) {
      throw new HttpException(
        'This number got too many codes today. Please try tomorrow.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const code = await this.make(keyOf(purpose, owner), phone);
    const { companyName } = await this.settings.get(COMPANY_SETTINGS);
    await this.sms.send(
      phone,
      `Your ${companyName} code is ${code}. It works for ${OTP_TTL_MS / 60_000} minutes. Do not share it with anyone.`,
    );
  }

  private async coolDown(key: string): Promise<void> {
    if (
      !(await this.redis.setIfAbsent(`${key}:cooldown`, '1', OTP_COOLDOWN_MS))
    ) {
      throw new HttpException(
        `Please wait ${OTP_COOLDOWN_MS / 1000} seconds before asking for another code.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async make(key: string, address: string): Promise<string> {
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    await this.redis.set(key, hashOf(address, code), OTP_TTL_MS);
    await this.redis.del(`${key}:attempts`);
    return code;
  }

  /** `address`: the email or phone number it went to. Uses the code up, or a 400. Counted first, so guesses can't race. */
  async use(
    purpose: CodePurpose,
    owner: string,
    address: string,
    code: string,
  ): Promise<void> {
    const key = keyOf(purpose, owner);
    const attempt = await this.redis.increment(`${key}:attempts`, OTP_TTL_MS);
    if (attempt > OTP_MAX_ATTEMPTS) {
      await this.redis.del(key);
      throw new BadRequestException(WRONG);
    }
    if ((await this.redis.get(key)) !== hashOf(address, code)) {
      throw new BadRequestException(WRONG);
    }
    if ((await this.redis.consume(key)) === null) {
      throw new BadRequestException(WRONG);
    }
  }
}

const keyOf = (purpose: CodePurpose, owner: string) =>
  `customer_code:${purpose}:${owner}`;

const hashOf = (address: string, code: string) =>
  createHash('sha256').update(`${address}:${code}`).digest('hex');
