import type { OrderPayment } from '@prisma/client';
import { Decimal } from 'decimal.js';
import type { RedisService } from '../../../../src/infrastructure/redis/redis.service.js';
import { BkashGateway } from '../../../../src/modules/orders/gateways/bkash.gateway.js';
import type { GatewayStart } from '../../../../src/modules/orders/gateways/gateway.js';
import { SslCommerzGateway } from '../../../../src/modules/orders/gateways/sslcommerz.gateway.js';
import type { SettingsService } from '../../../../src/modules/settings/settings.service.js';

const settings = {
  get: () =>
    Promise.resolve({
      sslcommerzSandbox: true,
      sslcommerzStoreId: 'store',
      sslcommerzStorePassword: 'secret',
      bkashSandbox: true,
      bkashUsername: 'u',
      bkashPassword: 'p',
      bkashAppKey: 'k',
      bkashAppSecret: 's',
    }),
} as unknown as SettingsService;

const input: GatewayStart = {
  tranId: 'T1',
  orderNumber: 'ORD-1',
  amount: new Decimal('500.5'),
  customer: { name: 'A', phone: '+880171', email: null, address: 'Dhaka' },
  apiUrl: 'https://api.test',
};
const payment = { tranId: 'T1', gatewayRef: 'P1' } as OrderPayment;

let answers: [string, object][];
const calls: { url: string; body: string }[] = [];

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    calls.push({
      url,
      body: new URLSearchParams(
        init?.body as string | URLSearchParams,
      ).toString(),
    });
    const found = answers.find(([part]) => url.includes(part));
    return Promise.resolve(
      found ? Response.json(found[1]) : new Response('', { status: 500 }),
    );
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('SSLCommerz', () => {
  const gateway = new SslCommerzGateway(settings);

  it('opens a payment', async () => {
    answers = [['gwprocess', { GatewayPageURL: 'https://pay' }]];
    expect(await gateway.start(input)).toEqual({ url: 'https://pay' });
    const body = new URLSearchParams(calls[0].body);
    expect(body.get('total_amount')).toBe('500.50');
    expect(body.get('ipn_url')).toBe(
      'https://api.test/api/webhooks/sslcommerz',
    );
  });

  it('says why a payment did not open', async () => {
    answers = [['gwprocess', { failedreason: 'Store closed' }]];
    await expect(gateway.start(input)).rejects.toThrow('Store closed');
  });

  it('finds the paid attempt among failed ones, of this payment only', async () => {
    const check = async (element: object[]) => {
      answers = [['merchantTransID', { APIConnect: 'DONE', element }]];
      return gateway.check(payment);
    };
    expect(
      await check([
        { tran_id: 'T1', status: 'FAILED' },
        {
          tran_id: 'T1',
          status: 'VALIDATED',
          amount: '500.50',
          bank_tran_id: 'B1',
        },
      ]),
    ).toMatchObject({ state: 'PAID', amount: '500.50', transactionId: 'B1' });
    expect((await check([{ tran_id: 'T2', status: 'VALID' }])).state).toBe(
      'PENDING',
    );
    expect((await check([{ tran_id: 'T1', status: 'CANCELLED' }])).state).toBe(
      'CANCELLED',
    );
  });

  it('does not take a refused check or an outage for an answer', async () => {
    answers = [['merchantTransID', { APIConnect: 'INVALID_REQUEST' }]];
    await expect(gateway.check(payment)).rejects.toThrow('refused');
    answers = [];
    const failed = gateway.check(payment);
    await expect(failed).rejects.toThrow('HTTP 500');
    await expect(failed).rejects.not.toThrow('secret');
  });
});

describe('bKash', () => {
  const cache = new Map<string, string>();
  const gateway = new BkashGateway(settings, {
    get: (key: string) => Promise.resolve(cache.get(key) ?? null),
    set: (key: string, value: string) =>
      Promise.resolve(void cache.set(key, value)),
  } as unknown as RedisService);
  const TOKEN: [string, object] = ['token/grant', { id_token: 'tok' }];
  const DONE = {
    transactionStatus: 'Completed',
    trxID: 'X1',
    amount: '500.50',
  };

  it('opens a payment, and signs in once', async () => {
    answers = [
      TOKEN,
      ['checkout/create', { bkashURL: 'https://bk', paymentID: 'P1' }],
    ];
    expect(await gateway.start(input)).toEqual({
      url: 'https://bk',
      gatewayRef: 'P1',
    });
    await gateway.start(input);
    expect(calls.filter((c) => c.url.includes('token/grant'))).toHaveLength(1);
  });

  it('takes the money only when the customer said yes', async () => {
    answers = [
      ['checkout/execute', DONE],
      ['payment/status', { transactionStatus: 'Initiated' }],
    ];
    expect((await gateway.check(payment, false)).state).toBe('PENDING');
    expect(await gateway.check(payment, true)).toMatchObject({
      state: 'PAID',
      transactionId: 'X1',
    });
  });

  it('asks for the status when the answer to execute is lost', async () => {
    answers = [['payment/status', DONE]];
    expect((await gateway.check(payment, true)).state).toBe('PAID');
  });
});
