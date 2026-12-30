import { randomBytes } from 'node:crypto';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/bcrypt';
import { ContactOrigin, ContactType, PaymentMethodType } from '@prisma/client';
import { Decimal } from 'decimal.js';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { ACTIVE_IDS_CACHE_KEY } from '../src/modules/branches/branches.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Works in two branches of its own.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const CLERK_PASSWORD = 'Clerk@123456';

describe('Sales (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const TAG = tag.toUpperCase();
  const tokens = { admin: '', clerk: '' };
  const ids = {
    a: '',
    b: '',
    cashA: '',
    bkash: '',
    director: '',
    care: '',
    supplier: '',
    limited: '',
    customer: '',
    phone: '',
    tablet: '',
    charger: '',
  };
  let keys = 0;
  /** Serial numbers of this run. */
  const S = (n: number | string) => `${TAG}-S${n}`;

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const as = (who: keyof typeof tokens, branchId?: string) => ({
    Authorization: `Bearer ${tokens[who]}`,
    ...(branchId && { 'X-Branch-Id': branchId }),
  });
  const post = (
    path: string,
    body: object = {},
    branchId = ids.a,
    who: keyof typeof tokens = 'admin',
  ) =>
    http()
      .post(`/api/${path}`)
      .set(as(who, branchId))
      .set('Idempotency-Key', `${tag}-${++keys}`)
      .send(body);
  const put = (path: string, body: object) =>
    http().put(`/api/${path}`).set(as('admin')).send(body);
  const get = (
    path: string,
    query: Record<string, string> = {},
    who: keyof typeof tokens = 'admin',
    branchId?: string,
  ) => http().get(`/api/${path}`).query(query).set(as(who, branchId));
  const del = (path: string) => http().delete(`/api/${path}`).set(as('admin'));
  const login = async (email: string, password: string) => {
    const res = await http().post('/api/auth/login').send({ email, password });
    expect(res.status).toBe(200);
    return data(res).accessToken as string;
  };

  const created = async (path: string, body: object, branchId = ids.a) => {
    const res = await post(path, body, branchId);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return data(res);
  };
  const phones = (unitPrice: string, ...serials: (number | string)[]) => ({
    variantId: ids.phone,
    serials: serials.map(S),
    unitPrice,
  });
  const chargers = (quantity: number, unitPrice: string) => ({
    variantId: ids.charger,
    quantity,
    unitPrice,
  });
  const buy = (items: object[], more: object = {}, branchId = ids.a) =>
    created(
      'purchases',
      { supplierId: ids.supplier, items, ...more },
      branchId,
    );
  const unit = (n: number | string) =>
    prisma.serialUnit.findUniqueOrThrow({ where: { serial: S(n) } });
  const level = async (variantId: string, branchId = ids.a) => {
    const row = await prisma.stockLevel.findUnique({
      where: { branchId_variantId: { branchId, variantId } },
    });
    return {
      quantity: row?.quantity ?? 0,
      value: new Decimal(row?.value.toString() ?? 0).toFixed(2),
    };
  };
  /** Balances by system key or payment method; the books must balance. */
  const balance = async (key: string, branchId = ids.a) => {
    const { totals, items } = data(await get('accounts', { branchId }));
    expect(totals.debit).toBe(totals.credit);
    return (
      items.find(
        (i: { systemKey: string; paymentMethodId: string }) =>
          i.systemKey === key || i.paymentMethodId === key,
      )?.balance ?? '0.00'
    );
  };
  const move = async (n: number, from: string, to: string) => {
    const draft = await http()
      .post('/api/stock-transfers')
      .set(as('admin', from))
      .send({ toBranchId: to, items: [{ serial: S(n) }] });
    expect(draft.status).toBe(201);
    const approved = await http()
      .post(`/api/stock-transfers/${data(draft).id}/approve`)
      .set(as('admin'));
    expect(approved.status).toBeLessThan(300);
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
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
    app = moduleFixture.createNestApplication<NestExpressApplication>();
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
    ids.cashA = (
      await prisma.paymentMethod.create({
        data: {
          name: `${tag} Cash A`,
          type: PaymentMethodType.CASH,
          branches: { create: [{ branchId: ids.a }] },
        },
      })
    ).id;
    ids.director = (
      await prisma.user.create({
        data: {
          email: `${tag}-director@example.com`,
          password: 'x',
          name: `${tag} Director`,
          role: { create: { name: `${tag} Director` } },
        },
      })
    ).id;
    ids.bkash = (
      await prisma.paymentMethod.create({
        data: {
          name: `${tag} bKash`,
          type: PaymentMethodType.MOBILE_WALLET,
          directorId: ids.director,
          branches: { create: [{ branchId: ids.a }] },
        },
      })
    ).id;
    const contact = async (name: string, isSupplier: boolean) =>
      (
        await prisma.contact.create({
          data: {
            name: `${tag} ${name}`,
            phone: `+88017${Math.floor(Math.random() * 1e8)
              .toString()
              .padStart(8, '0')}`,
            isCustomer: !isSupplier,
            isSupplier,
            origin: ContactOrigin.PEOPLE_CUSTOMER,
            type: isSupplier
              ? ContactType.SUPPLIER
              : ContactType.OFFLINE_CUSTOMER,
          },
        })
      ).id;
    ids.supplier = await contact('supplier', true);
    ids.limited = await contact('limited customer', false);
    await prisma.contact.update({
      where: { id: ids.limited },
      data: { creditLimit: 1000 },
    });
    ids.customer = await contact('customer', false);

    const permissions = await prisma.permission.findMany({
      where: {
        name: {
          in: ['sales:read', 'sales:write'],
        },
      },
    });
    await prisma.user.create({
      data: {
        email: `${tag}-clerk@example.com`,
        password: await hash(CLERK_PASSWORD),
        name: `${tag} Clerk`,
        branches: { create: [{ branchId: ids.b }] },
        role: {
          create: {
            name: `${tag} Clerk`,
            permissions: {
              create: permissions.map((p) => ({ permissionId: p.id })),
            },
          },
        },
      },
    });
    tokens.admin = await login(ADMIN.email, ADMIN.password);
    tokens.clerk = await login(`${tag}-clerk@example.com`, CLERK_PASSWORD);

    const category = data(await post('categories', { name: `${tag} Goods` }));
    const product = async (name: string, tracking: string) =>
      (
        await created('products', {
          name: `${tag} ${name}`,
          categoryId: category.id,
          tracking,
          variants: [
            {
              sku: `${TAG}-${name.toUpperCase()}`,
              attributeValueIds: [],
              maxRetailPrice: '1500',
            },
          ],
        })
      ).variants[0].id;
    ids.phone = await product('Phone', 'SERIAL');
    ids.tablet = await product('Tablet', 'SERIAL');
    ids.charger = await product('Charger', 'NONE');
    const { productId } = await prisma.productVariant.findUniqueOrThrow({
      where: { id: ids.phone },
    });
    ids.care = (
      await prisma.carePlan.create({
        data: {
          name: `${tag} Care`,
          percent: 6,
          products: { create: [{ productId }] },
        },
      })
    ).id;
    await prisma.product.update({
      where: { id: productId },
      data: { warrantyDays: 365 },
    });
    await buy([phones('1000', 1, 2, 3, 4, 5, 6), chargers(50, '50')]);
  });

  afterAll(async () => {
    if (prisma) {
      const inBranches = { in: [ids.a, ids.b].filter(Boolean) };
      const inVariants = {
        in: [ids.phone, ids.tablet, ids.charger].filter(Boolean),
      };
      await prisma.purchase.deleteMany({ where: { branchId: inBranches } });
      await prisma.sale.deleteMany({ where: { branchId: inBranches } });
      await prisma.payment.deleteMany({ where: { branchId: inBranches } });
      await prisma.journalEntry.deleteMany({
        where: { branchId: inBranches, reversalOfId: { not: null } },
      });
      await prisma.journalEntry.deleteMany({ where: { branchId: inBranches } });
      await prisma.stockMovement.deleteMany({
        where: { variantId: inVariants },
      });
      await prisma.stockLevel.deleteMany({ where: { variantId: inVariants } });
      await prisma.stockTransfer.deleteMany({
        where: { fromBranchId: inBranches },
      });
      await prisma.serialUnit.deleteMany({ where: { variantId: inVariants } });
      await prisma.carePlan.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.product.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.category.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.contact.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.paymentMethod.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.account.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.user.deleteMany({ where: { email: { startsWith: tag } } });
      await prisma.role.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.branch.deleteMany({ where: { id: inBranches } });
    }
    await app?.close();
  });

  const phone = (n: number | string, more: object = {}) => ({
    variantId: ids.phone,
    serial: S(n),
    unitPrice: '1500',
    ...more,
  });
  const sell = (items: object[], more: object = {}, branchId = ids.a) =>
    created('sales', { customerId: ids.customer, items, ...more }, branchId);
  /** Voids its payments and deletes it. */
  const undo = async (sale: { id: string }) => {
    const { payments } = data(await get(`sales/${sale.id}`));
    for (const payment of payments) {
      if (payment.status !== 'POSTED') continue;
      const res = await post(`payments/${payment.id}/void`, {
        reason: 'Test',
      });
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    }
    const res = await del(`sales/${sale.id}`);
    expect(res.status, JSON.stringify(res.body)).toBe(204);
  };
  const books = async () => ({
    inventory: await balance('INVENTORY'),
    receivables: await balance('RECEIVABLES'),
    payables: await balance('PAYABLES'),
    sales: await balance('SALES'),
    cost: await balance('COST_OF_GOODS_SOLD'),
    cash: await balance(ids.cashA),
  });

  describe('checkout', () => {
    it('sells a unit with care, split between cash and a director bKash', async () => {
      const before = {
        books: await books(),
        chargers: await level(ids.charger),
      };
      const sale = await sell(
        [
          phone(1, { carePlanId: ids.care }),
          { variantId: ids.charger, quantity: 2, unitPrice: '100' },
          { variantId: ids.charger, kind: 'GIFT' },
        ],
        {
          shippingCost: '60',
          payments: [
            { paymentMethodId: ids.cashA, amount: '1000' },
            { paymentMethodId: ids.bkash, amount: '500' },
          ],
        },
      );
      expect(sale.number).toMatch(/^PS-\d{6}$/);
      // 1500 + 200, care 90, shipping 60.
      expect(sale).toMatchObject({
        subTotal: '1700.00',
        careTotal: '90.00',
        grandTotal: '1850.00',
        paidAmount: '1500.00',
        dueAmount: '350.00',
        paymentStatus: 'PARTIALLY_PAID',
        totalQuantity: 4,
        costTotal: '1150.0000',
      });
      expect(sale.payments).toHaveLength(2);
      expect(sale.items[0]).toMatchObject({
        mrp: '1500.00',
        careCharge: '90.00',
        cost: '1000.0000',
      });
      expect(sale.items[0].warrantyUntil).toBeTruthy();
      expect(await unit(1)).toMatchObject({ status: 'SOLD' });
      // bKash of a director: the money is with them.
      const held = await prisma.journalLine.aggregate({
        where: { account: { directorId: ids.director } },
        _sum: { debit: true },
      });
      expect(Number(held._sum.debit)).toBe(500);
      expect(await balance('RECEIVABLES')).toBe('350.00');

      const paid = await post(`sales/${sale.id}/payments`, {
        paymentMethodId: ids.cashA,
        amount: '350',
      });
      expect(paid.status).toBe(201);
      expect(data(paid)).toMatchObject({
        paymentStatus: 'PAID',
        dueAmount: '0.00',
      });

      const listed = data(
        await get('sales', {
          branchId: ids.a,
          search: S(1),
          paymentMethodId: ids.bkash,
        }),
      );
      expect(listed.items).toHaveLength(1);
      expect(listed.items[0].paymentMethods).toHaveLength(2);
      expect(listed.items[0].shipment).toBeNull();

      // DATA-SAL-1: the latest parcel shows on the row.
      const parcel = await prisma.shipment.create({
        data: {
          provider: 'STEADFAST',
          consignmentId: `${TAG}-C1`,
          trackingCode: `${TAG}-T1`,
          saleId: sale.id,
          branchId: ids.a,
          recipientName: 'E2E',
          recipientPhone: '+8801700000000',
          address: 'Dhaka',
          amount: 0,
          status: 'in_review',
        },
      });
      const shipped = data(
        await get('sales', { branchId: ids.a, search: S(1) }),
      );
      expect(shipped.items[0].shipment).toMatchObject({
        id: parcel.id,
        provider: 'STEADFAST',
        trackingCode: `${TAG}-T1`,
        state: 'BOOKED',
        status: 'in_review',
      });
      await prisma.shipment.delete({ where: { id: parcel.id } });

      // DATA-PAY-1: payment rows name the documents they settled, and
      // search finds them by the document number.
      const payments = data(await get('payments', { search: sale.number }));
      expect(payments.items).toHaveLength(3);
      for (const payment of payments.items) {
        expect(payment.allocations).toEqual([
          expect.objectContaining({
            documentType: 'SALE',
            documentId: sale.id,
            documentNumber: sale.number,
          }),
        ]);
      }
      expect(listed.totals).toMatchObject({
        invoices: 1,
        quantity: 4,
        received: '1850.00',
        due: '0.00',
      });
      const moves = data(await get('sales/transactions', { branchId: ids.a }));
      expect(moves.items).toHaveLength(3);
      expect(moves.items[0].customer).toBe(`${tag} customer`);

      for (const size of ['A4', 'RECEIPT_80']) {
        const pdf = await get(`sales/${sale.id}/invoice`, { size });
        expect(pdf.status).toBe(200);
        expect(pdf.headers['content-type']).toContain('application/pdf');
      }

      expect((await del(`sales/${sale.id}`)).status).toBe(409);
      await undo(sale);
      expect((await get(`sales/${sale.id}`)).status).toBe(404);
      expect(await unit(1)).toMatchObject({ status: 'IN_STOCK' });
      expect({
        books: await books(),
        chargers: await level(ids.charger),
      }).toEqual(before);
    });

    it('quotes without saving, at the list price', async () => {
      const count = await prisma.sale.count({ where: { branchId: ids.a } });
      const res = await post('sales/quote', {
        customerId: ids.customer,
        items: [{ serial: S(1), discountType: 'PERCENT', discountValue: '10' }],
        taxPercent: '5',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(data(res)).toMatchObject({
        subTotal: '1350.00',
        taxAmount: '67.50',
        grandTotal: '1417.50',
      });
      expect(await prisma.sale.count({ where: { branchId: ids.a } })).toBe(
        count,
      );
    });

    it('refuses bad input', async () => {
      const bad = async (items: object[], status: number, more = {}) => {
        const res = await post('sales', {
          customerId: ids.customer,
          items,
          ...more,
        });
        expect(res.status, JSON.stringify(res.body)).toBe(status);
      };
      await bad([phone(1), phone(1)], 400);
      await bad([{ variantId: ids.phone, unitPrice: '1' }], 400);
      await bad([phone(1)], 400, { customerId: ids.supplier });
      await bad([phone(1)], 400, {
        payments: [{ paymentMethodId: ids.cashA, amount: '1501' }],
      });
      await bad(
        [phone(1, { discountType: 'FIXED', discountValue: '1501' })],
        400,
      );
      await bad([{ variantId: ids.charger, carePlanId: ids.care }], 400);
      await bad([{ variantId: ids.charger, kind: 'BACKORDER' }], 400);
      await bad([phone(90, { kind: 'TRADE_IN' })], 400);
      await bad([phone('unknown')], 409);
      await bad([{ variantId: ids.charger, quantity: 5000 }], 409);
    });

    it('saves one sale for a repeated Idempotency-Key', async () => {
      const send = () =>
        http()
          .post('/api/sales')
          .set(as('admin', ids.a))
          .set('Idempotency-Key', `${tag}-same`)
          .send({
            customerId: ids.customer,
            items: [{ variantId: ids.charger }],
          });
      const first = await send();
      const second = await send();
      expect(first.status).toBe(201);
      expect(data(second).id).toBe(data(first).id);
      await undo(data(first));
    });

    it('lets one of two cashiers sell the last unit', async () => {
      const results = await Promise.all(
        [1, 2].map(() =>
          post('sales', { customerId: ids.customer, items: [phone(1)] }),
        ),
      );
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        201, 409,
      ]);
      await undo(data(results.find((r) => r.status === 201)!));
    });

    it('keeps the credit limit', async () => {
      const over = { customerId: ids.limited, items: [phone(1)] };
      expect((await post('sales', over)).status).toBe(409);
      const sale = await created('sales', {
        ...over,
        payments: [{ paymentMethodId: ids.cashA, amount: '500' }],
      });
      expect(
        (
          await put(`sales/${sale.id}`, {
            customerId: ids.limited,
            items: [phone(1, { unitPrice: '1501' })],
          })
        ).status,
      ).toBe(409);
      await undo(sale);
    });

    it('checks permissions and branches', async () => {
      const sale = await sell([{ variantId: ids.charger }]);
      expect((await get(`sales/${sale.id}`, {}, 'clerk')).status).toBe(404);
      const body = {
        customerId: ids.customer,
        items: [{ variantId: ids.charger }],
      };
      expect((await post('sales', body, ids.a, 'clerk')).status).toBe(403);
      expect(
        (await http().delete(`/api/sales/${sale.id}`).set(as('clerk'))).status,
      ).toBe(403);
      await undo(sale);

      await buy([chargers(1, '50')], {}, ids.b);
      const own = await post('sales', body, ids.b, 'clerk');
      expect(own.status, JSON.stringify(own.body)).toBe(201);
      expect(data(own).costTotal).toBeNull();
      expect(data(own).items[0].cost).toBeNull();
      const paying = await post(
        `sales/${data(own).id}/payments`,
        { paymentMethodId: ids.cashA, amount: '1' },
        ids.b,
        'clerk',
      );
      expect(paying.status).toBe(403);
    });

    it('lists what the counter can sell', async () => {
      const find = async (kind: string, search: string) =>
        data(await get(`lookups/${kind}`, { search }, 'admin', ids.a));
      const variants = await find('pos-variants', `${TAG}-CHARGER`);
      expect(JSON.stringify(variants)).toContain('"stock":50');
      const serials = await find('pos-serials', S(1));
      expect(JSON.stringify(serials)).toContain(S(1));
      // DATA-SAL-3/4: the item fields are a named schema per kind.
      expect(serials.items[0]).toMatchObject({
        serial: S(1),
        variantId: ids.phone,
        sku: expect.any(String),
        productName: expect.any(String),
        tracking: 'SERIAL',
        mrp: expect.any(String),
      });
      // DATA-SAL-5: what a unit cost, for holders of inventory:costs.
      const unit = await prisma.serialUnit.findUniqueOrThrow({
        where: { serial: S(1) },
      });
      expect(serials.items[0].cost).toBe(unit.unitCost!.toFixed(4));
      const level = await prisma.stockLevel.findUniqueOrThrow({
        where: {
          branchId_variantId: { branchId: ids.a, variantId: ids.charger },
        },
      });
      expect(variants.items[0].cost).toBe(level.avgCost.toFixed(4));
      const asClerk = data(
        await get(
          'lookups/pos-variants',
          { search: `${TAG}-CHARGER` },
          'clerk',
          ids.b,
        ),
      );
      expect(asClerk.items[0].cost).toBeNull();
      const kinds = data(await get('lookups')).items as {
        kind: string;
        itemSchema: string | null;
        permission: string | null;
      }[];
      const kind = (name: string) => kinds.find((k) => k.kind === name);
      expect(kind('pos-serials')).toMatchObject({
        itemSchema: 'PosSerialLookupItemDto',
        permission: 'sales:write',
      });
      expect(kind('sale-return-items')?.itemSchema).toBe(
        'SaleReturnLookupItemDto',
      );
      expect(kind('sellers')).toMatchObject({
        itemSchema: 'EmployeeLookupItemDto',
        permission: null,
      });
    });
  });

  describe('editing', () => {
    it('moves only changed goods and reposts the money', async () => {
      const before = await books();
      const sale = await sell([phone(1), phone(2)]);
      const kept = sale.items[0].id;
      const res = await put(`sales/${sale.id}`, {
        customerId: ids.customer,
        items: [phone(1, { unitPrice: '1400' }), phone(3)],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(data(res)).toMatchObject({
        grandTotal: '2900.00',
        costTotal: '2000.0000',
      });
      expect(data(res).items[0].id).toBe(kept);
      expect((await unit(2)).status).toBe('IN_STOCK');
      expect((await unit(3)).status).toBe('SOLD');
      expect(await balance('RECEIVABLES')).toBe('2900.00');

      await post(`sales/${sale.id}/payments`, {
        paymentMethodId: ids.cashA,
        amount: '2000',
      });
      const edit = (more: object) =>
        put(`sales/${sale.id}`, {
          customerId: ids.customer,
          items: [phone(1)],
          ...more,
        });
      expect((await edit({})).status).toBe(409);
      expect(
        (await edit({ customerId: ids.limited, items: [phone(1), phone(3)] }))
          .status,
      ).toBe(409);

      const seller = await http()
        .patch(`/api/sales/${sale.id}/seller`)
        .set(as('admin'))
        .send({ sellerId: ids.director });
      expect(seller.status).toBe(200);
      expect(data(seller).seller.id).toBe(ids.director);

      // DATA-SAL-2: the delivery details alone.
      const deliver = (body: object) =>
        http().patch(`/api/sales/${sale.id}`).set(as('admin')).send(body);
      const named = await deliver({
        recipientName: 'Karim',
        recipientPhone: '01711111111',
        address: 'House 1, Gulshan',
      });
      expect(named.status, JSON.stringify(named.body)).toBe(200);
      const moved = await deliver({ address: 'House 2, Banani' });
      expect(data(moved)).toMatchObject({
        recipientName: 'Karim',
        address: 'House 2, Banani',
        grandTotal: data(named).grandTotal,
      });
      expect(data(moved).items).toHaveLength(data(named).items.length);
      expect(data(await deliver({ address: null })).address).toBeNull();
      expect((await deliver({ items: [] })).status).toBe(400);
      await undo(sale);
      expect(await books()).toEqual(before);
    });
  });

  describe('back-orders', () => {
    it('get their unit and cost from the purchase', async () => {
      const sale = await sell([phone(50, { kind: 'BACKORDER' })]);
      expect(sale.items[0]).toMatchObject({ isWaiting: true, cost: null });
      expect(
        (
          await post('sales', {
            customerId: ids.customer,
            items: [phone(50, { kind: 'BACKORDER' })],
          })
        ).status,
      ).toBe(409);
      const bought = (branchId: string, variantId: string) =>
        post(
          'purchases',
          {
            supplierId: ids.supplier,
            items: [{ variantId, serials: [S(50)], unitPrice: '900' }],
          },
          branchId,
        );
      expect((await bought(ids.b, ids.phone)).status).toBe(409);
      expect((await bought(ids.a, ids.tablet)).status).toBe(409);
      const cost = await balance('COST_OF_GOODS_SOLD');
      const purchase = await bought(ids.a, ids.phone);
      expect(purchase.status, JSON.stringify(purchase.body)).toBe(201);
      const now = data(await get(`sales/${sale.id}`));
      expect(now.items[0].isWaiting).toBe(false);
      expect(now.costTotal).toBe(now.items[0].cost);
      expect((await unit(50)).status).toBe('SOLD');
      expect(
        new Decimal(await balance('COST_OF_GOODS_SOLD')).minus(cost).toFixed(4),
      ).toBe(now.items[0].cost);
      // The unit is with the customer.
      expect((await del(`purchases/${data(purchase).id}`)).status).toBe(409);

      const edited = await put(`sales/${sale.id}`, {
        customerId: ids.customer,
        items: [phone(50, { kind: 'BACKORDER', unitPrice: '1600' })],
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(data(edited).items[0]).toMatchObject({
        kind: 'BACKORDER',
        isWaiting: false,
      });
      await undo(sale);
      expect((await unit(50)).status).toBe('IN_STOCK');
      expect(await balance('COST_OF_GOODS_SOLD')).toBe(cost);
    });

    it('become ordinary lines when in stock here, and free the serial when deleted', async () => {
      const sale = await sell([phone(1, { kind: 'BACKORDER' })]);
      expect(sale.items[0]).toMatchObject({ kind: 'STOCK', isWaiting: false });
      await undo(sale);
      await undo(await sell([phone(51, { kind: 'BACKORDER' })]));
      await undo(await sell([phone(51, { kind: 'BACKORDER' })]));
      await move(6, ids.a, ids.b);
      expect(
        (
          await post('sales', {
            customerId: ids.customer,
            items: [phone(6, { kind: 'BACKORDER' })],
          })
        ).status,
      ).toBe(409);
      await move(6, ids.b, ids.a);
    });
  });

  describe('trade-ins', () => {
    it('are a purchase from the customer, deducted from the sale', async () => {
      const before = await books();
      const sale = await sell([
        phone(1),
        phone(60, { kind: 'TRADE_IN', unitPrice: '600' }),
      ]);
      expect(sale).toMatchObject({
        tradeInTotal: '600.00',
        grandTotal: '900.00',
        dueAmount: '900.00',
        totalQuantity: 1,
      });
      expect((await unit(60)).status).toBe('IN_STOCK');
      const purchase = data(await get(`purchases/${sale.tradeInPurchase.id}`));
      expect(purchase).toMatchObject({
        kind: 'EXCHANGE',
        grandTotal: '600.00',
        paymentStatus: 'PAID',
      });
      expect((await del(`purchases/${purchase.id}`)).status).toBe(404);

      const edited = await put(`sales/${sale.id}`, {
        customerId: ids.customer,
        items: [phone(1), phone(60, { kind: 'TRADE_IN', unitPrice: '700' })],
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(data(edited).grandTotal).toBe('800.00');
      await undo(sale);
      expect((await get(`purchases/${purchase.id}`)).status).toBe(404);
      expect(await books()).toEqual(before);
    });

    it('worth more than the sale are paid out', async () => {
      const before = await books();
      const items = [
        { variantId: ids.charger, unitPrice: '100' },
        phone(61, { kind: 'TRADE_IN', unitPrice: '600' }),
      ];
      const sale = await sell(items, {
        payments: [{ paymentMethodId: ids.cashA, amount: '200' }],
      });
      expect(sale).toMatchObject({
        grandTotal: '-500.00',
        paidAmount: '200.00',
        dueAmount: '300.00',
        paymentStatus: 'PARTIALLY_PAID',
      });
      expect(
        new Decimal(await balance('PAYABLES'))
          .minus(before.payables)
          .toFixed(2),
      ).toBe('300.00');
      const paid = await post(`sales/${sale.id}/payments`, {
        paymentMethodId: ids.cashA,
        amount: '300',
      });
      expect(paid.status, JSON.stringify(paid.body)).toBe(201);
      expect(data(paid).paymentStatus).toBe('PAID');
      // The new total would leave the customer overpaid.
      expect(
        (
          await put(`sales/${sale.id}`, {
            customerId: ids.customer,
            items: [items[0]],
          })
        ).status,
      ).toBe(409);
      await undo(sale);
      expect(await books()).toEqual(before);
    });

    it('can be a unit we sold, which then belongs to the newer sale', async () => {
      const before = await books();
      const first = await sell([phone(1)]);
      const second = await sell([
        phone(2),
        phone(1, { kind: 'TRADE_IN', unitPrice: '800' }),
      ]);
      expect((await unit(1)).status).toBe('IN_STOCK');
      const third = await sell([phone(1)]);
      expect((await del(`sales/${first.id}`)).status).toBe(409);
      expect((await del(`sales/${second.id}`)).status).toBe(409);
      await undo(third);
      await undo(second);
      expect((await unit(1)).status).toBe('SOLD');
      await undo(first);
      expect(await books()).toEqual(before);
    });
  });

  it('keeps stock and books in step, and is quick', async () => {
    const times: number[] = [];
    for (let i = 0; i < 20; i++) {
      const start = performance.now();
      const sale = await sell(
        [
          ...[1, 2, 3, 4, 5].map((n) => phone(n)),
          ...[1, 2, 3, 4, 5].map((n) => ({
            variantId: ids.charger,
            unitPrice: String(100 + n),
          })),
        ],
        { payments: [{ paymentMethodId: ids.cashA, amount: '1000' }] },
      );
      times.push(performance.now() - start);
      await undo(sale);
    }
    times.sort((a, b) => a - b);
    console.log(
      `Sale of 10 lines: median ${times[10].toFixed(0)} ms, p95 ${times[18].toFixed(0)} ms`,
    );
    const res = await post('stock/verify');
    expect(data(res)).toMatchObject({ ok: true, levels: [], serials: [] });
    const value = (await level(ids.phone)).value;
    expect(
      new Decimal(value).plus((await level(ids.charger)).value).toFixed(2),
    ).toBe(await balance('INVENTORY'));
  }, 30_000);
});
