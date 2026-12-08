import { randomBytes } from 'node:crypto';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/bcrypt';
import { ContactOrigin, ContactType, PaymentMethodType } from '@prisma/client';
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

describe('Reports and statements (e2e)', () => {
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

  /** A date that many days ago, in the business time zone. */
  const day = (ago: number) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(
      new Date(Date.now() - ago * 86_400_000),
    );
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
  const get = (
    path: string,
    query: Record<string, string> = {},
    who: keyof typeof tokens = 'admin',
    branchId?: string,
  ) => http().get(`/api/${path}`).query(query).set(as(who, branchId));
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
          kind: 'DIRECTOR',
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
          in: ['statements:read', 'statements:export', 'sales:read'],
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
    await records();
  });

  /** One of everything the reports list, in branch a. */
  const records = async () => {
    const cash = (amount: string) => ({ paymentMethodId: ids.cashA, amount });
    const sale = await sell([phone(1)], { payments: [cash('1000')] });
    await sell([{ variantId: ids.charger, quantity: 2, unitPrice: '100' }], {
      date: day(1),
    });
    // The trade-in is worth 500 more; 200 of it is paid out.
    await sell(
      [phone(3), phone('T', { kind: 'TRADE_IN', unitPrice: '2000' })],
      {
        payments: [cash('200')],
      },
    );
    await created('sale-returns', {
      items: [{ saleItemId: sale.items[0].id }],
      refund: cash('300'),
    });
    const transfer = await created('stock-transfers', {
      toBranchId: ids.b,
      items: [{ serial: S(2) }],
    });
    expect(
      (await post(`stock-transfers/${transfer.id}/approve`)).status,
    ).toBeLessThan(300);
    await created('stock-adjustments', {
      type: 'DAMAGE',
      items: [{ serial: S(4) }],
    });
    const category = await created('expense-categories', {
      name: `${tag} Rent`,
    });
    await created('expenses', {
      title: 'Rent',
      categoryId: category.id,
      ...cash('100'),
    });
    await prisma.directorBranch.create({
      data: { directorId: ids.director, branchId: ids.a },
    });
    for (const [path, amount] of [
      ['deposits', '5000'],
      ['withdrawals', '700'],
    ]) {
      await created(path, {
        title: path,
        directorId: ids.director,
        ...cash(amount),
      });
    }
  };

  afterAll(async () => {
    if (prisma) {
      const inBranches = { in: [ids.a, ids.b].filter(Boolean) };
      const inVariants = {
        in: [ids.phone, ids.tablet, ids.charger].filter(Boolean),
      };
      await prisma.cashTransfer.deleteMany({
        where: { fromBranchId: inBranches },
      });
      await prisma.moneyEntry.deleteMany({ where: { branchId: inBranches } });
      await prisma.stockAdjustment.deleteMany({
        where: { branchId: inBranches },
      });
      await prisma.purchase.deleteMany({ where: { branchId: inBranches } });
      await prisma.warrantyClaim.deleteMany({
        where: { serialUnit: { variantId: inVariants } },
      });
      await prisma.saleReturn.deleteMany({ where: { branchId: inBranches } });
      await prisma.sale.deleteMany({ where: { branchId: inBranches } });
      await prisma.warrantyPolicy.deleteMany({
        where: { title: { startsWith: tag } },
      });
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

  const report = async (key: string, query: Record<string, string> = {}) => {
    const res = await get(`reports/${key}`, { branchId: ids.a, ...query });
    expect(res.status, `${key}: ${JSON.stringify(res.body)}`).toBe(200);
    return data(res);
  };

  it('lists the reports and opens every one, sorted by every column', async () => {
    const { items } = data(await get('reports'));
    expect(items.map((r: { key: string }) => r.key).sort()).toEqual([
      'balances',
      'cash-transfers',
      'contact-balances',
      'daily-closing',
      'damages',
      'deposits',
      'expenses',
      'profit',
      'profit-by-brand',
      'profit-by-category',
      'profit-by-invoice',
      'profit-by-product',
      'profit-by-seller',
      'purchase-returns',
      'purchases',
      'sale-returns',
      'sales',
      'sales-by-brand',
      'sales-by-category',
      'sales-by-product',
      'stock',
      'stock-levels',
      'stock-transfers',
      'suppliers',
      'transactions',
      'withdrawals',
    ]);
    const uuid = '00000000-0000-4000-8000-000000000000';
    for (const { key, filters, statuses, columns } of items) {
      await report(key);
      for (const column of columns) {
        await report(key, { sortBy: column.key, sortOrder: 'asc' });
      }
      // Every filter at once matches nothing, and runs.
      const all = Object.fromEntries(
        filters.map((name: string) => [
          name,
          (
            {
              from: day(5),
              to: day(0),
              search: "50%_o'ff",
              direction: 'IN',
              status: statuses.join(','),
              branchId: ids.a,
            } as Record<string, string>
          )[name] ?? `${uuid},${ids.a}`,
        ]),
      );
      expect((await report(key, all)).items, key).toEqual([]);
    }
  });

  it('sales and returns add up', async () => {
    const all = await report('sales');
    expect(all.meta.total).toBe(3);
    // 1500 + 200 - 500; 1000 received and 200 paid out.
    expect(all.totals).toEqual({
      quantity: 4,
      total: '1200.00',
      paid: '800.00',
      due: '400.00',
    });
    const paged = await report('sales', { limit: '1', sortBy: 'total' });
    expect(paged.items).toHaveLength(1);
    expect(paged.items[0]).toMatchObject({
      date: day(0),
      party: `${tag} customer`,
      paymentMethod: `${tag} Cash A`,
      total: '1500.00',
      status: 'PARTIALLY_PAID',
    });
    expect(paged.totals).toEqual(all.totals);
    const yesterday = { from: day(1), to: day(1) };
    expect((await report('sales', yesterday)).totals.total).toBe('200.00');
    const paidCash = await report('sales', { paymentMethodId: ids.cashA });
    expect(paidCash.meta.total).toBe(2);
    expect((await report('sales', { status: 'due' })).meta.total).toBe(1);

    expect((await report('sale-returns')).totals).toEqual({
      quantity: 1,
      total: '1500.00',
      paid: '300.00',
      due: '1200.00',
    });
    expect(
      (await report('sales-by-product')).items.map(
        (r: Record<string, unknown>) => [
          r.name,
          r.quantity,
          r.returned,
          r.total,
        ],
      ),
    ).toEqual([
      [`${tag} Phone`, 2, 1, '3000.00'],
      [`${tag} Charger`, 2, 0, '200.00'],
    ]);
    const parent = await created('categories', { name: `${tag} Parent` });
    await prisma.category.updateMany({
      where: { name: `${tag} Goods` },
      data: { parentId: parent.id },
    });
    const byCategory = await report('sales-by-category', {
      categoryId: parent.id,
    });
    expect(byCategory.totals.total).toBe('3200.00');
    expect((await report('sales-by-brand')).items[0].name).toBe('No brand');
  });

  it('purchases and suppliers agree', async () => {
    const bought = await report('purchases');
    expect(bought.items.map((r: { kind: string }) => r.kind).sort()).toEqual([
      'Supplier',
      'Trade-in',
    ]);
    const [supplier] = (await report('suppliers', { supplierId: ids.supplier }))
      .items;
    expect(supplier).toMatchObject({
      purchases: 1,
      total: '8500.00',
      due: '8500.00',
      refundDue: '0.00',
    });
  });

  it('count each unit in the branch it is in', async () => {
    const bySupplier = { supplierId: ids.supplier };
    const here = await report('stock', bySupplier);
    expect(here.totals).toEqual({ quantity: 5, sold: 1, inStock: 4, other: 0 });
    expect(here.items[0].serials).toContain(S(1));
    const there = await report('stock', { ...bySupplier, branchId: ids.b });
    expect(there.totals.inStock).toBe(1);
    const both = await report('stock', { branchId: `${ids.a},${ids.b}` });
    // With the trade-in.
    expect(both.totals.quantity).toBe(7);

    const levels = await report('stock-levels');
    expect(levels.totals.inStock).toBe(4 + 1 + 48);
    const [moved] = (await report('stock-levels', { branchId: ids.b })).items;
    expect(moved).toMatchObject({
      supplier: `${tag} supplier`,
      serials: S(2),
      inStock: 1,
      lastQuantity: 6,
    });
    const fromSupplier = await report('stock-levels', bySupplier);
    expect(fromSupplier.meta.total).toBe(2);
    expect((await report('stock-transfers')).totals.quantity).toBe(1);
    expect(
      (await report('stock-transfers', { branchId: ids.b })).meta.total,
    ).toBe(1);
    expect((await report('damages')).totals.quantity).toBe(1);
  });

  it('money reports agree with the books', async () => {
    expect((await report('expenses')).totals.total).toBe('100.00');
    expect((await report('deposits')).totals.total).toBe('5000.00');
    expect((await report('withdrawals')).totals.total).toBe('700.00');
    // 1000 - 200 - 300 - 100 + 5000 - 700.
    const moved = await report('transactions');
    expect(moved.items[0].balance).toBe('4700.00');
    const today = { from: day(0), to: day(0) };
    expect((await report('transactions', today)).items[0].balance).toBe(
      '4700.00',
    );
    expect(
      (await report('transactions', { direction: 'IN' })).items[0].balance,
    ).toBeNull();
    const [cash] = (await report('balances', today)).items;
    expect(cash).toMatchObject({
      opening: '0.00',
      moneyIn: moved.totals.moneyIn,
      moneyOut: moved.totals.moneyOut,
      closing: '4700.00',
    });
    const { items } = data(await get('accounts', { branchId: ids.a }));
    expect(
      items.find(
        (i: { paymentMethodId: string }) => i.paymentMethodId === ids.cashA,
      ).balance,
    ).toBe('4700.00');
    const tomorrow = { from: day(-1) };
    expect((await report('balances', tomorrow)).items[0]).toMatchObject({
      opening: '4700.00',
      closing: '4700.00',
      entries: 0,
    });
  });

  it('refuse bad filters', async () => {
    for (const query of [
      { from: '2026-02-31' },
      { from: day(0), to: day(1) },
      { customerId: 'x' },
      { status: 'GONE' },
      { directorId: ids.director },
      { sortBy: 'id" desc' },
      { limit: '101' },
      { page: '0' },
    ] as unknown as Record<string, string>[]) {
      const res = await get('reports/sales', query);
      expect(res.status, JSON.stringify(query)).toBe(400);
    }
    expect((await get('reports/nothing')).status).toBe(404);
  });

  it('statements are for today, with the rights to the records', async () => {
    const statement = data(await get('statements/sales', { branchId: ids.a }));
    expect(statement).toMatchObject({ from: day(0), to: day(0) });
    expect(statement.meta.total).toBe(2);
    expect((await get('statements/sales', { from: day(9) })).status).toBe(400);
    expect((await get('statements/stock')).status).toBe(404);

    const { items } = data(await get('statements', {}, 'clerk'));
    expect(items.map((r: { key: string }) => r.key)).toEqual(['sales']);
    expect((await get('statements/purchases', {}, 'clerk')).status).toBe(403);
    expect((await get('reports/sales', {}, 'clerk')).status).toBe(403);
    expect(
      (await get('statements/sales', { branchId: ids.a }, 'clerk')).status,
    ).toBe(403);
    // Only their own branch.
    expect(data(await get('statements/sales', {}, 'clerk')).meta.total).toBe(0);
  });

  it('come as PDF, Excel and CSV', async () => {
    const file = async (body: object, who: 'admin' | 'clerk' = 'admin') => {
      const res = await post('documents', body, undefined, who);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      for (let i = 0; i < 100; i++) {
        const job = data(await get(`documents/${data(res).id}`, {}, who));
        if (job.status === 'FAILED') throw new Error(job.error);
        if (job.status === 'DONE') break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const { body: bytes } = await get(
        `documents/${data(res).id}/download`,
        {},
        who,
      )
        .buffer()
        .parse((stream, done) => {
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          stream.on('end', () => done(null, Buffer.concat(chunks)));
        });
      return bytes as Buffer;
    };
    const csv = await file({
      kind: 'reports',
      format: 'csv',
      params: {
        report: 'sales',
        columns: ['paid'],
        filters: { from: day(0), branchId: [ids.a] },
      },
    });
    const lines = csv.toString('utf8').trim().split('\r\n');
    expect(lines[0]).toContain('Date,Invoice,Customer,Total,Received,Due');
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe('Total,,,1000,800,200');
    for (const format of ['pdf', 'xlsx']) {
      const bytes = await file({
        kind: 'statements',
        format,
        params: { report: 'stock-levels', filters: { branchId: ids.a } },
      });
      expect(bytes.subarray(0, 2).toString()).toBe(
        format === 'pdf' ? '%P' : 'PK',
      );
    }
    const refused = await post('documents', {
      kind: 'reports',
      format: 'pdf',
      params: { report: 'sales', columns: ['nope'] },
    });
    expect(refused.status).toBe(400);
    const hidden = await post(
      'documents',
      { kind: 'statements', format: 'pdf', params: { report: 'purchases' } },
      ids.b,
      'clerk',
    );
    expect(hidden.status).toBe(403);
  });
});
