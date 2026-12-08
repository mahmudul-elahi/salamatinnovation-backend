import type { RedisService } from '../../../../src/infrastructure/redis/redis.service.js';
import { PathaoCourier } from '../../../../src/modules/couriers/adapters/pathao.js';
import { RedxCourier } from '../../../../src/modules/couriers/adapters/redx.js';
import { SteadfastCourier } from '../../../../src/modules/couriers/adapters/steadfast.js';
import {
  type Booking,
  callCourier,
  courierTime,
  localPhone,
  sameSecret,
  stateOf,
} from '../../../../src/modules/couriers/courier.js';
import { riskOf } from '../../../../src/modules/couriers/fraud-check.service.js';
import type { SettingsService } from '../../../../src/modules/settings/settings.service.js';

const settings = {
  get: () =>
    Promise.resolve({
      steadfastApiKey: 'key',
      steadfastSecretKey: 'secret',
      steadfastWebhookToken: 'token',
      redxSandbox: false,
      redxAccessToken: 'jwt',
      redxStoreId: '4',
      redxWebhookToken: 'token',
    }),
} as unknown as SettingsService;
const redis = {
  getJson: () => Promise.resolve(null),
  setJson: () => Promise.resolve(),
} as unknown as RedisService;

const booking: Booking = {
  invoiceNumber: 'PS-000123',
  recipientName: 'Rahim',
  phone: '01712345678',
  address: 'House 1',
  district: 'Faridpur',
  thana: 'Sadar',
  areaId: '12',
  itemType: 'PARCEL',
  deliveryType: 'HOME',
  quantity: 2,
  weightKg: 0.75,
  amount: 1150,
  value: 1500,
  isExchange: true,
  itemDescription: 'Charger',
};

const answers = (byPath: Record<string, unknown>) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const { pathname } = new URL(input as string);
    const key = Object.keys(byPath).find((path) => pathname.endsWith(path));
    return Response.json(byPath[key!]);
  });

afterEach(() => vi.restoreAllMocks());

describe('stateOf', () => {
  it.each([
    ['Pending', 'BOOKED'],
    ['in_review', 'BOOKED'],
    ['Pickup Requested', 'BOOKED'],
    ['Assigned for pickup', 'BOOKED'],
    ['pickup-pending', 'BOOKED'],
    ['Picked', 'IN_TRANSIT'],
    ['At the sorting hub', 'IN_TRANSIT'],
    ['In transit', 'IN_TRANSIT'],
    ['ready-for-delivery', 'IN_TRANSIT'],
    ['delivered_approval_pending', 'IN_TRANSIT'],
    ['cancelled_approval_pending', 'IN_TRANSIT'],
    ['Pickup Failed', 'ON_HOLD'],
    ['agent-hold', 'ON_HOLD'],
    ['Delivery failed', 'ON_HOLD'],
    ['Delivered', 'DELIVERED'],
    ['exchanged', 'DELIVERED'],
    ['partial_delivered', 'PARTIAL'],
    ['Partial delivery', 'PARTIAL'],
    ['Return', 'RETURNED'],
    ['agent-returning', 'RETURNED'],
    ['Pickup Cancel', 'CANCELLED'],
    ['cancelled', 'CANCELLED'],
    ['something new', null],
  ])('%s is %s', (status, state) => expect(stateOf(status)).toBe(state));
});

describe('helpers', () => {
  it('reads times without a zone as Bangladeshi', () => {
    expect(courierTime('2026-12-08 06:30:00')?.toISOString()).toBe(
      '2026-12-08T00:30:00.000Z',
    );
    expect(courierTime('2026-12-08T06:30:00Z')?.toISOString()).toBe(
      '2026-12-08T06:30:00.000Z',
    );
    expect(courierTime('2026-12-08')?.toISOString()).toBe(
      '2026-12-07T18:00:00.000Z',
    );
    expect(courierTime('soon')).toBeUndefined();
  });

  it('gives couriers 11-digit mobile numbers', () => {
    expect(localPhone('+8801712345678')).toBe('01712345678');
    expect(() => localPhone('+14155552671')).toThrow('Bangladeshi');
  });

  it('never accepts a missing secret', () => {
    expect(sameSecret('a', 'a')).toBe(true);
    expect(sameSecret('a', 'b')).toBe(false);
    expect(sameSecret(null, undefined)).toBe(false);
    expect(sameSecret('', '')).toBe(false);
  });

  it('reads an error inside a 200 answer', async () => {
    answers({ '/x': { status: 400, message: 'No', errors: { a: ['Bad'] } } });
    await expect(
      callCourier('Steadfast', 'https://example.com/x', { headers: {} }),
    ).rejects.toThrow('Steadfast: No Bad');
  });
});

