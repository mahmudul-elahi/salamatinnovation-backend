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
import { AuditService } from '../src/modules/audit/audit.service.js';
import { ACTIVE_IDS_CACHE_KEY } from '../src/modules/branches/branches.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Works in two branches of its own.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const CLERK_PASSWORD = 'Clerk@123456';

describe('Dashboard, profit and closing (e2e)', () => {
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
  let bank = '';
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
    bank = (
      await prisma.paymentMethod.create({
        data: {
          name: `${tag} Bank`,
          type: PaymentMethodType.BANK,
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
          in: ['closing:read', 'closing:write', 'statements:read'],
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
      await prisma.dayClosing.deleteMany({ where: { branchId: inBranches } });
      await prisma.bankRecord.deleteMany({ where: { branchId: inBranches } });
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

  const ok = async (path: string, query: Record<string, string> = {}) => {
    const res = await get(path, { branchId: ids.a, ...query });
    expect(res.status, `${path}: ${JSON.stringify(res.body)}`).toBe(200);
    return data(res);
  };
  const report = (key: string, query: Record<string, string> = {}) =>
    ok(`reports/${key}`, query);
  const put = (
    date: string,
    body: object,
    who: keyof typeof tokens = 'admin',
    branchId = ids.a,
  ) =>
    http().put(`/api/day-closings/${date}`).set(as(who, branchId)).send(body);

  it('dashboard totals equal the reports', async () => {
    const statistics = await ok('dashboard/statistics');
    for (const [name, key] of [
      ['sales', 'sales'],
      ['purchases', 'purchases'],
      ['saleReturns', 'sale-returns'],
      ['purchaseReturns', 'purchase-returns'],
    ]) {
      const { totals, meta } = await report(key);
      expect(statistics[name], key).toEqual({
        count: meta.total,
        total: totals.total,
      });
    }
    expect(statistics).toMatchObject({ customers: 1, suppliers: 1 });

    const days = { from: day(1), to: day(0) };
    const trade = await ok('dashboard/trade', days);
    expect(trade).toMatchObject({ unit: 'day', ...days });
    expect(
      trade.items.map((i: { period: string; sales: string }) => [
        i.period,
        i.sales,
      ]),
    ).toEqual([
      [day(1), '200.00'],
      [day(0), '1000.00'],
    ]);
    const total = await ok('dashboard/trade', { range: 'TOTAL' });
    expect(total.unit).toBe('year');
    // 1000 from the customer; 200 for the trade-in and 300 refunded.
    expect(await ok('dashboard/payments', days)).toMatchObject({
      received: '1000.00',
      sent: '500.00',
    });
    for (const range of ['TODAY', 'LAST_WEEK', 'THIS_YEAR']) {
      await ok('dashboard/payments', { range });
    }

    const products = await ok('dashboard/top-products', days);
    expect(
      products.items.map((i: { quantity: number; total: string }) => [
        i.quantity,
        i.total,
      ]),
    ).toEqual([
      [2, '3000.00'],
      [2, '200.00'],
    ]);
    const customers = await ok('dashboard/top-customers', {
      ...days,
      limit: '1',
    });
    expect(customers.items).toMatchObject([
      { id: ids.customer, sales: 3, total: '1200.00' },
    ]);
    expect((await get('dashboard/trade', { range: 'SOON' })).status).toBe(400);
  });

  it('profit per line agrees with the journal', async () => {
    const days = { from: day(1), to: day(0) };
    // 1200 sales - (8500 + 2000) bought - 1500 returned - 100 rent.
    expect(await ok('profit/trading-result', days)).toMatchObject({
      result: '-10900.00',
      status: 'loss',
    });
    const statement = await ok('profit/income-statement', days);
    expect(statement).toMatchObject({
      sales: '3200.00',
      saleReturns: '1500.00',
      netSales: '1700.00',
      costOfGoods: '1100.00',
      grossProfit: '600.00',
      totalExpenses: '100.00',
      netProfit: '500.00',
    });
    expect(statement.expenses).toMatchObject([{ name: `${tag} Rent` }]);
    const profit = await report('profit', days);
    expect(profit.totals).toEqual({
      quantity: 3,
      sale: '1700.00',
      cost: '1100.00',
      profit: '600.00',
    });
    for (const by of ['invoice', 'product', 'brand', 'category', 'seller']) {
      expect((await report(`profit-by-${by}`, days)).totals, by).toEqual(
        profit.totals,
      );
    }
  });

  it('spreads an invoice’s charges over its lines, to the last cent', async () => {
    const sale = await sell(
      [1, 2, 3].map(() => ({
        variantId: ids.charger,
        quantity: 1,
        unitPrice: '100',
      })),
      { date: day(3), shippingCost: '10' },
    );
    const { items, totals } = await report('profit', {
      from: day(3),
      to: day(3),
    });
    expect(items.map((i: { sale: string }) => i.sale)).toEqual([
      '103.33',
      '103.34',
      '103.33',
    ]);
    expect(totals).toMatchObject({ sale: '310.00', profit: '160.00' });
    const byProduct = await report('profit', {
      from: day(3),
      to: day(3),
      search: sale.number,
      sortBy: 'sale',
    });
    expect(byProduct.items[0].sale).toBe('103.34');
  });

  it('daily closing: opening and the rows make the closing balance', async () => {
    await created('deposits', {
      title: 'Float',
      directorId: ids.director,
      paymentMethodId: ids.cashA,
      amount: '40',
      date: day(1),
    });
    const today = { from: day(0), to: day(0) };
    const closing = await report('daily-closing', { ...today, limit: '100' });
    const [first] = closing.items;
    expect(first).toMatchObject({
      particular: 'Opening balance',
      balance: '40.00',
    });
    let balance = 40;
    for (const row of closing.items) {
      balance += Number(row.moneyIn) - Number(row.moneyOut);
      expect(Number(row.balance)).toBeCloseTo(balance, 2);
    }
    // 1000 + 5000 in; 200 + 300 + 100 + 700 out.
    expect(balance).toBe(4740);
    expect(closing.totals).toEqual({
      moneyIn: '6000.00',
      moneyOut: '1300.00',
    });
    const sale = closing.items.find(
      (r: { particular: string }) => r.particular === 'Sale',
    );
    expect(sale.products).toContain(`${tag} Phone x 1`);
    const [method] = (await report('balances', today)).items;
    expect(method.closing).toBe('4740.00');

    const cash = await report('daily-closing', {
      ...today,
      paymentMethodId: ids.cashA,
    });
    expect(cash.meta.total).toBe(7);
    const due = await report('daily-closing', { ...today, status: 'DUE' });
    for (const row of due.items) {
      expect(row).toMatchObject({ status: 'DUE', balance: null });
    }
  });

  it('lists the rows behind a day', async () => {
    const rows = (report: string, query: Record<string, string> = {}) =>
      ok(`day-closings/${day(0)}/rows/${report}`, { limit: '100', ...query });
    const sold = await rows('profit-loss');
    expect(sold.items.length).toBeGreaterThan(0);
    const sum = (list: { total: string }[]) =>
      list.reduce((total, row) => total + Number(row.total), 0);
    expect(sum(sold.items)).toBeCloseTo(Number(sold.totals.total), 2);
    const profit = await ok('profit/income-statement', {
      from: day(0),
      to: day(0),
    });
    expect(Number(sold.totals.total)).toBeCloseTo(
      Number(profit.grossProfit),
      2,
    );

    const money = await rows('closing-balance');
    expect(
      money.items.find((r: { id: string }) => r.id === ids.cashA),
    ).toMatchObject({
      opening: '40.00',
      moneyIn: '6000.00',
      moneyOut: '1300.00',
      total: '4740.00',
    });
    const sheet = await rows('balance-sheet');
    expect(Number(sheet.totals.assets)).toBeCloseTo(
      Number(sheet.totals.liabilities) + Number(sheet.totals.equity),
      2,
    );
    const stock = await rows('stock', { limit: '1' });
    expect(stock.items).toHaveLength(1);
    expect(stock.meta.total).toBeGreaterThan(1);
    expect(
      (await get(`day-closings/${day(0)}/rows/nothing`, { branchId: ids.a }))
        .status,
    ).toBe(400);
  });

  it('tells who a unit was bought from and sold to', async () => {
    const unit = await prisma.serialUnit.findFirstOrThrow({
      where: { status: 'SOLD', branchId: ids.a, serial: { startsWith: TAG } },
    });
    const { items } = await ok('serials', { search: unit.serial });
    expect(items[0]).toMatchObject({
      serial: unit.serial,
      supplier: { name: expect.stringContaining(tag) },
      customer: { name: expect.any(String) },
      salePrice: expect.stringMatching(/^\d+\.\d{2}$/),
    });
    const history = await ok('serials/events', { search: unit.serial });
    const kinds = history.items.map(
      (e: { party: { kind: string } | null }) => e.party?.kind,
    );
    expect(kinds).toEqual(expect.arrayContaining(['SUPPLIER', 'CUSTOMER']));
  });

  it('balance sheet: who owes us and whom we owe', async () => {
    const { items } = await report('contact-balances');
    expect(
      items.map((i: { name: string; status: string }) => [i.name, i.status]),
    ).toContainEqual([`${tag} supplier`, 'PAYABLE']);
    const payable = await report('contact-balances', { status: 'payable' });
    const receivable = await report('contact-balances', {
      status: 'receivable',
    });
    expect(payable.meta.total + receivable.meta.total).toBe(items.length);
    expect(
      payable.items.find((i: { name: string }) => i.name === `${tag} supplier`)
        .balance,
    ).toBe('-8500.00');
  });

  it('bank records move money, and are fixed once reconciled', async () => {
    const body = { bankMethodId: bank, amount: '1000', reference: 'SLIP-1' };
    expect(
      (await post('bank-records', { ...body, type: 'TRANSFER' })).status,
    ).toBe(400);
    expect(
      (
        await post('bank-records', {
          ...body,
          type: 'DEPOSIT',
          bankMethodId: ids.cashA,
        })
      ).status,
    ).toBe(400);
    const record = await created('bank-records', {
      ...body,
      type: 'DEPOSIT',
      otherMethodId: ids.cashA,
    });
    expect(record).toMatchObject({ status: 'PENDING', amount: '1000.00' });
    const held = async () =>
      Object.fromEntries(
        (await ok(`day-closings/${day(0)}`)).methods.map(
          (m: { paymentMethod: { id: string }; expected: string }) => [
            m.paymentMethod.id,
            m.expected,
          ],
        ),
      );
    expect(await held()).toMatchObject({
      [bank]: '1000.00',
      [ids.cashA]: '3740.00',
    });

    const path = `/api/bank-records/${record.id}`;
    const changed = await http()
      .patch(path)
      .set(as('admin', ids.a))
      .send({ amount: '740' });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(await held()).toMatchObject({
      [bank]: '740.00',
      [ids.cashA]: '4000.00',
    });

    const statement = (csv: string, bankMethodId = bank) =>
      http()
        .post('/api/bank-records/statement')
        .set(as('admin', ids.a))
        .field('bankMethodId', bankMethodId)
        .attach('file', Buffer.from(csv), 'statement.csv');
    const compared = await statement(
      `Account;001\nDate;Particulars;Debit;Credit\n${day(0)};Cash SLIP-1;;740.00\n${day(0)};Charge;25;\n`,
    );
    expect(compared.status, JSON.stringify(compared.body)).toBe(200);
    expect(data(compared)).toMatchObject({
      matched: 1,
      mismatched: 0,
      missing: 1,
      lines: [
        {
          status: 'MATCHED',
          bankAmount: '740.00',
          systemAmount: '740.00',
          bankRecordId: record.id,
          isReconciled: false,
        },
        { status: 'MISSING', bankAmount: '-25.00', systemAmount: null },
      ],
    });
    const unread = await statement('Name;Phone\nA;1\n');
    expect(unread.status).toBe(422);
    expect(unread.body.code).toBe('MISSING_COLUMNS');
    expect((await statement('Date;Amount\n', ids.cashA)).status).toBe(400);

    const reconcile = (reconciled: boolean) =>
      post('bank-records/reconcile', { ids: [record.id], reconciled });
    expect(data(await reconcile(true))).toEqual({ changed: 1 });
    expect(data(await reconcile(true))).toEqual({ changed: 0 });
    expect((await ok('bank-records', { status: 'PENDING' })).items).toEqual([]);
    expect((await ok('bank-records', { search: 'slip-1' })).items).toHaveLength(
      1,
    );
    const remove = () => http().delete(path).set(as('admin', ids.a));
    expect((await remove()).status).toBe(409);
    await reconcile(false);
    expect((await remove()).status).toBe(204);
    expect(await held()).toMatchObject({ [ids.cashA]: '4740.00' });
  });

  it('counts, locks and reopens a day', async () => {
    const today = day(0);
    const lock = (date = today, who: keyof typeof tokens = 'admin') =>
      post(
        `day-closings/${date}/lock`,
        {},
        who === 'admin' ? ids.a : ids.b,
        who,
      );
    const reopen = (date = today) => post(`day-closings/${date}/reopen`);
    const count = (counted: string, more: object = {}) =>
      put(today, {
        counts: [{ paymentMethodId: ids.cashA, counted }],
        ...more,
      });

    expect((await lock()).status).toBe(409);
    expect((await put(today, { counts: [] })).status).toBe(400);
    expect((await put(day(-2), { counts: [] })).status).toBe(400);
    expect((await put('2026-02-30', { counts: [] })).status).toBe(400);
    expect((await count('4700', { cashNotes: { '1000': 4 } })).status).toBe(
      400,
    );
    const submitted = await count('4700', {
      cashNotes: { '1000': 4, '500': 1, '200': 1 },
      note: 'Forty short',
    });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    expect(data(submitted)).toMatchObject({
      status: 'SUBMITTED',
      isLocked: false,
      changedSinceCount: false,
      documents: { sales: { count: 2 }, expenses: { total: '100.00' } },
    });
    expect(
      data(submitted).methods.find(
        (m: { paymentMethod: { id: string } }) =>
          m.paymentMethod.id === ids.cashA,
      ),
    ).toMatchObject({
      opening: '40.00',
      expected: '4740.00',
      counted: '4700.00',
      difference: '-40.00',
    });
    // The same count by tender: cash goes to the branch's one cash method.
    const byTender = await put(today, {
      tenders: { cash: '4700' },
      cashNotes: { '1000': 4, '500': 1, '200': 1 },
      note: 'Forty short',
    });
    expect(byTender.status, JSON.stringify(byTender.body)).toBe(200);
    expect(data(byTender).tenders.cash).toMatchObject({
      methodCount: 1,
      expected: '4740.00',
      counted: '4700.00',
      difference: '-40.00',
    });
    expect((await put(today, { tenders: { pos: '0' } })).status).toBe(400);

    // The shortage is written off, so the day has to be counted again.
    const { id: categoryId } = await created('expense-categories', {
      name: `${tag} Cash short`,
    });
    const expense = (date: string) => ({
      title: 'Cash short',
      categoryId,
      paymentMethodId: ids.cashA,
      amount: '40',
      date,
    });
    const short = await created('expenses', expense(today));
    expect((await ok(`day-closings/${today}`)).changedSinceCount).toBe(true);
    expect((await lock()).status).toBe(409);
    expect((await count('4700')).status).toBe(200);
    // Deleted again before anything is sent: only the queued event matters.
    const endpoint = await prisma.webhookEndpoint.create({
      data: {
        name: `${tag} closing`,
        url: 'https://example.com/',
        secret: 'x',
        events: ['closing.reconciled'],
      },
    });
    app.get(AuditService).forgetSubscriptions();
    const locked = await lock();
    await prisma.webhookEndpoint.delete({ where: { id: endpoint.id } });
    app.get(AuditService).forgetSubscriptions();
    const told = await prisma.webhookOutbox.findMany({
      where: { event: 'closing.reconciled' },
    });
    expect(told.map((row) => row.data)).toContainEqual(
      expect.objectContaining({ branchId: ids.a, date: today }),
    );
    expect(locked.status, JSON.stringify(locked.body)).toBe(200);
    expect(data(locked)).toMatchObject({
      status: 'LOCKED',
      lockedThrough: today,
    });

    // Nothing up to that day moves any more.
    for (const date of [today, day(2)]) {
      const refused = await post('expenses', expense(date));
      expect(refused.status).toBe(409);
      expect(refused.body.message).toContain('closed up to');
    }
    const admin = as('admin', ids.a);
    expect(
      (await http().delete(`/api/expenses/${short.id}`).set(admin)).status,
    ).toBe(409);
    const [sale] = (await report('sales')).items;
    expect(
      (await http().delete(`/api/sales/${sale.id}`).set(admin)).status,
    ).toBe(409);
    expect(
      (await post('sales', { customerId: ids.customer, items: [phone(5)] }))
        .status,
    ).toBe(409);
    expect((await count('1')).status).toBe(409);
    expect((await ok(`day-closings/${day(1)}`)).isLocked).toBe(true);
    // The other branch is still open.
    expect(
      (await ok(`day-closings/${today}`, { branchId: ids.b })).isLocked,
    ).toBe(false);

    // Without a branch: all of them added up, to read only.
    const allRes = await get(`day-closings/${today}`);
    expect(allRes.status, JSON.stringify(allRes.body)).toBe(200);
    const all = data(allRes);
    expect(all).toMatchObject({
      branch: null,
      status: 'OPEN',
      isLocked: false,
      lockedThrough: null,
    });
    expect(
      all.branches.filter((b: { branch: { id: string } }) =>
        [ids.a, ids.b].includes(b.branch.id),
      ),
    ).toMatchObject([
      { branch: { id: ids.a }, status: 'LOCKED', lockedThrough: today },
      { branch: { id: ids.b }, status: 'OPEN', lockedThrough: null },
    ]);
    const one = await ok(`day-closings/${today}`);
    const cashOf = (d: typeof one) =>
      d.methods.find(
        (m: { paymentMethod: { id: string } }) =>
          m.paymentMethod.id === ids.cashA,
      );
    expect(cashOf(all)).toEqual(cashOf(one));
    expect(all.documents.sales.count).toBeGreaterThanOrEqual(
      one.documents.sales.count,
    );
    expect(
      (
        await http()
          .put(`/api/day-closings/${today}`)
          .set(as('admin'))
          .send({ counts: [] })
      ).status,
    ).toBe(400);
    expect(
      (await http().get(`/api/day-closings/${today}/z-report`).set(as('admin')))
        .status,
    ).toBe(200);

    const pdf = await http()
      .get(`/api/day-closings/${today}/z-report`)
      .set(admin)
      .buffer()
      .parse((res, done) => {
        const parts: Buffer[] = [];
        res.on('data', (part: Buffer) => parts.push(part));
        res.on('end', () => done(null, Buffer.concat(parts)));
      });
    expect(pdf.status).toBe(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

    expect((await reopen(day(1))).status).toBe(409);
    expect(data(await reopen()).status).toBe('OPEN');
    expect(
      (await http().delete(`/api/expenses/${short.id}`).set(admin)).status,
    ).toBeLessThan(300);
    expect((await ok('day-closings')).items).toMatchObject([
      { date: today, status: 'OPEN', difference: '0.00' },
    ]);
  });

  it('never posts into a day while it is being locked', async () => {
    const today = day(0);
    const counted = (await ok(`day-closings/${today}`)).methods.map(
      (m: { paymentMethod: { id: string }; expected: string }) => ({
        paymentMethodId: m.paymentMethod.id,
        counted: m.expected,
      }),
    );
    expect((await put(today, { counts: counted })).status).toBe(200);
    const [lock, ...deposits] = await Promise.all([
      post(`day-closings/${today}/lock`),
      ...[1, 2, 3, 4].map(() =>
        post('deposits', {
          title: 'Race',
          directorId: ids.director,
          paymentMethodId: ids.cashA,
          amount: '1',
        }),
      ),
    ]);
    const saved = deposits.filter((res) => res.status === 201).length;
    expect(lock.status === 200 ? saved === 0 : saved > 0).toBe(true);
    if (lock.status === 200) {
      expect((await post(`day-closings/${today}/reopen`)).status).toBe(200);
    }
  });

  it('keeps to the permissions and branches', async () => {
    const today = day(0);
    const status = async (path: string, query = {}) =>
      (await get(path, query, 'clerk', ids.b)).status;
    expect(await status(`day-closings/${today}`)).toBe(200);
    expect(await status(`day-closings/${today}`, { branchId: ids.a })).toBe(
      403,
    );
    expect(await status(`day-closings/${today}/z-report`)).toBe(403);
    expect(await status('statements/daily-closing')).toBe(200);
    for (const path of [
      'dashboard/statistics',
      'profit/trading-result',
      'statements/profit',
      'bank-records',
    ]) {
      expect(await status(path), path).toBe(403);
    }
    expect((await put(today, { counts: [] }, 'clerk', ids.b)).status).toBe(200);
    expect(
      (await post(`day-closings/${today}/lock`, {}, ids.b, 'clerk')).status,
    ).toBe(403);
  });
});
