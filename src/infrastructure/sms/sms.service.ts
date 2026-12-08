import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { SMS_SETTINGS } from '../../modules/settings/definitions/delivery.settings.js';
import { SettingsService } from '../../modules/settings/settings.service.js';
import { RedisService } from '../redis/redis.service.js';

const ENDPOINT = 'https://smpp.revesms.com:7790/sendtext';
const DAY_MS = 86_400_000;

/** Text messages to Bangladeshi numbers, through REVE SMS. */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly redis: RedisService,
  ) {}

  async isConfigured(): Promise<boolean> {
    const s = await this.settings.get(SMS_SETTINGS);
    return Boolean(s.reveApiKey && s.reveSecretKey && s.reveSenderId);
  }

  /** `phone` in E.164. */
  async send(phone: string, message: string): Promise<void> {
    const s = await this.settings.get(SMS_SETTINGS);
    if (!s.reveApiKey || !s.reveSecretKey || !s.reveSenderId) {
      throw new ServiceUnavailableException('Text messages are not set up.');
    }
    const day = new Date().toISOString().slice(0, 10);
    if (
      (await this.redis.increment(`sms_sent:${day}`, DAY_MS)) > s.dailyLimit
    ) {
      this.logger.error(`[SMS] The daily limit of ${s.dailyLimit} is reached.`);
      throw new ServiceUnavailableException(
        'Text messages cannot be sent right now. Please try later.',
      );
    }
    const query = new URLSearchParams({
      apikey: s.reveApiKey,
      secretkey: s.reveSecretKey,
      callerID: s.reveSenderId,
      toUser: phone.slice(1),
      messageContent: message,
    });
    let status: unknown;
    try {
      const response = await fetch(`${ENDPOINT}?${query}`, {
        signal: AbortSignal.timeout(10_000),
      });
      status = ((await response.json()) as { Status?: unknown }).Status;
    } catch (err) {
      status = (err as Error).name;
    }
    if (String(status) !== '0') {
      // Never the address: it holds the keys.
      this.logger.error(`[SMS] REVE refused a message (${String(status)}).`);
      throw new BadGatewayException(
        'The text message could not be sent. Please try again.',
      );
    }
  }
}
