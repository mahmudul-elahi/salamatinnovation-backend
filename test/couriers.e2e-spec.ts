import { randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/bcrypt';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisService } from '../src/infrastructure/redis/redis.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { SettingsService } from '../src/modules/settings/settings.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Couriers, bdcourier.com and the SMS gateway are faked:
// any other address fails the test.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const PASSWORD = 'Person@123456';

interface Call {
  url: URL;
  headers: Headers;
  body: Record<string, unknown>;
}

describe('Couriers, delivery charges, telesales, SMS codes (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const tokens = { admin: '', outsider: '', nobody: '', shopper: '' };
  type Who = keyof typeof tokens;
  const ids = {
    sale: '',
    order: '',
    branch: '',
    otherBranch: '',
    contact: '',
    shipment: '',
    account: '',
    rival: '',
    result: '',
    roles: [] as string[],
    users: [] as string[],
    areaCharge: null as null | { id: number; old: string | null },
  };
  const digits = () =>
    Math.floor(Math.random() * 1e8)
      .toString()
      .padStart(8, '0');
  const phones = {
    contact: `+88017${digits()}`,
    second: `+88018${digits()}`,
    caller: `+88019${digits()}`,
    shopper: `+88016${digits()}`,
    guest: `+88015${digits()}`,
  };
  const local = (phone: string) => `0${phone.slice(4)}`;
  const cid = `DS${tag}`;

  const calls: Call[] = [];
  /** Overrides an answer once, by path ending. */
  let next: { path: string; status: number; body: unknown } | null = null;
  let pathaoStatus = 'Pending';
  const overrides: Record<string, object> = {
    couriers: {
      pathaoSandbox: true,
      pathaoClientId: tag,
      pathaoClientSecret: 'cs',
      pathaoUsername: 'u',
      pathaoPassword: 'p',
      pathaoStoreId: '7',
      pathaoWebhookSecret: 'pathao-secret',
      pathaoWebhookIntegrationSecret: 'integration',
      steadfastApiKey: 'sk',
      steadfastSecretKey: 'ss',
      steadfastWebhookToken: 'steadfast-token',
      redxAccessToken: null,
      redxWebhookToken: null,
      bdcourierApiKey: 'bd',
    },
    sms: {
      reveApiKey: 'ak',
      reveSecretKey: 'sk',
      reveSenderId: 'SHOP',
      dailyLimit: 1_000_000,
    },
    orders: { guestPhoneCodeRequired: true },
  };

  const answer = ({ url, body }: Call): unknown => {
    const path = url.pathname.replace('/aladdin/api/v1', '');
    if (url.hostname === 'courier-api-sandbox.pathao.com') {
      const list = (prefix: string, id: number, name: string) => ({
        data: { data: [{ [`${prefix}_id`]: id, [`${prefix}_name`]: name }] },
      });
      if (path === '/issue-token') return { access_token: 'token' };
      if (path === '/stores') return list('store', 7, 'Main store');
      if (path === '/city-list') return list('city', 1, 'Dhaka');
      if (path === '/cities/1/zone-list') return list('zone', 2, 'Gulshan');
      if (path === '/zones/2/area-list') return list('area', 3, 'Gulshan 1');
      if (path === '/orders' && body.merchant_order_id) {
        return {
          data: {
            consignment_id: cid,
            order_status: 'Pending',
            delivery_fee: 70,
          },
        };
      }
      if (path === `/orders/${cid}/info`) {
        return { data: { order_status: pathaoStatus } };
      }
      if (path === '/orders/all') {
        const page = Number(url.searchParams.get('page'));
        return {
          data: {
            last_page: 2,
            data: [
              page === 1
                ? {
                    order_consignment_id: cid,
                    merchant_order_id: 'x',
                    recipient_name: 'A',
                    recipient_phone: local(phones.contact),
                    recipient_address: 'Dhaka',
                    order_amount: 100,
                    order_status: 'Pending',
                    order_updated_at: '2020-01-01 10:00:00',
                  }
                : {
                    order_consignment_id: `${cid}B`,
                    merchant_order_id: 'elsewhere',
                    recipient_name: 'B',
                    recipient_phone: local(phones.contact),
                    recipient_address: 'Khulna',
                    order_amount: '250.00',
                    order_status: 'Return',
                    order_created_at: '2026-12-01 10:00:00',
                    order_updated_at: '2026-12-03 10:00:00',
                  },
            ],
          },
        };
      }
    }
    if (url.href === 'https://api.bdcourier.com/courier-check') {
      return {
        status: 'success',
        data: {
          pathao: { name: 'Pathao', success_parcel: 7, cancelled_parcel: 3 },
          summary: { total_parcel: 10, success_parcel: 7, cancelled_parcel: 3 },
        },
      };
    }
    if (url.hostname === 'smpp.revesms.com') return { Status: '0' };
    throw new Error(`Unexpected call to ${url.href}`);
  };

  const data = (res: request.Response) => res.body?.data;
  const call = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    who: Who | null = 'admin',
  ) => {
    const req = request(app.getHttpServer())[method](`/api/${path}`);
    if (who) void req.set('Authorization', `Bearer ${tokens[who]}`);
    return req;
  };
  const send = (
    method: Parameters<typeof call>[0],
    path: string,
    body?: object,
    who: Who | null = 'admin',
  ) => call(method, path, who).send(body);
  const ok = async (req: request.Test, status = 200) => {
    const res = await req;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return data(res);
  };
  const refuse = async (req: request.Test, status: number, part = '') => {
    const res = await req;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    expect(JSON.stringify(res.body)).toContain(part);
  };
  const webhook = (body: object, secret = 'pathao-secret') =>
    call('post', 'webhooks/couriers/pathao', null)
      .set('X-PATHAO-Signature', secret)
      .send(body);
  const lastCode = () => {
    const sms = calls.findLast((c) => c.url.hostname === 'smpp.revesms.com');
    return {
      to: sms?.url.searchParams.get('toUser'),
      code: /code is (\d{6})/.exec(
        sms?.url.searchParams.get('messageContent') ?? '',
      )?.[1],
    };
  };

  beforeAll(async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const sent: Call = {
        url: new URL(input instanceof Request ? input.url : input),
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : {},
      };
      calls.push(sent);
      if (next && sent.url.pathname.endsWith(next.path)) {
        const { status, body } = next;
        next = null;
        return Response.json(body, { status });
      }
      return Response.json(answer(sent));
    });

    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(RedisThrottlerStorage)
      .useValue({
        increment: async () => ({
          totalHits: 1,
          timeToExpire: 60,
          isBlocked: false,
          timeToBlockExpire: 0,
        }),
      })
      .compile();
    app = fixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    redis = app.get(RedisService);

    // Accounts at the couriers, without touching saved settings.
    const settings = app.get(SettingsService);
    const real = settings.get.bind(settings) as (
      ...args: unknown[]
    ) => Promise<object>;
    vi.spyOn(settings, 'get').mockImplementation((async (
      group: { name: string },
      ...rest: unknown[]
    ) => ({
      ...(await real(group, ...rest)),
      ...overrides[group.name],
    })) as never);

    const login = async (email: string, password: string) =>
      data(
        await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ email, password }),
      ).accessToken as string;
    tokens.admin = await login(ADMIN.email, ADMIN.password);

    const branches = await prisma.branch.findMany({
      where: { isActive: true },
      orderBy: { code: 'asc' },
      take: 2,
    });
    ids.branch = branches[0].id;
    ids.otherBranch = branches[1].id;
    const passwordHash = await hash(PASSWORD);
    for (const [who, permissions] of [
      ['outsider', ['couriers:read', 'couriers:write', 'sales:read']],
      ['nobody', []],
    ] as const) {
      const role = await prisma.role.create({
        data: {
          name: `${tag} ${who}`,
          permissions: {
            create: permissions.map((name) => ({
              permission: { connect: { name } },
            })),
          },
        },
      });
      ids.roles.push(role.id);
      const user = await prisma.user.create({
        data: {
          email: `${tag}-${who}@example.com`,
          name: who,
          password: passwordHash,
          roleId: role.id,
          branches: { create: { branchId: ids.otherBranch } },
        },
      });
      ids.users.push(user.id);
      tokens[who] = await login(user.email, PASSWORD);
    }

    const contact = await prisma.contact.create({
      data: {
        name: `${tag} Customer`,
        phone: phones.contact,
        secondaryPhone: phones.second,
        address: 'Road 5',
        isCustomer: true,
        origin: 'POS',
        type: 'OFFLINE_CUSTOMER',
      },
    });
    ids.contact = contact.id;
    const order = await prisma.order.findFirst({ select: { id: true } });
    ids.order = order!.id;
    const sale = await prisma.sale.create({
      data: {
        number: `PS-${tag}`,
        numberValue: 0,
        branchId: ids.branch,
        customerId: contact.id,
        date: new Date('2026-12-08'),
        subTotal: 1500,
        grandTotal: 1500,
        paidAmount: 350,
        paymentStatus: 'PARTIALLY_PAID',
        address: 'House 12, Road 5, Gulshan 1',
        orderId: ids.order,
      },
    });
    ids.sale = sale.id;

    const account = async (email: string, phone: string | null) => {
      const row = await prisma.customerAccount.create({
        data: { name: 'Shopper', email, passwordHash, phone },
      });
      return row.id;
    };
    ids.account = await account(`${tag}@example.com`, null);
    ids.rival = await account(`${tag}-rival@example.com`, phones.shopper);
    tokens.shopper = (
      await ok(
        send(
          'post',
          'storefront/auth/login',
          { login: `${tag}@example.com`, password: PASSWORD },
          null,
        ),
      )
    ).token;
  }, 60_000);

  afterAll(async () => {
    if (ids.areaCharge) {
      await prisma.area.update({
        where: { id: ids.areaCharge.id },
        data: { shippingCharge: ids.areaCharge.old },
      });
    }
    await prisma.telesale.deleteMany({
      where: { customerPhone: { in: Object.values(phones) } },
    });
    await prisma.telesaleResult.deleteMany({
      where: { name: { startsWith: tag } },
    });
    await prisma.shipment.deleteMany({
      where: {
        OR: [
          { consignmentId: { startsWith: cid } },
          { consignmentId: { startsWith: tag } },
        ],
      },
    });
    await prisma.webhookEvent.deleteMany({
      where: {
        provider: { startsWith: 'courier:' },
        payload: { path: ['consignment_id'], string_starts_with: cid },
      },
    });
    await prisma.fraudCheck.deleteMany({ where: { phone: phones.contact } });
    await prisma.sale.deleteMany({ where: { id: ids.sale } });
    await prisma.contact.deleteMany({ where: { id: ids.contact } });
    await prisma.customerAccount.deleteMany({
      where: { id: { in: [ids.account, ids.rival] } },
    });
    await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
    await prisma.role.deleteMany({ where: { id: { in: ids.roles } } });
    await app.close();
    vi.restoreAllMocks();
  });

  describe('couriers', () => {
    it('lists the couriers and their places', async () => {
      const { items } = await ok(call('get', 'couriers'));
      expect(
        items.map((c: { provider: string; isConfigured: boolean }) => [
          c.provider,
          c.isConfigured,
        ]),
      ).toEqual([
        ['PATHAO', true],
        ['STEADFAST', true],
        ['REDX', false],
      ]);
      expect(
        (await ok(call('get', 'couriers/pathao/zones?parentId=1'))).items,
      ).toEqual([{ id: '2', name: 'Gulshan', detail: null }]);
      await refuse(call('get', 'couriers/pathao/zones'), 400, 'city');
      await refuse(call('get', 'couriers/pathao/thanas'), 404);
      await refuse(call('get', 'couriers/redx/areas'), 503, 'not set up');
      expect(await ok(call('get', 'couriers/redx/stores'))).toEqual({
        items: [],
        isConfigured: false,
      });
      await refuse(call('get', 'couriers', 'nobody'), 403);
    });

    it('books a sale once, with the details of the sale', async () => {
      const path = `sales/${ids.sale}/shipments`;
      const body = { provider: 'PATHAO', cityId: '1', zoneId: '2' };
      await refuse(send('post', path, body, 'outsider'), 404);
      await refuse(
        send('post', path, { ...body, zoneId: '9' }),
        400,
        'zone of Pathao',
      );
      next = {
        path: '/orders',
        status: 422,
        body: {
          message: 'Please fix',
          errors: { recipient_address: ['Too short'] },
        },
      };
      await refuse(send('post', path, body), 400, 'Too short');

      const row = await ok(send('post', path, body), 201);
      ids.shipment = row.id;
      expect(row).toMatchObject({
        consignmentId: cid,
        invoiceNumber: `PS-${tag}`,
        amount: '1150.00',
        deliveryFee: '70.00',
        state: 'BOOKED',
        area: 'Gulshan, Dhaka',
        storeName: 'Main store',
        recipientPhone: phones.contact,
      });
      expect(
        calls.findLast((c) => c.url.pathname.endsWith('/orders'))!.body,
      ).toMatchObject({
        store_id: 7,
        merchant_order_id: `PS-${tag}`,
        recipient_phone: local(phones.contact),
        amount_to_collect: 1150,
        delivery_type: 48,
        item_type: 2,
      });
      await refuse(send('post', path, body), 409, cid);
    });

    it('replaces a token Pathao no longer takes', async () => {
      next = { path: '/info', status: 401, body: {} };
      const before = calls.filter((c) =>
        c.url.pathname.endsWith('/issue-token'),
      ).length;
      const row = await ok(call('get', `shipments/${ids.shipment}/track`));
      expect(row.problem).toBeNull();
      expect(
        calls.filter((c) => c.url.pathname.endsWith('/issue-token')).length,
      ).toBe(before + 1);
    });

    it('takes genuine messages, each once', async () => {
      const message = {
        consignment_id: cid,
        merchant_order_id: `PS-${tag}`,
        event: 'order.delivered',
        timestamp: new Date().toISOString(),
      };
      await refuse(webhook(message, 'wrong'), 401);
      await refuse(webhook({ event: 'order.delivered' }), 400);
      await refuse(
        call('post', 'webhooks/couriers/redx?token=', null).send(message),
        401,
      );
      const hello = await webhook({ event: 'webhook_integration' });
      expect(hello.status).toBe(202);
      expect(
        hello.headers['x-pathao-merchant-webhook-integration-secret'],
      ).toBe('integration');

      await ok(webhook(message), 202);
      await vi.waitFor(
        async () =>
          expect(
            await prisma.shipment.findUnique({ where: { id: ids.shipment } }),
          ).toMatchObject({ state: 'DELIVERED', status: 'Delivered' }),
        { timeout: 15_000, interval: 200 },
      );
      await ok(webhook(message), 202);
      // Late news does not undo it.
      const late = {
        ...message,
        event: 'order.in-transit',
        timestamp: '2026-01-01T00:00:00Z',
      };
      await ok(webhook(late), 202);
      await vi.waitFor(
        async () =>
          expect(
            await prisma.shipmentEvent.count({
              where: { shipmentId: ids.shipment, source: 'WEBHOOK' },
            }),
          ).toBe(2),
        { timeout: 15_000, interval: 200 },
      );
      pathaoStatus = 'Delivered';
      const row = await ok(call('get', `shipments/${ids.shipment}/track`));
      expect(row.state).toBe('DELIVERED');
      expect(row.events.map((e: { status: string }) => e.status)).toEqual([
        'Delivered',
        'Pending',
        'In transit',
      ]);
    });

    it('keeps the history when the courier is down', async () => {
      next = { path: '/info', status: 500, body: { message: 'Down' } };
      const row = await ok(call('get', `shipments/${ids.shipment}/track`));
      expect(row.problem).toContain('Down');
      expect(row.events).toHaveLength(3);
      await refuse(
        call('get', `shipments/${ids.shipment}/track`, 'outsider'),
        404,
      );
    });

    it('fetches the orders made at Pathao', async () => {
      await ok(send('post', 'couriers/pathao/sync', {}), 202);
      const done = await vi.waitFor(
        async () => {
          const last = await ok(call('get', 'couriers/pathao/sync'));
          expect(last.state).toBe('DONE');
          return last;
        },
        { timeout: 15_000, interval: 200 },
      );
      expect(done).toMatchObject({ added: 1, error: null });
      const known = await prisma.shipment.findUnique({
        where: { id: ids.shipment },
      });
      expect(known!.state).toBe('DELIVERED');
      // Belongs to no sale: everybody with the permission sees it.
      const { items, meta } = await ok(
        call('get', `shipments?search=${cid}&provider=pathao,redx`, 'outsider'),
      );
      expect(meta.total).toBe(1);
      expect(items[0]).toMatchObject({
        consignmentId: `${cid}B`,
        state: 'RETURNED',
        amount: '250.00',
        bookedAt: '2026-12-01T04:00:00.000Z',
      });
      const all = await ok(call('get', `shipments?search=${cid}`));
      expect(all.meta.total).toBe(2);
      expect(all.totals.amount).toBe('1400.00');
      expect(
        (
          await ok(
            call(
              'get',
              `shipments?search=${cid}&from=2026-12-01&to=2026-12-01`,
            ),
          )
        ).meta.total,
      ).toBe(1);
    });

    it("imports Steadfast's export, again and again", async () => {
      const file = (status: string) =>
        Buffer.from(
          [
            'Order ID,Invoice,Tracking Code,Recipient Name,Recipient Phone,Recipient Address,COD Amount,Shipping Charge,Delivery Status,Payment Status,Note,Created At',
            `${tag}1,PS-${tag},T1,Rahim,${local(phones.contact)},Faridpur,"1,200",120,${status},Unpaid,-,2026-12-02 09:30:00`,
            `,PS-1,,Nobody,01700000000,X,10,0,pending,,-,`,
            `${tag}2,,,Karim,01700000000,X,abc,0,pending,,-,`,
          ].join('\n'),
        );
      const upload = (status: string) =>
        ok(
          call('post', 'couriers/steadfast/import').attach(
            'file',
            file(status),
            'orders.csv',
          ),
        );
      expect(await upload('delivered')).toMatchObject({
        total: 3,
        added: 1,
        updated: 0,
        skipped: 1,
        failedCount: 1,
        failures: [{ row: 4, errors: ['COD Amount: Not an amount'] }],
      });
      // An older file can't reopen a delivered parcel.
      expect(await upload('pending')).toMatchObject({ added: 0, updated: 0 });
      const row = await prisma.shipment.findFirst({
        where: { consignmentId: `${tag}1` },
      });
      expect(row).toMatchObject({
        saleId: ids.sale,
        state: 'DELIVERED',
        note: null,
        bookedAt: new Date('2026-12-02T03:30:00Z'),
      });
      expect(Number(row!.amount)).toBe(1200);
    });

    it('checks a phone number for fraud', async () => {
      const path = `fraud-check/${local(phones.contact)}`;
      // Delivered by Pathao and Steadfast, returned by Pathao.
      expect(await ok(call('get', path))).toMatchObject({
        source: 'OWN',
        success: 2,
        cancelled: 1,
        risk: 'WARNING',
        successRate: 67,
      });
      next = { path: '/courier-check', status: 500, body: {} };
      const failed = await ok(call('get', `${path}?live=true`));
      expect(failed).toMatchObject({ source: 'OWN' });
      expect(failed.problem).toContain('bdcourier.com');
      expect(await ok(call('get', `${path}?live=true`))).toMatchObject({
        source: 'BDCOURIER',
        success: 7,
        cancelled: 3,
        risk: 'WARNING',
      });
      const asked = calls.length;
      expect((await ok(call('get', path))).source).toBe('BDCOURIER');
      await ok(call('get', `${path}?live=true`));
      expect(calls.length).toBe(asked);
      await refuse(call('get', 'fraud-check/12'), 400);
    });

    it("shows parcels on the customer's order", async () => {
      const old = await prisma.order.findUniqueOrThrow({
        where: { id: ids.order },
      });
      await prisma.$executeRaw`UPDATE orders SET "accountId" = ${ids.account} WHERE id = ${ids.order}`;
      try {
        const order = await ok(
          call('get', `storefront/me/orders/${ids.order}`, 'shopper'),
        );
        expect(order.parcels).toContainEqual(
          expect.objectContaining({
            courier: 'Pathao',
            trackingCode: cid,
            state: 'DELIVERED',
            trackingUrl: expect.stringContaining(cid),
          }),
        );
      } finally {
        await prisma.$executeRaw`UPDATE orders SET "accountId" = ${old.accountId} WHERE id = ${ids.order}`;
      }
    });
  });

  it('sets the delivery charge of an area', async () => {
    const { items } = await ok(
      call('get', 'areas/shipping-charges?search=Dhaka&limit=1'),
    );
    const [area] = items;
    ids.areaCharge = { id: area.id, old: area.shippingCharge };
    const path = `areas/${area.id}/shipping-charge`;
    expect(
      await ok(send('patch', path, { shippingCharge: '0' })),
    ).toMatchObject({ shippingCharge: '0.00' });
    expect(
      (await ok(call('get', `areas/shipping-charges?hasCharge=true&limit=100`)))
        .items,
    ).toContainEqual(expect.objectContaining({ id: area.id }));
    expect(
      (await ok(send('patch', path, { shippingCharge: null }))).shippingCharge,
    ).toBeNull();
    await refuse(send('patch', path, {}), 400);
    await refuse(send('patch', path, { shippingCharge: '-1' }), 400);
    await refuse(
      send('patch', 'areas/shipping-charges', {
        districtId: 999_999,
        shippingCharge: '10',
      }),
      404,
    );
    await refuse(call('get', 'areas/shipping-charges', 'nobody'), 403);
    await refuse(call('get', 'settings/delivery', 'nobody'), 403);
  });

  describe('telesales', () => {
    it('knows customers by either number', async () => {
      for (const phone of [phones.contact, phones.second]) {
        expect(
          await ok(call('get', `telesales/check-number?phone=${local(phone)}`)),
        ).toMatchObject({ exists: true, customer: { id: ids.contact } });
      }
      expect(
        await ok(
          call('get', `telesales/check-number?phone=${local(phones.caller)}`),
        ),
      ).toMatchObject({ exists: false, customer: null });
    });

    it('notes a call, its result, and links the customer', async () => {
      const result = await ok(
        send('post', 'telesale-results', { name: `${tag} Visit` }),
        201,
      );
      ids.result = result.id;
      await refuse(
        send('post', 'telesale-results', { name: `${tag} Visit` }),
        409,
      );
      const row = await ok(
        send('post', 'telesales', {
          date: '2026-12-08',
          customerPhone: local(phones.caller),
          customerName: 'Caller',
          customProduct: 'Any phone',
          media: 'WhatsApp',
        }),
        201,
      );
      expect(row).toMatchObject({ isExistingCustomer: false, contactId: null });
      const product = await prisma.product.findFirstOrThrow({
        where: { deletedAt: null },
      });
      expect(
        await ok(
          send('patch', `telesales/${row.id}`, {
            customerPhone: phones.second,
            productId: product.id,
          }),
        ),
      ).toMatchObject({
        isExistingCustomer: true,
        contactId: ids.contact,
        customerName: 'Caller',
        address: 'Road 5',
        customProduct: null,
        product: { id: product.id },
      });
      expect(
        (
          await ok(
            send('patch', `telesales/${row.id}/result`, {
              resultId: result.id,
            }),
          )
        ).result.name,
      ).toBe(`${tag} Visit`);
      const { items } = await ok(
        call(
          'get',
          `telesales?resultIds=${result.id}&customerType=existing&media=whatsapp`,
        ),
      );
      expect(items.map((t: { id: string }) => t.id)).toEqual([row.id]);
      const timeline = await ok(
        call('get', `contacts/${ids.contact}/timeline?types=telesales`),
      );
      expect(timeline.items).toHaveLength(1);
      await refuse(call('delete', `telesale-results/${result.id}`), 409);
      await refuse(call('get', 'telesales', 'nobody'), 403);
      await ok(call('delete', `telesales/${row.id}`), 204);
      await refuse(call('get', `telesales/${row.id}`), 404);
      // Only a deleted call has it now.
      await ok(call('delete', `telesale-results/${result.id}`), 204);
    });
  });

  describe('SMS codes', () => {
    it('confirms the phone number of a customer', async () => {
      const phone = local(phones.shopper);
      await ok(send('post', 'storefront/me/phone', { phone }, 'shopper'));
      const { to, code } = lastCode();
      expect(to).toBe(phones.shopper.slice(1));
      await refuse(
        send('post', 'storefront/me/phone', { phone }, 'shopper'),
        429,
      );
      const confirm = (with_: string) =>
        send(
          'post',
          'storefront/me/phone/confirm',
          { phone, code: with_ },
          'shopper',
        );
      await refuse(confirm(code === '000000' ? '111111' : '000000'), 400);
      expect(await ok(confirm(code!))).toMatchObject({
        phone: phones.shopper,
        phoneVerified: true,
      });
      // It was only typed there.
      expect(
        (
          await prisma.customerAccount.findUniqueOrThrow({
            where: { id: ids.rival },
          })
        ).phone,
      ).toBeNull();
      await refuse(confirm(code!), 400);
      await refuse(
        send('post', 'storefront/me/phone', { phone }, 'shopper'),
        409,
      );
      expect(
        (
          await ok(
            send('patch', 'storefront/me', { phone: phones.caller }, 'shopper'),
          )
        ).phoneVerified,
      ).toBe(false);
    });

    it('has guests confirm theirs before ordering', async () => {
      const phone = local(phones.guest);
      // A product that does not exist, so nothing is ever ordered.
      const order = () =>
        send(
          'post',
          'storefront/orders',
          {
            items: [{ variantId: randomUUID(), quantity: 1 }],
            recipientName: 'Guest',
            recipientPhone: phone,
            street: 'Road 1',
            districtId: 1,
            paymentMethod: 'COD',
          },
          null,
        );
      expect(
        (await ok(call('get', 'storefront/order-options', null)))
          .guestPhoneCodeRequired,
      ).toBe(true);
      await refuse(
        send('post', 'storefront/guest-phone', { phone: '+14155552671' }, null),
        400,
        'Bangladeshi',
      );
      await ok(send('post', 'storefront/guest-phone', { phone }, null));
      const { code } = lastCode();
      await refuse(order(), 400, 'Confirm your phone number first');
      await ok(
        send('post', 'storefront/guest-phone/confirm', { phone, code }, null),
      );
      expect(await redis.get(`guest_phone:${phones.guest}`)).toBe('1');
      const passed = await order();
      expect(passed.status).not.toBe(201);
      expect(JSON.stringify(passed.body)).not.toContain(
        'Confirm your phone number',
      );
    });
  });
});
