import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { type OrderPayment, OrderPaymentMethod } from '@prisma/client';
import { createHash } from 'node:crypto';
import { RedisService } from '../../../infrastructure/redis/redis.service.js';
import { ORDERS_SETTINGS } from '../../settings/definitions/orders.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import {
  callGateway,
  type GatewayAnswer,
  type GatewayStart,
  type Json,
  type PaymentGateway,
  text,
} from './gateway.js';

const NAME = 'bKash';
/** Tokens last an hour. */
const TOKEN_TTL_MS = 55 * 60_000;

/** bKash tokenized checkout. */
@Injectable()
export class BkashGateway implements PaymentGateway {
  readonly name = OrderPaymentMethod.BKASH;

  constructor(
    private readonly settings: SettingsService,
    private readonly redis: RedisService,
  ) {}

  async isConfigured(): Promise<boolean> {
    const s = await this.settings.get(ORDERS_SETTINGS);
    return Boolean(
      s.bkashUsername && s.bkashPassword && s.bkashAppKey && s.bkashAppSecret,
    );
  }

  async start(input: GatewayStart) {
    const answer = await this.post('create', {
      mode: '0011',
      payerReference: input.customer.phone,
      callbackURL: `${input.apiUrl}/api/storefront/payments/bkash/callback`,
      amount: input.amount.toFixed(2),
      currency: 'BDT',
      intent: 'sale',
      merchantInvoiceNumber: input.tranId,
    });
    const url = text(answer.bkashURL);
    const gatewayRef = text(answer.paymentID);
    if (!url || !gatewayRef) {
      throw new BadGatewayException(
        `bKash did not start the payment: ${text(answer.statusMessage) ?? 'no reason given'}`,
      );
    }
    return { url, gatewayRef };
  }

  /**
   * Nothing is taken until `execute`. When its answer is lost, or someone
   * else ran it first, the status query tells.
   */
  async check(
    payment: OrderPayment,
    complete: boolean,
  ): Promise<GatewayAnswer> {
    const body = { paymentID: payment.gatewayRef };
    if (complete) {
      const done = await this.post('execute', body).catch(() => null);
      if (done?.transactionStatus === 'Completed') return paid(done);
    }
    const answer = await this.post('payment/status', body);
    if (answer.transactionStatus === 'Completed') return paid(answer);
    return { state: complete ? 'FAILED' : 'PENDING', raw: answer };
  }

  private async post(path: string, body: Json): Promise<Json> {
    const { url, appKey, ...login } = await this.config();
    const token = await this.token({ url, appKey, ...login });
    return callGateway(NAME, `${url}/${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: token,
        'X-APP-Key': appKey,
      },
      body: JSON.stringify(body),
    });
  }

  private async token(
    config: Awaited<ReturnType<BkashGateway['config']>>,
  ): Promise<string> {
    const { url, appKey, appSecret, username, password } = config;
    const id = createHash('sha256').update(`${url}|${appKey}`).digest('hex');
    const cacheKey = `bkash_token:${id}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) return cached;
    const answer = await callGateway(NAME, `${url}/token/grant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', username, password },
      body: JSON.stringify({ app_key: appKey, app_secret: appSecret }),
    });
    const token = text(answer.id_token);
    if (!token) {
      throw new BadGatewayException('bKash refused our sign-in details.');
    }
    await this.redis.set(cacheKey, token, TOKEN_TTL_MS);
    return token;
  }

  private async config() {
    const s = await this.settings.get(ORDERS_SETTINGS);
    if (
      !s.bkashUsername ||
      !s.bkashPassword ||
      !s.bkashAppKey ||
      !s.bkashAppSecret
    ) {
      throw new ServiceUnavailableException('bKash payment is not set up.');
    }
    const host = s.bkashSandbox ? 'tokenized.sandbox' : 'tokenized.pay';
    return {
      url: `https://${host}.bka.sh/v1.2.0-beta/tokenized/checkout`,
      username: s.bkashUsername,
      password: s.bkashPassword,
      appKey: s.bkashAppKey,
      appSecret: s.bkashAppSecret,
    };
  }
}

const paid = (raw: Json): GatewayAnswer => ({
  state: 'PAID',
  amount: text(raw.amount),
  transactionId: text(raw.trxID),
  raw,
});
