import {
  BadGatewayException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { type OrderPayment, OrderPaymentMethod } from '@prisma/client';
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

const NAME = 'SSLCommerz';

@Injectable()
export class SslCommerzGateway implements PaymentGateway {
  readonly name = OrderPaymentMethod.SSLCOMMERZ;

  constructor(private readonly settings: SettingsService) {}

  async isConfigured(): Promise<boolean> {
    const s = await this.settings.get(ORDERS_SETTINGS);
    return Boolean(s.sslcommerzStoreId && s.sslcommerzStorePassword);
  }

  async start(input: GatewayStart): Promise<{ url: string }> {
    const { domain, storeId, password } = await this.config();
    const { customer, apiUrl } = input;
    const back = `${apiUrl}/api/storefront/payments/sslcommerz`;
    const answer = await callGateway(NAME, `${domain}/gwprocess/v4/api.php`, {
      method: 'POST',
      body: new URLSearchParams({
        store_id: storeId,
        store_passwd: password,
        total_amount: input.amount.toFixed(2),
        currency: 'BDT',
        tran_id: input.tranId,
        success_url: `${back}/success`,
        fail_url: `${back}/fail`,
        cancel_url: `${back}/cancel`,
        ipn_url: `${apiUrl}/api/webhooks/sslcommerz`,
        cus_name: customer.name,
        cus_email: customer.email ?? 'N/A',
        cus_add1: customer.address,
        cus_city: 'N/A',
        cus_postcode: 'N/A',
        cus_country: 'Bangladesh',
        cus_phone: customer.phone,
        shipping_method: 'NO',
        product_name: input.orderNumber,
        product_category: 'Goods',
        product_profile: 'physical-goods',
        value_a: input.orderNumber,
      }),
    });
    const url = text(answer.GatewayPageURL);
    if (!url) {
      throw new BadGatewayException(
        `SSLCommerz did not start the payment: ${text(answer.failedreason) ?? 'no reason given'}`,
      );
    }
    return { url };
  }

  /** Every attempt the customer made on the payment page, by our tran_id. */
  async check(payment: OrderPayment): Promise<GatewayAnswer> {
    const { domain, storeId, password } = await this.config();
    const query = new URLSearchParams({
      tran_id: payment.tranId,
      store_id: storeId,
      store_passwd: password,
      format: 'json',
    });
    const answer = await callGateway(
      NAME,
      `${domain}/validator/api/merchantTransIDvalidationAPI.php?${query.toString()}`,
    );
    if (answer.APIConnect !== 'DONE') {
      throw new BadGatewayException(
        `SSLCommerz refused the status check (${text(answer.APIConnect) ?? 'no answer'}).`,
      );
    }
    const attempts = (
      Array.isArray(answer.element) ? (answer.element as Json[]) : []
    ).filter((a) => a.tran_id === payment.tranId);
    const status = (a: Json) => text(a.status) ?? '';
    const paid = attempts.find((a) =>
      ['VALID', 'VALIDATED'].includes(status(a)),
    );
    if (paid) {
      return {
        state: 'PAID',
        amount: text(paid.amount),
        transactionId: text(paid.bank_tran_id),
        raw: paid,
      };
    }
    const last = attempts[0];
    if (!last) return { state: 'PENDING', raw: {} };
    const state =
      status(last) === 'CANCELLED'
        ? 'CANCELLED'
        : ['FAILED', 'EXPIRED', 'UNATTEMPTED'].includes(status(last))
          ? 'FAILED'
          : 'PENDING';
    return { state, raw: last };
  }

  private async config() {
    const s = await this.settings.get(ORDERS_SETTINGS);
    if (!s.sslcommerzStoreId || !s.sslcommerzStorePassword) {
      throw new ServiceUnavailableException('Card payment is not set up.');
    }
    return {
      domain: s.sslcommerzSandbox
        ? 'https://sandbox.sslcommerz.com'
        : 'https://securepay.sslcommerz.com',
      storeId: s.sslcommerzStoreId,
      password: s.sslcommerzStorePassword,
    };
  }
}
