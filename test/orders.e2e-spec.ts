import { randomBytes } from 'node:crypto';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/bcrypt';
import {
  ContactOrigin,
  ContactType,
  type OrderPayment,
  PaymentMethodType,
} from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { MailService } from '../src/infrastructure/mail/mail.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { ACTIVE_IDS_CACHE_KEY } from '../src/modules/branches/branches.service.js';
import { BkashGateway } from '../src/modules/orders/gateways/bkash.gateway.js';
import type { GatewayAnswer } from '../src/modules/orders/gateways/gateway.js';
import { SslCommerzGateway } from '../src/modules/orders/gateways/sslcommerz.gateway.js';
import { OrderWebhooks } from '../src/modules/orders/services/order-webhooks.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Works in two branches of its own; the payment
// gateways and the mail server are stand-ins.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const PASSWORD = 'Person@123456';

describe('Orders and storefront (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const TAG = tag.toUpperCase();
  const tokens = { admin: '', viewer: '', shopper: '' };
  type Who = keyof typeof tokens;
  const ids = {
    a: '',
    b: '',
    cash: '',
    customer: '',
    supplier: '',
    phone: '',
    cover: '',
    gift: '',
    care: '',
    district: 0,
  };
  let keys = 0;
  /** The shopper's order, from checkout to delivery. */
  let orderId = '';
  const S = (n: number) => `${TAG}-S${n}`;
  const newPhone = () =>
    `+88017${Math.floor(Math.random() * 1e8)
      .toString()
      .padStart(8, '0')}`;
  const shopper = {
    name: `${tag} Shopper`,
    email: `${tag}-shopper@example.com`,
    phone: newPhone(),
    password: PASSWORD,
  };

  /** What the gateways say about a payment; by default, not paid yet. */
  const paid = new Map<string, Partial<GatewayAnswer>>();
  let checks = 0;
  const gateway = (name: string) => ({
    name,
    isConfigured: () => Promise.resolve(true),
    start: ({ tranId }: { tranId: string }) =>
      Promise.resolve({
        url: `https://pay.test/${tranId}`,
        ...(name === 'BKASH' && { gatewayRef: `BK-${tranId}` }),
      }),
    check: (payment: OrderPayment) => {
      checks += 1;
      return Promise.resolve({
        state: 'PENDING',
        raw: {},
        ...paid.get(payment.tranId),
      });
    },
  });
  const mails: { to: string; text: string }[] = [];

  const data = (res: request.Response) => res.body?.data;
  const send = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    body?: object,
    who: Who | null = 'admin',
    branchId?: string,
  ) => {
    const call = request(app.getHttpServer())
      [method](`/api/${path}`)
      .set('Idempotency-Key', `${tag}-${++keys}`);
    if (who) void call.set('Authorization', `Bearer ${tokens[who]}`);
    if (branchId) void call.set('X-Branch-Id', branchId);
    return call.send(body);
  };
  const ok = async (call: request.Test, status = 200) => {
    const res = await call;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return data(res);
  };
  const refuse = async (call: request.Test, status: number, part = '') => {
    const res = await call;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    expect(JSON.stringify(res.body)).toContain(part);
  };

  const delivery = (more: object = {}) => ({
    recipientName: `${tag} Receiver`,
    recipientPhone: shopper.phone,
    street: 'House 1, Road 2',
    districtId: ids.district,
    paymentMethod: 'COD',
    ...more,
  });
  const guest = (items: object[], more: object = {}) =>
    ok(
      send('post', 'storefront/orders', { ...delivery(more), items }, null),
      201,
    );
  const act = (id: string, action: string, more: object = {}) =>
    send('post', `orders/${id}/status`, { action, ...more });
  const codeFor = (to: string) =>
    /\b\d{6}\b/.exec(mails.findLast((m) => m.to === to)!.text)![0];
  const lastPayment = (orderId: string) =>
    prisma.orderPayment.findFirstOrThrow({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
    });

  beforeAll(async () => {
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
      .overrideProvider(SslCommerzGateway)
      .useValue(gateway('SSLCOMMERZ'))
      .overrideProvider(BkashGateway)
      .useValue(gateway('BKASH'))
      .overrideProvider(MailService)
      .useValue({
        isConfigured: () => Promise.resolve(true),
        send: (to: string, mail: { subject: string; text?: string }) => {
          mails.push({
            to,
            text: JSON.stringify(mail).replace(/#[0-9a-f]{6}/gi, ''),
          });
          return Promise.resolve();
        },
      })
      .compile();
    app = fixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    for (const key of ['a', 'b'] as const) {
      const code = `${TAG}-${key.toUpperCase()}`;
      ids[key] = (
        await prisma.branch.create({
          data: {
            code,
            slug: code.toLowerCase(),
            name: `${tag} Branch ${key}`,
            timezone: 'Asia/Dhaka',
          },
        })
      ).id;
    }
    await app
      .get<{ del(key: string): Promise<unknown> }>(CACHE_MANAGER)
      .del(ACTIVE_IDS_CACHE_KEY);
    ids.district = (
      await prisma.district.findFirstOrThrow({ where: { name: 'Dhaka' } })
    ).id;
    ids.cash = (
      await prisma.paymentMethod.create({
        data: { name: `${tag} Cash`, type: PaymentMethodType.CASH },
      })
    ).id;
    const contact = async (name: string, isSupplier: boolean) =>
      (
        await prisma.contact.create({
          data: {
            name: `${tag} ${name}`,
            phone: newPhone(),
            isCustomer: !isSupplier,
            isSupplier,
            origin: ContactOrigin.PEOPLE_CUSTOMER,
            type: isSupplier
              ? ContactType.SUPPLIER
              : ContactType.OFFLINE_CUSTOMER,
          },
        })
      ).id;
    ids.customer = await contact('Customer', false);
    ids.supplier = await contact('Supplier', true);

    const read = await prisma.permission.findUniqueOrThrow({
      where: { name: 'orders:read' },
    });
    await prisma.user.create({
      data: {
        email: `${tag}-viewer@example.com`,
        password: await hash(PASSWORD),
        name: `${tag} Viewer`,
        branches: { create: [{ branchId: ids.b }] },
        role: {
          create: {
            name: `${tag} Viewer`,
            permissions: { create: [{ permissionId: read.id }] },
          },
        },
      },
    });
    const login = async (email: string, password: string) =>
      (await ok(send('post', 'auth/login', { email, password }, null)))
        .accessToken as string;
    tokens.admin = await login(ADMIN.email, ADMIN.password);
    tokens.viewer = await login(`${tag}-viewer@example.com`, PASSWORD);

    const category = await ok(
      send('post', 'categories', { name: `${tag} Goods` }),
      201,
    );
    const product = async (name: string, tracking: string, price: string) => {
      const row = await ok(
        send('post', 'products', {
          name: `${tag} ${name}`,
          categoryId: category.id,
          tracking,
          variants: [
            {
              sku: `${TAG}-${name.toUpperCase()}`,
              attributeValueIds: [],
              maxRetailPrice: price,
              discountFixed: name === 'Phone' ? '100' : undefined,
            },
          ],
        }),
        201,
      );
      await prisma.product.update({
        where: { id: row.id },
        data: { isOnline: true, bookingAmount: name === 'Phone' ? 200 : null },
      });
      return { id: row.id as string, variantId: row.variants[0].id as string };
    };
    const phone = await product('Phone', 'SERIAL', '1500');
    const cover = await product('Cover', 'NONE', '100');
    const gift = await product('Gift', 'NONE', '50');
    ids.phone = phone.variantId;
    ids.cover = cover.variantId;
    ids.gift = gift.variantId;
    ids.care = (
      await prisma.carePlan.create({
        data: {
          name: `${tag} Care`,
          percent: 10,
          products: { create: [{ productId: phone.id }] },
        },
      })
    ).id;
    await prisma.giftRule.create({
      data: {
        productId: phone.id,
        items: { create: { productId: gift.id } },
      },
    });
    const buy = (branchId: string, serials: number[], covers: number) =>
      ok(
        send(
          'post',
          'purchases',
          {
            supplierId: ids.supplier,
            items: [
              {
                variantId: ids.phone,
                serials: serials.map(S),
                unitPrice: '1000',
              },
              { variantId: ids.cover, quantity: covers, unitPrice: '40' },
              { variantId: ids.gift, quantity: 5, unitPrice: '10' },
            ],
          },
          'admin',
          branchId,
        ),
        201,
      );
    await buy(ids.a, [1, 2, 3, 4], 5);
    await buy(ids.b, [11, 12], 3);
  });

  afterAll(async () => {
    if (prisma) {
      const branchId = { in: [ids.a, ids.b].filter(Boolean) };
      const variantId = { in: [ids.phone, ids.cover, ids.gift] };
      const contacts = await prisma.contact.findMany({
        where: {
          OR: [{ name: { startsWith: tag } }, { phone: shopper.phone }],
        },
        select: { id: true },
      });
      const customerId = { in: contacts.map((c) => c.id) };
      await prisma.sale.deleteMany({ where: { branchId } });
      await prisma.orderConfirmation.deleteMany({
        where: { order: { customerId } },
      });
      await prisma.order.deleteMany({ where: { customerId } });
      await prisma.orderConfirmationOption.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.customerAccount.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.webhookEvent.deleteMany({
        where: { payload: { path: ['tag'], equals: tag } },
      });
      await prisma.warrantyRequest.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.purchase.deleteMany({ where: { branchId } });
      await prisma.payment.deleteMany({ where: { branchId } });
      await prisma.journalEntry.deleteMany({
        where: { branchId, reversalOfId: { not: null } },
      });
      await prisma.journalEntry.deleteMany({ where: { branchId } });
      await prisma.stockMovement.deleteMany({ where: { variantId } });
      await prisma.stockLevel.deleteMany({ where: { variantId } });
      await prisma.serialUnit.deleteMany({ where: { variantId } });
      await prisma.carePlan.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.giftRule.deleteMany({
        where: { product: { name: { startsWith: tag } } },
      });
      await prisma.product.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.category.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.contact.deleteMany({ where: { id: customerId } });
      await prisma.paymentMethod.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.account.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.user.deleteMany({ where: { email: { startsWith: tag } } });
      await prisma.role.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.branch.deleteMany({ where: { id: branchId } });
    }
    await app?.close();
  });

  describe('customers', () => {
    it('registers, signs in by phone, and keeps staff and customers apart', async () => {
      const path = 'storefront/auth/register';
      await ok(send('post', path, shopper, null), 201);
      await refuse(send('post', path, shopper, null), 409);
      await refuse(
        send(
          'post',
          'storefront/auth/login',
          { login: shopper.phone, password: 'wrong-password' },
          null,
        ),
        401,
      );
      const { token } = await ok(
        send(
          'post',
          'storefront/auth/login',
          {
            login: shopper.phone.replace('+880', '0'),
            password: PASSWORD,
          },
          null,
        ),
      );
      tokens.shopper = token;
      const me = await ok(send('get', 'storefront/me', undefined, 'shopper'));
      expect(me).toMatchObject({ phone: shopper.phone, emailVerified: false });
      await refuse(send('get', 'storefront/me', undefined, 'admin'), 401);
      await refuse(send('get', 'orders', undefined, 'shopper'), 401);
    });

    it('shows guest orders only after the email is confirmed', async () => {
      const { order } = await guest([{ variantId: ids.cover, quantity: 1 }], {
        email: shopper.email,
      });
      const mine = () =>
        ok(send('get', 'storefront/me/orders', undefined, 'shopper'));
      expect((await mine()).items).toHaveLength(0);
      await ok(
        send(
          'post',
          'storefront/me/email',
          { email: shopper.email },
          'shopper',
        ),
      );
      const confirm = (code: string) =>
        send(
          'post',
          'storefront/me/email/confirm',
          { email: shopper.email, code },
          'shopper',
        );
      const code = codeFor(shopper.email);
      await refuse(confirm(code === '000000' ? '000001' : '000000'), 400);
      expect((await ok(confirm(code))).emailVerified).toBe(true);
      expect((await mine()).items[0].id).toBe(order.id);
      await ok(act(order.id, 'cancel'));
      await ok(send('delete', `orders/${order.id}`), 204);
      expect((await mine()).items).toHaveLength(0);
    });

    it('resets a password with a code and ends old sessions', async () => {
      const old = tokens.shopper;
      await ok(
        send(
          'post',
          'storefront/auth/forgot-password',
          { email: shopper.email },
          null,
        ),
      );
      const body = {
        email: shopper.email,
        code: codeFor(shopper.email),
        password: `${PASSWORD}2`,
      };
      const path = 'storefront/auth/reset-password';
      tokens.shopper = (await ok(send('post', path, body, null))).token;
      await refuse(send('post', path, body, null), 400);
      await request(app.getHttpServer())
        .get('/api/storefront/me')
        .set('Authorization', `Bearer ${old}`)
        .expect(401);
    });

    it('keeps one default address, and only its own', async () => {
      const add = (label: string, isDefault?: boolean) =>
        ok(
          send(
            'post',
            'storefront/me/addresses',
            { label, street: label, districtId: ids.district, isDefault },
            'shopper',
          ),
          201,
        );
      const home = await add('Home');
      expect(home.isDefault).toBe(true);
      const office = await add('Office', true);
      const { items } = await ok(
        send('get', 'storefront/me/addresses', undefined, 'shopper'),
      );
      expect(
        items.map((a: { id: string; isDefault: boolean }) => [
          a.id,
          a.isDefault,
        ]),
      ).toEqual([
        [office.id, true],
        [home.id, false],
      ]);
      await ok(
        send(
          'delete',
          `storefront/me/addresses/${home.id}`,
          undefined,
          'shopper',
        ),
        204,
      );
    });
  });

  describe('cart and checkout', () => {
    it('fills the cart, refuses what is not in stock, and checks out', async () => {
      const add = (body: object) =>
        send('post', 'storefront/me/cart', body, 'shopper');
      await refuse(add({ variantId: ids.cover, quantity: 9 }), 400, 'Only 8');
      await refuse(
        add({ variantId: ids.cover, quantity: 1, carePlanId: ids.care }),
        400,
        'care plan',
      );
      await ok(
        add({
          variantId: ids.phone,
          quantity: 1,
          carePlanId: ids.care,
          giftVariantId: ids.gift,
        }),
        201,
      );
      const { items } = await ok(
        add({ variantId: ids.cover, quantity: 1 }),
        201,
      );
      await ok(
        send(
          'patch',
          `storefront/me/cart/${items[1].id}`,
          { isSelected: false },
          'shopper',
        ),
      );
      await ok(
        send(
          'put',
          `storefront/me/wishlist/${ids.phone}`,
          undefined,
          'shopper',
        ),
        204,
      );

      const placed = await ok(
        send('post', 'storefront/me/orders', delivery(), 'shopper'),
        201,
      );
      // 1500 - 100, 10% care, Dhaka delivery.
      const shipping = Number(placed.order.shippingCharge);
      expect(placed.order).toMatchObject({
        status: 'PENDING',
        goodsTotal: '1400.00',
        careTotal: '140.00',
        grandTotal: (1540 + shipping).toFixed(2),
      });
      expect(placed.order.sales).toBeUndefined();
      expect(placed.paymentUrl).toBeNull();
      orderId = placed.order.id;
      await vi.waitFor(() =>
        expect(
          mails.some(
            (m) =>
              m.to === shopper.email && m.text.includes(placed.order.number),
          ),
        ).toBe(true),
      );

      const { customer } = await ok(send('get', `orders/${placed.order.id}`));
      const tab = (name: string) =>
        ok(send('get', `contacts/${customer.id}/${name}`));
      expect((await tab('cart')).items).toHaveLength(1);
      expect((await tab('wishlist')).items[0].price).toBe('1400.00');
      expect((await tab('orders')).items).toHaveLength(1);
      const dashboard = await ok(
        send('get', 'storefront/me/dashboard', undefined, 'shopper'),
      );
      expect(dashboard).toMatchObject({ activeOrders: 1, cartItems: 1 });
      // The cover is still unticked.
      await refuse(
        send('post', 'storefront/me/orders', delivery(), 'shopper'),
        400,
        'Choose something',
      );
    });

    it('opens a guest order with its token only', async () => {
      const { order, token } = await guest([
        { variantId: ids.cover, quantity: 1 },
      ]);
      const path = `storefront/orders/${order.number}`;
      await ok(send('get', `${path}?token=${token}`, undefined, null));
      await refuse(
        send('get', `${path}?token=${'0'.repeat(64)}`, undefined, null),
        404,
      );
      const pdf = await send(
        'get',
        `${path}/invoice?token=${token}`,
        undefined,
        null,
      );
      expect(pdf.headers['content-type']).toContain('application/pdf');
      expect(
        Object.keys(
          await ok(
            send(
              'get',
              `storefront/order-tracking/${order.number}`,
              undefined,
              null,
            ),
          ),
        ).sort(),
      ).toEqual(['number', 'status', 'statusLabel', 'updatedAt']);
      await ok(act(order.id, 'cancel'));
    });

    it('takes a warranty request without signing in', async () => {
      const { number } = await ok(
        send(
          'post',
          'storefront/warranty-requests',
          { name: `${tag} Someone`, phone: newPhone(), message: 'Broken' },
          null,
        ),
        201,
      );
      expect(number).toBeTruthy();
    });
  });

  describe('online payments', () => {
    it('counts the same notification once, and never trusts its text', async () => {
      const { order, paymentUrl } = await guest(
        [{ variantId: ids.phone, quantity: 1 }],
        { paymentMethod: 'SSLCOMMERZ', bookingOnly: true },
      );
      const payment = await lastPayment(order.id);
      expect(paymentUrl).toContain(payment.tranId);
      expect(payment.amount.toFixed(2)).toBe('200.00');
      const ipn = (status: string) =>
        request(app.getHttpServer())
          .post('/api/webhooks/sslcommerz')
          .type('form')
          .send({ tran_id: payment.tranId, status, val_id: 'V1', tag })
          .expect(200);
      const handled = async (status: string) => {
        const event = await prisma.webhookEvent.findFirstOrThrow({
          where: { externalId: `${payment.tranId}:${status}:V1` },
        });
        await app.get(OrderWebhooks).handle(event.id);
      };
      // Says paid; the gateway does not.
      await ipn('VALID');
      await handled('VALID');
      expect((await ok(send('get', `orders/${order.id}`))).paidAmount).toBe(
        '0.00',
      );

      paid.set(payment.tranId, {
        state: 'PAID',
        amount: '200.00',
        transactionId: 'BANK-1',
      });
      await ipn('VALIDATED');
      await handled('VALIDATED');
      await ipn('VALIDATED');
      await handled('VALIDATED');
      const before = checks;
      // A browser return after it is settled asks nobody and adds nothing.
      const back = await request(app.getHttpServer())
        .post('/api/storefront/payments/sslcommerz/success')
        .type('form')
        .send({ tran_id: payment.tranId });
      expect(back.status).toBe(303);
      expect(back.headers.location).toContain('/order/successful?invoice=');
      expect(checks).toBe(before);
      const row = await ok(send('get', `orders/${order.id}`));
      expect(row).toMatchObject({
        paidAmount: '200.00',
        paymentStatus: 'PARTIALLY_PAID',
      });
      expect(
        await prisma.webhookEvent.count({
          where: { externalId: { startsWith: payment.tranId } },
        }),
      ).toBe(2);

      await refuse(send('delete', `orders/${order.id}`), 409, 'refund');
      await ok(
        send('post', `orders/${order.id}/payments/${payment.id}/refund`),
      );
      await ok(act(order.id, 'cancel'));
    });

    it('keeps money paid for an order cancelled meanwhile', async () => {
      const { order } = await guest([{ variantId: ids.cover, quantity: 1 }], {
        paymentMethod: 'BKASH',
      });
      const payment = await lastPayment(order.id);
      await ok(act(order.id, 'cancel'));
      paid.set(payment.tranId, { state: 'PAID', transactionId: 'TRX1' });
      const back = await request(app.getHttpServer()).get(
        `/api/storefront/payments/bkash/callback?paymentID=${payment.gatewayRef}&status=success`,
      );
      expect(back.headers.location).toContain('/order/successful');
      const row = await ok(send('get', `orders/${order.id}`));
      expect(row).toMatchObject({
        status: 'CANCELLED',
        paidAmount: order.grandTotal,
      });
    });
  });

  describe('staff', () => {
    const order = () => ok(send('get', `orders/${orderId}`));

    it('needs the permissions', async () => {
      await ok(send('get', 'orders', undefined, 'viewer'));
      const body = { action: 'confirm' };
      await refuse(
        send('post', `orders/${orderId}/status`, body, 'viewer'),
        403,
      );
    });

    it('edits lines before approval and keeps the totals right', async () => {
      const added = await ok(
        send('post', `orders/${orderId}/items`, {
          variantId: ids.cover,
          quantity: 1,
        }),
        201,
      );
      expect(added.goodsTotal).toBe('1500.00');
      const cover = added.items[1].id;
      const more = await ok(
        send('patch', `orders/${orderId}/items/${cover}`, { quantity: 3 }),
      );
      expect(more.goodsTotal).toBe('1700.00');
      const phone = more.items[0].id;
      // Two phones: care follows, at the agreed percentage.
      const two = await ok(
        send('patch', `orders/${orderId}/items/${phone}`, { quantity: 2 }),
      );
      expect(two).toMatchObject({ goodsTotal: '3100.00', careTotal: '280.00' });
      expect(two.items[0].gift.id).toBe(ids.gift);
      const free = await ok(
        send('patch', `orders/${orderId}`, { shippingCharge: '0' }),
      );
      expect(free.grandTotal).toBe('3380.00');

      // An agreed price, then back: the discount is off the price.
      const line = (body: object) =>
        send('patch', `orders/${orderId}/items/${cover}`, body);
      const agreed = await ok(line({ unitPrice: '90', unitDiscount: '10' }));
      expect(agreed.items[1]).toMatchObject({
        unitPrice: '90.00',
        unitDiscount: '10.00',
      });
      expect(agreed.goodsTotal).toBe('3040.00');
      await refuse(line({ unitDiscount: '91' }), 400, 'more than unitPrice');
      const back = await ok(line({ unitPrice: '100', unitDiscount: '0' }));
      expect(back.grandTotal).toBe('3380.00');
    });

    it('sets stock aside, so the counter cannot sell it', async () => {
      // Branch B holds two phones and three covers: just enough.
      await ok(act(orderId, 'confirm', { branchId: ids.b }));
      const moved = (branchId: string | null) =>
        ok(send('put', `orders/${orderId}/reservation`, { branchId }));
      expect((await moved(null)).branch).toBeNull();
      expect((await moved(ids.b)).branch.id).toBe(ids.b);
      const sell = () =>
        send(
          'post',
          'sales',
          {
            customerId: ids.customer,
            items: [{ variantId: ids.cover, quantity: 1, unitPrice: '100' }],
          },
          'admin',
          ids.b,
        );
      await refuse(sell(), 409, 'set aside');
      await refuse(
        send(
          'patch',
          `orders/${orderId}/items/${(await order()).items[1].id}`,
          {
            quantity: 4,
          },
        ),
        409,
        'needs 4',
      );
      await refuse(act(orderId, 'complete'), 409);
    });

    it('receives at most what is due', async () => {
      const pay = (amount: string) =>
        send('post', `orders/${orderId}/payments`, {
          amount,
          paymentMethodId: ids.cash,
        });
      await refuse(pay('3380.01'), 400, 'owes 3380.00');
      await ok(pay('3000'), 201);
      const line = (await order()).items[0].id;
      await refuse(
        send('patch', `orders/${orderId}/items/${line}`, { quantity: 1 }),
        409,
        'already received',
      );
    });

    it('approves into one sale per branch, money included', async () => {
      const { items } = await order();
      const body = {
        items: [
          {
            itemId: items[0].id,
            units: [
              { branchId: ids.a, serial: S(1) },
              { branchId: ids.b, serial: S(11) },
            ],
            gifts: [{ branchId: ids.a }],
          },
          {
            itemId: items[1].id,
            units: [{ branchId: ids.b, quantity: 3 }],
          },
        ],
      };
      const approve = (b: object) =>
        send('post', `orders/${orderId}/approve`, b);
      await refuse(approve({ items: [body.items[0]] }), 400, 'every line');
      const row = await ok(approve(body));
      expect(row.status).toBe('APPROVED');
      expect(row.branch).toBeNull();
      expect(row.sales).toHaveLength(2);
      const total = (field: 'grandTotal' | 'paidAmount') =>
        row.sales
          .reduce(
            (sum: number, s: Record<typeof field, string>) =>
              sum + Number(s[field]),
            0,
          )
          .toFixed(2);
      expect(total('grandTotal')).toBe('3380.00');
      expect(total('paidAmount')).toBe('3000.00');
      expect(row).toMatchObject({ paidAmount: '3000.00', dueAmount: '380.00' });
      const sale = await ok(send('get', `sales/${row.sales[0].id}`));
      expect(sale.order.id).toBe(orderId);
      expect(sale.items).toHaveLength(2);
      expect(sale.items[0]).toMatchObject({
        unitPrice: '1500.00',
        discountAmount: '100.00',
        careCharge: '140.00',
      });
      expect(await prisma.stockReservation.count({ where: { orderId } })).toBe(
        0,
      );
      await refuse(approve(body), 409);
    });

    it('books money that comes in after approval on the sale', async () => {
      const { paymentUrl } = await ok(
        send(
          'post',
          `storefront/me/orders/${orderId}/pay`,
          { paymentMethod: 'SSLCOMMERZ' },
          'shopper',
        ),
      );
      expect(paymentUrl).toBeTruthy();
      const payment = await lastPayment(orderId);
      expect(payment.amount.toFixed(2)).toBe('380.00');
      paid.set(payment.tranId, { state: 'PAID', transactionId: 'BANK-2' });
      const checked = await ok(
        send('post', `orders/${orderId}/payments/check`),
      );
      expect(checked.dueAmount).toBe('0.00');
      const path = `orders/${orderId}/payments/${payment.id}/book`;
      const booked = await ok(
        send('post', path, { paymentMethodId: ids.cash }),
      );
      expect(booked.paymentStatus).toBe('PAID');
      expect(
        booked.sales.every(
          (s: { grandTotal: string; paidAmount: string }) =>
            s.grandTotal === s.paidAmount,
        ),
      ).toBe(true);
      await refuse(send('post', path, { paymentMethodId: ids.cash }), 409);
    });

    it('cannot cancel or return a fulfilled order by a click', async () => {
      await refuse(act(orderId, 'cancel'), 409, 'already a sale');
      await refuse(act(orderId, 'return'), 409, 'sale return');
      await refuse(
        send('patch', `orders/${orderId}`, { street: 'Elsewhere' }),
        409,
      );
      await ok(send('patch', `orders/${orderId}`, { note: 'Call first' }));
      await ok(act(orderId, 'on_the_way'));
      const row = await ok(act(orderId, 'complete'));
      expect(row.history.map((h: { to: string }) => h.to)).toEqual([
        'PENDING',
        'CONFIRMED',
        'APPROVED',
        'ON_THE_WAY',
        'COMPLETE',
      ]);
    });

    it('approves without units: the oldest in the branch leave', async () => {
      const { order: placed } = await guest([
        { variantId: ids.phone, quantity: 2, giftVariantId: ids.gift },
        { variantId: ids.cover, quantity: 1 },
      ]);
      const path = `orders/${placed.id}/approve`;
      await refuse(send('post', path, {}), 400, 'not set aside');
      const row = await ok(send('post', path, {}, 'admin', ids.a));
      expect(row.status).toBe('APPROVED');
      expect(row.sales).toMatchObject([{ branch: { id: ids.a } }]);
      const sale = await ok(send('get', `sales/${row.sales[0].id}`));
      const lines = sale.items as {
        kind: string;
        quantity: number;
        serial: { serial: string } | null;
        variant: { id: string };
      }[];
      // S(1) is sold: the next two of the branch go.
      expect(
        lines.flatMap((l) => (l.serial ? [l.serial.serial] : [])).sort(),
      ).toEqual([S(2), S(3)]);
      expect(lines.filter((l) => l.kind === 'GIFT')).toMatchObject([
        { variant: { id: ids.gift }, quantity: 2 },
      ]);
      await ok(send('delete', `sales/${row.sales[0].id}`), 204);
      await ok(act(placed.id, 'cancel'));
    });

    it('cancels once its sales are deleted', async () => {
      const { order: placed } = await guest([
        { variantId: ids.cover, quantity: 1 },
      ]);
      const { items } = await ok(send('get', `orders/${placed.id}`));
      const { sales } = await ok(
        send('post', `orders/${placed.id}/approve`, {
          items: [
            { itemId: items[0].id, units: [{ branchId: ids.a, quantity: 1 }] },
          ],
        }),
      );
      await ok(send('delete', `sales/${sales[0].id}`), 204);
      expect((await ok(act(placed.id, 'cancel'))).status).toBe('CANCELLED');
    });
  });

  describe('order confirmations', () => {
    const form = (more: object = {}) => ({
      customerId: ids.customer,
      date: '2026-01-15',
      address: 'Shop 4, Mirpur 10',
      sourceMedia: 'WhatsApp',
      items: [{ variantId: ids.phone, quantity: 2, unitPrice: '1450' }],
      shippingCharge: '100',
      advanceAmount: '500',
      ...more,
    });
    let confirmation: { id: string; order: { id: string } };

    it('needs a delivery address', () =>
      refuse(
        send('post', 'order-confirmations', form({ address: '' })),
        400,
        'address',
      ));

    it('raises a confirmed order at the regular price with the agreed discount', async () => {
      const row = await ok(send('post', 'order-confirmations', form()), 201);
      confirmation = row;
      expect(row).toMatchObject({
        grandTotal: '3000.00',
        dueAmount: '2500.00',
      });
      const order = await ok(send('get', `orders/${row.order.id}`));
      expect(order).toMatchObject({
        source: 'CONFIRMATION',
        status: 'CONFIRMED',
        paymentMethod: 'COD',
        paidAmount: '500.00',
        confirmationId: row.id,
      });
      expect(order.items[0]).toMatchObject({
        unitPrice: '1500.00',
        unitDiscount: '50.00',
      });
    });

    it('carries edits to the order while it is confirmed, then leaves it', async () => {
      const save = (more: object) =>
        ok(send('put', `order-confirmations/${confirmation.id}`, form(more)));
      // Above the regular price: that becomes the price, without discount.
      const dear = await save({
        address: 'Gulshan 2',
        advanceAmount: '700',
        items: [{ variantId: ids.phone, quantity: 1, unitPrice: '1600' }],
      });
      expect(dear).toMatchObject({
        address: 'Gulshan 2',
        grandTotal: '1700.00',
        dueAmount: '1000.00',
      });
      expect(dear.items[0]).toMatchObject({
        unitPrice: '1600.00',
        unitDiscount: '0.00',
      });
      const orderId = confirmation.order.id;
      await ok(
        send('post', `orders/${orderId}/approve`, {
          paymentMethodId: ids.cash,
          items: [
            {
              itemId: dear.items[0].id,
              units: [{ branchId: ids.a, serial: S(2) }],
            },
          ],
        }),
      );
      const late = await save({ address: 'Banani', note: 'Late change' });
      expect(late).toMatchObject({
        address: 'Gulshan 2',
        grandTotal: '1700.00',
        advanceAmount: '700.00',
        note: 'Late change',
      });
    });

    it('tracks the call and the delivery, with options that stay while used', async () => {
      const option = await ok(
        send('post', 'order-confirmation-options', {
          type: 'DELIVERY_BY',
          name: `${tag} Courier`,
        }),
        201,
      );
      const path = `order-confirmations/${confirmation.id}`;
      const called = await ok(
        send('patch', `${path}/confirm`, { confirmationDate: '2026-01-16' }),
      );
      expect(called.confirmationDate).toBe('2026-01-16');
      await refuse(
        send('patch', `${path}/delivery`, { deliveryStatusId: option.id }),
        400,
      );
      const sent = await ok(
        send('patch', `${path}/delivery`, {
          deliveryById: option.id,
          trackUrl: 'https://courier.test/1',
        }),
      );
      expect(sent.deliveryBy.name).toBe(`${tag} Courier`);
      const optionPath = `order-confirmation-options/${option.id}`;
      await refuse(send('delete', optionPath), 409);
      await ok(send('patch', optionPath, { isActive: false }));
      for (const type of ['ORDER_MEDIA', 'CHANNEL']) {
        const source = await ok(
          send('post', 'order-confirmation-options', {
            type,
            name: `${tag} ${type}`,
          }),
          201,
        );
        expect(source.type).toBe(type);
        await ok(
          send('delete', `order-confirmation-options/${source.id}`),
          204,
        );
      }
      const lookup = await ok(
        send(
          'get',
          `lookups/order-confirmation-options?type=DELIVERY_BY&search=${tag}`,
        ),
      );
      expect(JSON.stringify(lookup)).not.toContain(option.id);
      await ok(send('delete', path), 204);
      await ok(send('get', `orders/${confirmation.order.id}`));
    });
  });
});
