import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Env } from '../../../config/env.schema.js';
import { ORDERS_SETTINGS } from '../../settings/definitions/orders.settings.js';
import { SettingsService } from '../../settings/settings.service.js';

/**
 * Lets a guest see and pay their own order: a token made from its id, so
 * nothing is stored and a number alone opens nothing.
 */
@Injectable()
export class OrderAccess {
  private readonly secret: string;

  constructor(
    private readonly settings: SettingsService,
    config: ConfigService<Env, true>,
  ) {
    this.secret = config.get('JWT_SECRET', { infer: true });
  }

  token(orderId: string): string {
    return createHmac('sha256', this.secret)
      .update(`order-access:${orderId}`)
      .digest('hex');
  }

  isValid(orderId: string, token: string): boolean {
    const given = Buffer.from(token);
    const wanted = Buffer.from(this.token(orderId));
    return given.length === wanted.length && timingSafeEqual(given, wanted);
  }

  /** The storefront's page for an order, as tekzo-api sent people to. */
  async page(
    result: 'successful' | 'failed' | 'canceled',
    order: { id: string; number: string } | null,
  ): Promise<string> {
    const { storefrontUrl } = await this.settings.get(ORDERS_SETTINGS);
    const query = order
      ? `?${new URLSearchParams({ invoice: order.number, token: this.token(order.id) }).toString()}`
      : '';
    return `${storefrontUrl}/order/${result}${query}`;
  }
}