describe('riskOf', () => {
  it.each([
    [0, 0, 'SAFE'],
    [81, 19, 'SAFE'],
    [80, 20, 'WARNING'],
    [51, 49, 'WARNING'],
    [1, 1, 'DANGER'],
    [0, 1, 'DANGER'],
  ])('%i taken, %i not: %s', (success, cancelled, risk) =>
    expect(riskOf(success, cancelled)).toBe(risk),
  );
});

describe('Pathao', () => {
  const courier = new PathaoCourier(settings, redis);

  it('reads new and old messages', () => {
    expect(
      courier.parse({
        consignment_id: 'D1',
        event: 'order.at-the-sorting-hub',
        delivery_fee: 83.46,
        updated_at: '2026-12-08 06:30:00',
      }),
    ).toMatchObject({
      consignmentId: 'D1',
      status: 'At the sorting hub',
      deliveryFee: '83.46',
      at: new Date('2026-12-08T00:30:00Z'),
    });
    expect(
      courier.parse({
        invoice_id: 'PS-1',
        order_status: 'Delivered',
        billing_status: 'Paid',
        discount: 5,
        promo_discount: '2.5',
      }),
    ).toMatchObject({
      invoiceNumber: 'PS-1',
      status: 'Delivered',
      paymentStatus: 'Paid',
      discount: '7.50',
    });
  });

  it('money and other changes are no status', () => {
    expect(courier.parse({ event: 'order.paid' })).toMatchObject({
      status: undefined,
      paymentStatus: 'Paid',
    });
    expect(courier.parse({ event: 'order.updated' }).status).toBeUndefined();
  });
});

describe('Steadfast', () => {
  const courier = new SteadfastCourier(settings, redis);

  it('books', async () => {
    const fetch = answers({
      '/create_order': {
        status: 200,
        consignment: { consignment_id: 99, tracking_code: 'T99' },
      },
    });
    await expect(courier.book(booking)).resolves.toMatchObject({
      consignmentId: '99',
      trackingCode: 'T99',
      status: 'in_review',
      area: 'Sadar, Faridpur',
    });
    const init = fetch.mock.calls[0][1]!;
    expect(new Headers(init.headers).get('Api-Key')).toBe('key');
    expect(JSON.parse(init.body as string)).toMatchObject({
      invoice: 'PS-000123',
      recipient_address: 'House 1, Sadar, Faridpur',
      cod_amount: 1150,
      delivery_type: 0,
      exchange: 1,
    });
  });

  it('refuses long addresses and foreign messages', async () => {
    await expect(
      courier.book({ ...booking, address: 'x'.repeat(250) }),
    ).rejects.toThrow('250');
    const from = (authorization?: string) =>
      courier.isGenuine({ body: {}, headers: { authorization } });
    await expect(from('Bearer token')).resolves.toBe(true);
    await expect(from('Bearer nope')).resolves.toBe(false);
    await expect(from()).resolves.toBe(false);
  });
});

describe('RedX', () => {
  const courier = new RedxCourier(settings, redis);

  it('books in grams, with the area by name', async () => {
    const fetch = answers({
      '/areas': { areas: [{ id: 12, name: 'Mirpur' }] },
      '/pickup/stores': { pickup_stores: [{ id: 4, name: 'Shop' }] },
      '/parcel': { tracking_id: '26A' },
    });
    await expect(courier.book(booking)).resolves.toMatchObject({
      consignmentId: '26A',
      area: 'Mirpur',
      storeName: 'Shop',
    });
    const [url, init] = fetch.mock.calls.at(-1)!;
    expect(url).toBe('https://openapi.redx.com.bd/v1.0.0-beta/parcel');
    expect(new Headers(init!.headers).get('API-ACCESS-TOKEN')).toBe(
      'Bearer jwt',
    );
    expect(JSON.parse(init!.body as string)).toMatchObject({
      delivery_area: 'Mirpur',
      delivery_area_id: 12,
      cash_collection_amount: '1150',
      parcel_weight: 750,
      pickup_store_id: 4,
    });
    await expect(courier.book({ ...booking, areaId: '1' })).rejects.toThrow(
      'area',
    );
  });

  it('reads its messages', () => {
    expect(
      courier.parse({
        tracking_number: '26A',
        invoice_number: 'PS-1',
        status: 'delivered',
        message_en: 'Parcel is delivered',
      }),
    ).toMatchObject({
      consignmentId: '26A',
      invoiceNumber: 'PS-1',
      status: 'delivered',
      message: 'Parcel is delivered',
    });
  });
});
