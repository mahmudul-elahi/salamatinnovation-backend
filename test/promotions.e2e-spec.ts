import { randomBytes } from 'node:crypto';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ContactOrigin, ContactType, PaymentMethodType } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { MailService } from '../src/infrastructure/mail/mail.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { ACTIVE_IDS_CACHE_KEY } from '../src/modules/branches/branches.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Works in two branches of its own; the mail server is a
// stand-in.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const PASSWORD = 'Person@123456';

describe('Promotions and used devices (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const TAG = tag.toUpperCase();
  const tokens = { admin: '', shopper: '' };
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
    product: '',
    category: '',
    value: '',
    device: '',
    district: 0,
  };
  let keys = 0;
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
      .overrideProvider(MailService)
      .useValue({
        isConfigured: () => Promise.resolve(true),
        send: () => Promise.resolve(),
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

    const login = async (email: string, password: string) =>
      (await ok(send('post', 'auth/login', { email, password }, null)))
        .accessToken as string;
    tokens.admin = await login(ADMIN.email, ADMIN.password);

    const category = await ok(
      send('post', 'categories', { name: `${tag} Goods` }),
      201,
    );
    ids.category = category.id;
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
        data: { isOnline: true, purchasePoint: name === 'Phone' ? 30 : 0 },
      });
      return { id: row.id as string, variantId: row.variants[0].id as string };
    };
    const phone = await product('Phone', 'SERIAL', '1500');
    const cover = await product('Cover', 'NONE', '100');
    const gift = await product('Gift', 'NONE', '50');
    ids.phone = phone.variantId;
    ids.product = phone.id;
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
    const attribute = await ok(
      send('post', 'attributes', { name: `${tag} Condition`, values: [] }),
      201,
    );
    ids.value = (
      await prisma.attributeValue.create({
        data: { attributeId: attribute.id, value: 'Like new' },
      })
    ).id;
    tokens.shopper = (
      await ok(send('post', 'storefront/auth/register', shopper, null), 201)
    ).token;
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
      await prisma.loyaltyEntry.deleteMany({
        where: { contactId: customerId },
      });
      await prisma.saleReturn.deleteMany({ where: { branchId } });
      await prisma.sale.deleteMany({ where: { branchId } });
      await prisma.orderConfirmation.deleteMany({
        where: { order: { customerId } },
      });
      await prisma.order.deleteMany({ where: { customerId } });
      await prisma.orderConfirmationOption.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.seoMeta.deleteMany({ where: { entityId: ids.product } });
      await prisma.coupon.deleteMany({ where: { code: { startsWith: TAG } } });
      await prisma.offer.deleteMany({ where: { title: { startsWith: tag } } });
      await prisma.eliteTier.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.emiBank.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.sellRequest.deleteMany({
        where: { title: { startsWith: tag } },
      });
      await prisma.preOwned.deleteMany({
        where: { serialUnit: { variantId } },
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
      await prisma.attribute.deleteMany({
        where: { name: { startsWith: tag } },
      });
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

  /** Coupons made here start with the tag. */
  const coupon = (name: string, more: object = {}) =>
    ok(
      send('post', 'coupons', {
        code: `${tag}-${name}`,
        discountType: 'PERCENT',
        discountValue: '10',
        startDate: day(-1),
        endDate: day(1),
        ...more,
      }),
      201,
    );
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const approve = async (
    id: string,
    units: object[][],
    status = 200,
    part = '',
  ) => {
    const { items } = await ok(send('get', `orders/${id}`));
    const call = send('post', `orders/${id}/approve`, {
      items: items.map((item: { id: string }, i: number) => ({
        itemId: item.id,
        units: units[i],
      })),
    });
    return status === 200 ? ok(call) : refuse(call, status, part);
  };
  const sell = (body: object, branchId = ids.a) =>
    send(
      'post',
      'sales',
      { customerId: ids.customer, ...body },
      'admin',
      branchId,
    );

  describe('coupons', () => {
    it('keeps codes in capitals, once each, with sensible dates', async () => {
      const row = await coupon('plain', { isPublic: true });
      expect(row).toMatchObject({
        code: `${TAG}-PLAIN`,
        state: 'ACTIVE',
        channels: ['ONLINE'],
        perCustomerLimit: 1,
        uses: 0,
      });
      const bad = (more: object) =>
        send('post', 'coupons', {
          code: `${tag}-bad`,
          discountType: 'PERCENT',
          discountValue: '10',
          startDate: day(0),
          endDate: day(1),
          ...more,
        });
      await refuse(bad({ code: `${tag}-plain` }), 409);
      await refuse(bad({ endDate: day(-2) }), 400, 'endDate');
      await refuse(bad({ discountValue: '101' }), 400, 'at most 100');
      await refuse(bad({ brandIds: [ids.care] }), 400, 'does not exist');
      const shown = await ok(
        send('get', 'storefront/coupons', undefined, null),
      );
      expect(shown.items.map((c: { code: string }) => c.code)).toContain(
        `${TAG}-PLAIN`,
      );
    });

    it('can be for every used device', async () => {
      const row = await coupon('used', { allPreOwned: true });
      expect(row).toMatchObject({
        allPreOwned: true,
        targets: [{ type: 'ALL_PRE_OWNED', id: 'ALL_PRE_OWNED' }],
      });
      const quote = await ok(
        send(
          'post',
          'storefront/quote',
          {
            items: [{ variantId: ids.cover, quantity: 1 }],
            couponCode: row.code,
          },
          null,
        ),
      );
      expect(quote.couponDiscount).toBe('0.00');
      expect(
        await ok(
          send('patch', `coupons/${row.id}`, {
            allPreOwned: false,
            categoryIds: [ids.category],
          }),
        ),
      ).toMatchObject({ allPreOwned: false });
    });

    it('quotes, orders, follows the lines, and limits each customer', async () => {
      const row = await coupon('cat', {
        minPurchase: '1400',
        categoryIds: [ids.category],
      });
      const items = [
        { variantId: ids.phone, quantity: 1, carePlanId: ids.care },
        { variantId: ids.cover, quantity: 1 },
      ];
      const quote = (more: object) =>
        ok(send('post', 'storefront/quote', { items, ...more }, null));
      expect(await quote({ couponCode: row.code.toLowerCase() })).toMatchObject(
        {
          goodsTotal: '1500.00',
          careTotal: '140.00',
          couponDiscount: '150.00',
          couponProblem: null,
        },
      );
      expect(await quote({ couponCode: 'NOSUCHCODE' })).toMatchObject({
        couponDiscount: '0.00',
        couponProblem: expect.stringContaining('does not exist'),
      });

      const { order } = await guest(items, { couponCode: row.code });
      expect(order).toMatchObject({
        couponCode: row.code,
        couponDiscount: '150.00',
      });
      await refuse(
        send(
          'post',
          'storefront/orders',
          { ...delivery({ couponCode: row.code }), items },
          null,
        ),
        400,
        'already used',
      );

      // Two covers: 10% of 1600. Without the phone it no longer qualifies.
      const line = (i: number) =>
        `orders/${order.id}/items/${order.items[i].id}`;
      expect(await ok(send('patch', line(1), { quantity: 2 }))).toMatchObject({
        couponDiscount: '160.00',
        grandTotal: (1600 + 140 - 160 + Number(order.shippingCharge)).toFixed(
          2,
        ),
      });
      await refuse(send('delete', line(0)), 409, 'couponCode: null');
      await refuse(
        send('patch', `coupons/${row.id}`, { discountValue: '5' }),
        409,
        'was used',
      );
      await refuse(send('delete', `coupons/${row.id}`), 409, 'was used');
      const uses = await ok(send('get', `coupons/${row.id}/uses`));
      expect(uses.items).toMatchObject([
        { type: 'ORDER', number: order.number, discount: '160.00' },
      ]);

      const approved = await approve(order.id, [
        [{ branchId: ids.a, serial: S(1) }],
        [{ branchId: ids.a, quantity: 2 }],
      ]);
      expect(approved.sales[0].grandTotal).toBe(approved.grandTotal);
      const sale = await ok(send('get', `sales/${approved.sales[0].id}`));
      expect(sale.items.map((i: { lineTotal: string }) => i.lineTotal)).toEqual(
        ['1260.00', '180.00'],
      );
    });

    it('gives a cancelled order its use back', async () => {
      const row = await coupon('once', { usageLimit: 1 });
      const items = [{ variantId: ids.cover, quantity: 1 }];
      const { order } = await guest(items, {
        couponCode: row.code,
        recipientPhone: newPhone(),
        recipientName: `${tag} One`,
      });
      const again = () =>
        send('post', 'storefront/quote', { items, couponCode: row.code }, null);
      expect((await ok(again())).couponProblem).toContain('used up');
      await ok(act(order.id, 'cancel'));
      expect((await ok(again())).couponProblem).toBeNull();
    });

    it('holds its limit when two order at the same moment', async () => {
      const row = await coupon('race', { usageLimit: 1 });
      const results = await Promise.all(
        [1, 2, 3].map((n) =>
          send(
            'post',
            'storefront/orders',
            {
              ...delivery({
                couponCode: row.code,
                recipientPhone: newPhone(),
                recipientName: `${tag} Racer ${n}`,
              }),
              items: [{ variantId: ids.cover, quantity: 1 }],
            },
            null,
          ),
        ),
      );
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 400, 400,
      ]);
      const { items } = await ok(send('get', `coupons/${row.id}/uses`));
      await ok(act(items[0].id, 'cancel'));
    });

    it('refuses one past its last day', async () => {
      const row = await coupon('old', { startDate: day(-9), endDate: day(-3) });
      expect(row.state).toBe('EXPIRED');
      const result = await ok(
        send(
          'post',
          'storefront/quote',
          {
            items: [{ variantId: ids.cover, quantity: 1 }],
            couponCode: row.code,
          },
          null,
        ),
      );
      expect(result.couponProblem).toContain('ended on');
    });

    it('works at the counter when made for it, returns included', async () => {
      const online = `${TAG}-PLAIN`;
      const items = [{ variantId: ids.cover, quantity: 2 }];
      await refuse(sell({ items, couponCode: online }), 400, 'counter');
      const row = await coupon('pos', {
        channels: ['POS'],
        discountType: 'FIXED',
        discountValue: '50',
      });
      const sale = await ok(sell({ items, couponCode: row.code }), 201);
      expect(sale).toMatchObject({
        couponCode: row.code,
        couponDiscount: '50.00',
        discountTotal: '50.00',
        grandTotal: '150.00',
      });
      // Saved again with it: not a second use.
      const path = `sales/${sale.id}`;
      const body = { customerId: ids.customer, items, couponCode: row.code };
      expect(await ok(send('put', path, body, 'admin', ids.a))).toMatchObject({
        grandTotal: '150.00',
      });
      await refuse(sell({ items, couponCode: row.code }), 400, 'already used');
      const back = (unitPrice: string) =>
        send(
          'post',
          'sale-returns',
          {
            items: [{ saleItemId: sale.items[0].id, quantity: 1, unitPrice }],
          },
          'admin',
          ids.a,
        );
      await refuse(back('100'), 400);
      await ok(back('75'), 201);
    });
  });

  describe('offers', () => {
    it('sets the price everywhere while it runs', async () => {
      const body = {
        title: `${tag} Flash`,
        type: 'FLASH_SALE',
        startsAt: new Date(Date.now() - 60_000).toISOString(),
        endsAt: new Date(Date.now() + 3_600_000).toISOString(),
        items: [{ variantId: ids.cover, specialPrice: '70' }],
      };
      await refuse(
        send('post', 'offers', {
          ...body,
          items: [{ variantId: ids.cover, specialPrice: '101' }],
        }),
        400,
        'at most the MRP',
      );
      const offer = await ok(send('post', 'offers', body), 201);
      expect(offer).toMatchObject({
        state: 'RUNNING',
        items: [{ offerPrice: '70.00', maxRetailPrice: '100.00' }],
      });
      const shown = await ok(
        send('get', `storefront/offers/${offer.slug}`, undefined, null),
      );
      expect(shown.products).toMatchObject([
        { regularPrice: '100.00', price: '70.00', discountPercent: 30 },
      ]);
      const price = async () =>
        (
          await ok(
            send(
              'post',
              'sales/quote',
              {
                customerId: ids.customer,
                items: [{ variantId: ids.cover }],
              },
              'admin',
              ids.a,
            ),
          )
        ).grandTotal;
      expect(await price()).toBe('70.00');
      // A higher offer wins; switched off, the normal price is back.
      const better = await ok(
        send('post', 'offers', {
          ...body,
          priority: 5,
          items: [
            {
              variantId: ids.cover,
              discountType: 'PERCENT',
              discountAmount: '50',
            },
          ],
        }),
        201,
      );
      expect(await price()).toBe('50.00');
      for (const { id } of [offer, better]) {
        await ok(send('patch', `offers/${id}`, { isActive: false }));
      }
      expect(await price()).toBe('100.00');
      await refuse(
        send('get', `storefront/offers/${offer.slug}`, undefined, null),
        404,
      );
    });
  });

  describe('EMI', () => {
    it('works plans out for a price, without what is switched off', async () => {
      const bank = await ok(
        send('post', 'emi-banks', {
          name: `${tag} Bank`,
          tenures: [
            { months: 6, chargeRate: '5' },
            { months: 12, chargeRate: '9', isActive: false },
          ],
        }),
        201,
      );
      const { items } = await ok(
        send('get', 'storefront/emi-plans?amount=10000', undefined, null),
      );
      expect(
        items.find((b: { bank: string }) => b.bank === bank.name).plans,
      ).toEqual([
        {
          months: 6,
          chargeRate: '5.00',
          total: '10500.00',
          monthly: '1750.00',
        },
      ]);
    });
  });

  describe('used devices', () => {
    const shop = (path = '') =>
      ok(send('get', `storefront/pre-owned${path}`, undefined, null));
    const listed = async () =>
      (await shop(`?values=${ids.value}`)).items.map(
        (d: { id: string }) => d.id,
      );
    const line = () => ({
      variantId: ids.phone,
      preOwnedId: ids.device,
      quantity: 1,
    });

    it('lists a unit in stock, which is then no new phone any more', async () => {
      const left = async () =>
        (
          await ok(
            send(
              'post',
              'storefront/quote',
              { items: [{ variantId: ids.phone, quantity: 10 }] },
              null,
            ),
          )
        ).items[0].problem;
      expect(await left()).toContain('Only 5 of');
      const body = {
        serial: S(2).toLowerCase(),
        price: '900',
        discountType: 'FIXED',
        discountValue: '100',
        purchasePoint: 12,
        attributeValueIds: [ids.value],
        giftVariantIds: [ids.gift],
      };
      await refuse(send('post', 'pre-owned', { ...body, serial: S(1) }), 409);
      await refuse(
        send('post', 'pre-owned', { ...body, discountValue: '901' }),
        400,
      );
      const device = await ok(send('post', 'pre-owned', body), 201);
      ids.device = device.id;
      expect(device).toMatchObject({
        state: 'AVAILABLE',
        price: '800.00',
        isSold: false,
        createdBy: { name: expect.any(String) },
      });
      await refuse(send('post', 'pre-owned', body), 409, 'listed already');
      expect(await left()).toContain('Only 4 of');

      expect(await listed()).toEqual([ids.device]);
      const detail = await shop(`/${ids.device}`);
      expect(detail).toMatchObject({
        isAvailable: true,
        regularPrice: '900.00',
      });
      expect(JSON.stringify(detail)).not.toContain(S(2));
      expect(detail).not.toHaveProperty('createdBy');
      const filters = await shop('/filters');
      expect(JSON.stringify(filters)).toContain(ids.value);
      const models = await shop(`/models?search=${tag}`);
      expect(models.items).toMatchObject([{ devices: 1, fromPrice: '800.00' }]);
      await ok(
        send('put', `seo/pre-owned/${ids.product}`, { metaTitle: 'Used!' }),
      );
      expect(await shop(`/models/${models.items[0].slug}`)).toMatchObject({
        metaTitle: 'Used!',
        devices: 1,
      });
    });

    it('is promised to the first who orders it', async () => {
      const cart = await ok(
        send('post', 'storefront/me/cart', line(), 'shopper'),
        201,
      );
      expect(cart.items).toMatchObject([{ preOwnedId: ids.device }]);
      expect(
        (await ok(send('post', 'storefront/me/cart', line(), 'shopper'), 201))
          .items[0].quantity,
      ).toBe(1);
      const { order } = await guest([line()]);
      expect(order.goodsTotal).toBe('800.00');
      expect(await listed()).toEqual([]);
      await refuse(
        send('post', 'storefront/me/orders', delivery(), 'shopper'),
        400,
        'no longer available',
      );
      await ok(act(order.id, 'cancel'));
      expect(await listed()).toEqual([ids.device]);
      const { order: mine } = await ok(
        send('post', 'storefront/me/orders', delivery(), 'shopper'),
        201,
      );
      await refuse(act(order.id, 'resume'), 409, 'no longer available');
      await ok(act(mine.id, 'cancel'));
    });

    it('can be marked sold by hand, and listed again', async () => {
      const set = (isSold: boolean) =>
        send('patch', `pre-owned/${ids.device}`, { isSold });
      const states = async (state: string) =>
        (
          await ok(send('get', `pre-owned?state=${state}&search=${S(2)}`))
        ).items.map((d: { id: string }) => d.id);
      expect(await ok(set(true))).toMatchObject({
        state: 'SOLD',
        isSold: true,
      });
      expect(await listed()).toEqual([]);
      expect(await states('SOLD')).toEqual([ids.device]);
      expect(await states('AVAILABLE')).toEqual([]);
      expect(await states('AWAY')).toEqual([]);
      const order = () => ({ items: [line()], ...delivery() });
      expect(
        (await send('post', 'storefront/orders', order(), null)).status,
      ).toBeGreaterThanOrEqual(400);
      expect(await ok(set(false))).toMatchObject({
        state: 'AVAILABLE',
        isSold: false,
      });
      expect(await listed()).toEqual([ids.device]);

      const { order: placed } = await guest([line()]);
      await refuse(set(true), 409, 'An order has this device');
      await ok(act(placed.id, 'cancel'));
    });

    it('set aside, that unit stays; another one does not replace it', async () => {
      const { order } = await guest([line()]);
      await refuse(
        act(order.id, 'confirm', { branchId: ids.b }),
        409,
        "not in this branch's stock",
      );
      await ok(act(order.id, 'confirm', { branchId: ids.a }));
      await refuse(
        sell({ items: [{ serial: S(2) }] }),
        409,
        `set aside for ${order.number}`,
      );
      await approve(order.id, [[{ branchId: ids.a, serial: S(3) }]], 400, S(2));
      const { order: fresh } = await guest([
        { variantId: ids.phone, quantity: 1 },
      ]);
      await approve(
        fresh.id,
        [[{ branchId: ids.a, serial: S(2) }]],
        400,
        'ordered a new one',
      );
      await ok(act(fresh.id, 'cancel'));
      await approve(order.id, [[{ branchId: ids.a, serial: S(2) }]]);
      expect(await ok(send('get', `pre-owned/${ids.device}`))).toMatchObject({
        state: 'SOLD',
      });
      const { sales } = await ok(send('get', `orders/${order.id}`));
      await ok(
        send('delete', `sales/${sales[0].id}`, undefined, 'admin', ids.a),
        204,
      );
      await ok(act(order.id, 'cancel'));
    });

    it('sold at the counter for its own price, it shows as sold', async () => {
      const set = (isSold: boolean) =>
        send('patch', `pre-owned/${ids.device}`, { isSold });
      await ok(set(true));
      const sale = await ok(sell({ items: [{ serial: S(2) }] }), 201);
      expect(sale.grandTotal).toBe('800.00');
      expect(await listed()).toEqual([]);
      await refuse(set(false), 409, 'sold by a sale');
      expect(await ok(set(true))).toMatchObject({ isSold: true });
      expect(
        (await shop(`?values=${ids.value}&includeSold=true`)).items,
      ).toMatchObject([{ id: ids.device, isAvailable: false }]);
      // Back in stock, back on the list.
      await ok(
        send('delete', `sales/${sale.id}`, undefined, 'admin', ids.a),
        204,
      );
      expect(await listed()).toEqual([ids.device]);
    });
  });

  describe('elite programme', () => {
    const mine = () =>
      ok(send('get', 'storefront/me/loyalty', undefined, 'shopper'));

    it('gives points once, takes back what is returned, and opens coupons', async () => {
      const tier = await ok(
        send('post', 'elite-tiers', {
          name: `${tag} Tier`,
          minPoints: 41,
          benefits: ['Tea'],
        }),
        201,
      );
      const row = await coupon('members', { minTierId: tier.id });
      await refuse(send('delete', `elite-tiers/${tier.id}`), 409, 'members');
      const quoteCart = () =>
        ok(
          send(
            'post',
            'storefront/me/cart/quote',
            { couponCode: row.code },
            'shopper',
          ),
        );
      for (const item of [
        { variantId: ids.phone, quantity: 1 },
        { variantId: ids.phone, preOwnedId: ids.device, quantity: 1 },
      ]) {
        await ok(send('post', 'storefront/me/cart', item, 'shopper'), 201);
      }
      expect((await quoteCart()).couponProblem).toContain('members and above');
      const { order } = await ok(
        send('post', 'storefront/me/orders', delivery(), 'shopper'),
        201,
      );
      const { sales } = await approve(order.id, [
        [{ branchId: ids.a, serial: S(3) }],
        [{ branchId: ids.a, serial: S(2) }],
      ]);
      expect((await mine()).points).toBe(0);
      await ok(act(order.id, 'complete'));
      await refuse(act(order.id, 'complete'), 409);
      const after = await mine();
      expect(after).toMatchObject({ points: 42, tier: { name: tier.name } });
      expect(after.items).toHaveLength(1);

      await ok(
        send(
          'post',
          'storefront/me/cart',
          { variantId: ids.cover, quantity: 1 },
          'shopper',
        ),
        201,
      );
      expect(await quoteCart()).toMatchObject({
        couponDiscount: '10.00',
        couponProblem: null,
      });
      expect(
        (
          await ok(
            send(
              'post',
              'storefront/quote',
              {
                items: [{ variantId: ids.cover, quantity: 1 }],
                couponCode: row.code,
              },
              null,
            ),
          )
        ).couponProblem,
      ).toContain('sign in');

      const sale = await ok(send('get', `sales/${sales[0].id}`));
      const device = sale.items.find(
        (i: { serialNumber: string }) => i.serialNumber === S(2),
      );
      const back = await ok(
        send(
          'post',
          'sale-returns',
          {
            items: [{ saleItemId: device.id, quantity: 1, unitPrice: '800' }],
          },
          'admin',
          ids.a,
        ),
        201,
      );
      expect(await mine()).toMatchObject({ points: 30, items: { length: 2 } });
      await ok(
        send('delete', `sale-returns/${back.id}`, undefined, 'admin', ids.a),
        204,
      );
      expect((await mine()).points).toBe(42);
      const history = await ok(
        send('get', `contacts/${sale.customer.id}/loyalty`),
      );
      expect(history.points).toBe(42);
      expect(history.items.map((e: { points: number }) => e.points)).toEqual([
        12, -12, 42,
      ]);
    });
  });

  describe('devices customers offer us', () => {
    it('can be changed until staff answer', async () => {
      const body = {
        title: `${tag} my phone`,
        categoryId: ids.category,
        model: 'S22',
        condition: 'GOOD',
        askingPrice: '30000',
        phone: shopper.phone,
        features: [{ name: 'Battery', value: '86%' }],
      };
      const path = 'storefront/me/sell-requests';
      await refuse(send('post', path, body, null), 401);
      await refuse(
        send('post', path, { ...body, categoryId: ids.care }, 'shopper'),
        400,
        'does not exist',
      );
      const mine = await ok(send('post', path, body, 'shopper'), 201);
      expect(mine).toMatchObject({
        number: expect.stringMatching(/^SDR-\d{6}$/),
        status: 'PENDING',
        features: body.features,
      });
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      );
      const photo = await request(app.getHttpServer())
        .post(`/api/${path}/${mine.id}/images`)
        .set('Authorization', `Bearer ${tokens.shopper}`)
        .attach('file', png, 'phone.png');
      expect(photo.status, JSON.stringify(photo.body)).toBe(201);
      expect(data(photo).images).toHaveLength(1);
      expect(
        await ok(
          send('patch', `${path}/${mine.id}`, { color: 'Black' }, 'shopper'),
        ),
      ).toMatchObject({ color: 'Black', features: body.features });

      const staff = await ok(
        send('get', `sell-device-requests?search=${mine.number}`),
      );
      expect(staff.items).toMatchObject([
        { id: mine.id, customer: shopper.name },
      ]);
      await ok(
        send('patch', `sell-device-requests/${mine.id}`, {
          status: 'CONTACTED',
          adminNote: 'Called',
        }),
      );
      const seen = await ok(
        send('get', `${path}/${mine.id}`, undefined, 'shopper'),
      );
      expect(seen.status).toBe('CONTACTED');
      expect(seen).not.toHaveProperty('adminNote');
      await refuse(
        send('delete', `${path}/${mine.id}`, undefined, 'shopper'),
        409,
      );
      const account = await prisma.customerAccount.findFirstOrThrow({
        where: { phone: shopper.phone },
      });
      expect(
        (await ok(send('get', `contacts/${account.contactId}/sell-requests`)))
          .items,
      ).toHaveLength(1);
      await ok(send('delete', `sell-device-requests/${mine.id}`), 204);
    });
  });
});
