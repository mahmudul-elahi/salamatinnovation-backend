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
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const CLERK_PASSWORD = 'Clerk@123456';

describe('Sale returns, warranty and product verification (e2e)', () => {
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
          in: ['sale_returns:read', 'sale_returns:write', 'sales:write'],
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

  const patch = (path: string, body: object) =>
    http().patch(`/api/${path}`).set(as('admin')).send(body);
  const takeBack = (items: object[], more: object = {}) =>
    created('sale-returns', { items, ...more });
  const undoReturn = async (id: string) => {
    for (const payment of data(await get(`sale-returns/${id}`)).payments) {
      if (payment.status !== 'POSTED') continue;
      const res = await post(`sale-returns/${id}/payments/${payment.id}/void`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    const res = await del(`sale-returns/${id}`);
    expect(res.status, JSON.stringify(res.body)).toBe(204);
  };
  const chargerSale = (quantity: number, more: object = {}) =>
    sell(
      [
        {
          variantId: ids.charger,
          quantity,
          unitPrice: '100',
          discountType: 'FIXED',
          discountValue: '100',
        },
      ],
      more,
    );

  describe('sale returns', () => {
    it('take units back, refund them and undo it all', async () => {
      const start = await books();
      const sale = await sell([phone(1, { carePlanId: ids.care }), phone(2)], {
        payments: [{ paymentMethodId: ids.cashA, amount: '3090' }],
      });
      const sold = await books();
      const found = data(
        await get(
          'lookups/sale-return-items',
          { search: S(1) },
          'admin',
          ids.a,
        ),
      );
      expect(JSON.stringify(found)).toContain(sale.number);

      const back = await takeBack([{ saleItemId: sale.items[0].id }], {
        refund: { paymentMethodId: ids.cashA, amount: '1000' },
      });
      expect(back.number).toMatch(/^SR-\d{6}$/);
      // The care plan is not given back by default.
      expect(back).toMatchObject({
        grandTotal: '1500.00',
        paidAmount: '1000.00',
        dueAmount: '500.00',
        paymentStatus: 'PARTIALLY_PAID',
      });
      expect(back.payments[0].number).toMatch(/^SRT-\d{6}$/);
      expect((await unit(1)).status).toBe('IN_STOCK');
      const after = await books();
      expect(Number(after.inventory) - Number(sold.inventory)).toBe(1000);
      expect(Number(after.cash) - Number(sold.cash)).toBe(-1000);
      expect(Number(after.receivables) - Number(sold.receivables)).toBe(-500);
      expect(await balance('SALES_RETURNS')).not.toBe('0.00');

      const detail = data(await get(`sales/${sale.id}`));
      expect(detail.items[0].returnedQuantity).toBe(1);
      expect(detail.returns).toEqual([{ id: back.id, number: back.number }]);

      const again = await post('sale-returns', {
        items: [{ saleItemId: sale.items[0].id }],
      });
      expect(again.status).toBe(409);
      // Its sale can't lose the line, or change its price.
      for (const items of [
        [phone(2)],
        [phone(1, { carePlanId: ids.care, unitPrice: '1600' }), phone(2)],
      ]) {
        const res = await put(`sales/${sale.id}`, {
          customerId: ids.customer,
          items,
        });
        expect(res.status).toBe(409);
      }
      const rest = await post(`sale-returns/${back.id}/payments`, {
        paymentMethodId: ids.cashA,
        amount: '500.01',
      });
      expect(rest.status).toBe(400);
      expect((await del(`sale-returns/${back.id}`)).status).toBe(409);

      const pdf = await get(`sale-returns/${back.id}/invoice`);
      expect(pdf.headers['content-type']).toContain('application/pdf');
      const moves = data(
        await get('sale-returns/transactions', { branchId: ids.a }),
      );
      expect(moves.items).toHaveLength(1);
      const listed = data(
        await get('sale-returns', { branchId: ids.a, search: sale.number }),
      );
      expect(listed.totals).toMatchObject({ quantity: 1, due: '500.00' });

      await undoReturn(back.id);
      expect((await unit(1)).status).toBe('SOLD');
      expect(await books()).toEqual(sold);
      await undo(sale);
      expect(await books()).toEqual(start);
    });

    it('give back exactly what a quantity line cost, in any steps', async () => {
      const before = await books();
      // 3 x 100 - 100 = 200.
      const sale = await chargerSale(3);
      const saleItemId = sale.items[0].id;
      const one = await takeBack([{ saleItemId }]);
      expect(
        (await post('sale-returns', { items: [{ saleItemId, quantity: 3 }] }))
          .status,
      ).toBe(409);
      const two = await takeBack([{ saleItemId, quantity: 2 }]);
      expect(Number(one.grandTotal) + Number(two.grandTotal)).toBe(200);
      expect(
        (
          await put(`sale-returns/${two.id}`, {
            items: [{ saleItemId, quantity: 1, unitPrice: '70' }],
          })
        ).status,
      ).toBe(400);
      const edited = await put(`sale-returns/${two.id}`, {
        items: [{ saleItemId, quantity: 1, unitPrice: '50' }],
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(data(edited).grandTotal).toBe('50.00');
      expect((await level(ids.charger)).quantity).toBe(49);
      await undoReturn(two.id);
      await undoReturn(one.id);
      await undo(sale);
      expect(await books()).toEqual(before);
    });

    it('come off what the customer owes, the returned sale first', async () => {
      const older = await sell([{ variantId: ids.charger, unitPrice: '100' }]);
      const sale = await sell([phone(1)], {
        payments: [{ paymentMethodId: ids.cashA, amount: '1000' }],
      });
      const back = await takeBack([{ saleItemId: sale.items[0].id }], {
        deduct: true,
      });
      // 500 off its own sale, 100 off the older one; 900 is left.
      expect(back.payments.map((p: { number: string }) => p.number)).toEqual([
        sale.number,
        older.number,
      ]);
      expect(back.dueAmount).toBe('900.00');
      const now = data(await get(`sales/${sale.id}`));
      expect(now).toMatchObject({ paymentStatus: 'PAID', dueAmount: '0.00' });
      expect(now.payments[1]).toMatchObject({
        type: 'RETURN_DEDUCTION',
        number: back.number,
      });
      expect((await post(`sale-returns/${back.id}/deductions`)).status).toBe(
        409,
      );
      // The credit pays for what they take next.
      const next = await sell([phone(2)]);
      const used = await post(`sale-returns/${back.id}/deductions`, {
        saleId: next.id,
      });
      expect(data(used)).toMatchObject({ paymentStatus: 'PAID' });
      expect(data(await get(`sales/${next.id}`)).dueAmount).toBe('600.00');
      await undoReturn(back.id);
      for (const s of [next, sale, older]) await undo(s);
    });

    it('keep faulty goods out of stock', async () => {
      const before = await books();
      const sale = await sell([
        phone(1),
        { variantId: ids.charger, unitPrice: '100', quantity: 2 },
      ]);
      const stock = [await level(ids.phone), await level(ids.charger)];
      const inventory = await balance('INVENTORY');
      const items = sale.items.map((i: { id: string }) => ({
        saleItemId: i.id,
        condition: 'FAULTY',
      }));
      const back = await takeBack(items);
      expect(await unit(1)).toMatchObject({
        status: 'DAMAGED',
        branchId: ids.a,
      });
      expect([await level(ids.phone), await level(ids.charger)]).toEqual(stock);
      expect(await balance('INVENTORY')).toBe(inventory);
      // Fine after all.
      const fixed = await put(`sale-returns/${back.id}`, {
        items: [{ saleItemId: items[0].saleItemId }, items[1]],
      });
      expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
      expect((await unit(1)).status).toBe('IN_STOCK');
      await undoReturn(back.id);
      expect((await unit(1)).status).toBe('SOLD');
      await undo(sale);
      expect(await books()).toEqual(before);
    });

    it('belong to the newest sale of a unit', async () => {
      const first = await sell([phone(1)]);
      const back = await takeBack([{ saleItemId: first.items[0].id }]);
      const second = await sell([phone(1)], {
        customerId: ids.limited,
        payments: [{ paymentMethodId: ids.cashA, amount: '1500' }],
      });
      expect((await del(`sale-returns/${back.id}`)).status).toBe(409);
      const backAgain = await takeBack([{ saleItemId: second.items[0].id }]);
      // In stock again, but sold again since.
      expect((await del(`sale-returns/${back.id}`)).status).toBe(409);
      const other = await sell([phone(2)]);
      expect(
        (
          await post('sale-returns', {
            items: [
              { saleItemId: other.items[0].id },
              { saleItemId: second.items[0].id },
            ],
          })
        ).status,
      ).toBeGreaterThanOrEqual(400);
      await undo(other);
      await undoReturn(backAgain.id);
      await undo(second);
      await undoReturn(back.id);
      await undo(first);
    });

    it('happen once when two people take the same unit', async () => {
      const sale = await sell([phone(1)]);
      const results = await Promise.all(
        [1, 2].map(() =>
          post('sale-returns', { items: [{ saleItemId: sale.items[0].id }] }),
        ),
      );
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        201, 409,
      ]);
      await undoReturn(data(results.find((r) => r.status === 201)!).id);
      await undo(sale);
    });

    it('check permissions and branches', async () => {
      const sale = await sell([phone(1)]);
      const items = [{ saleItemId: sale.items[0].id }];
      expect(
        (await post('sale-returns', { items }, ids.b, 'clerk')).status,
      ).toBe(400);
      const back = await takeBack(items);
      expect((await get(`sale-returns/${back.id}`, {}, 'clerk')).status).toBe(
        404,
      );
      await buy([chargers(1, '50')], {}, ids.b);
      const own = await sell(
        [{ variantId: ids.charger, unitPrice: '100' }],
        {},
        ids.b,
      );
      const refunding = await post(
        'sale-returns',
        {
          items: [{ saleItemId: own.items[0].id }],
          refund: { paymentMethodId: ids.cashA, amount: '1' },
        },
        ids.b,
        'clerk',
      );
      expect(refunding.status).toBe(403);
      await undoReturn(back.id);
      await undo(sale);
    });
  });

  describe('warranty', () => {
    it('checks a serial and takes one claim per sale', async () => {
      const check = async (n: number) =>
        data(await get('warranty-claims/check', { serial: S(n) }));
      expect((await check(1)).problem).toContain('in stock');
      const claim = () =>
        post('warranty-claims', { serial: S(1), reason: 'Dead screen' });
      expect((await claim()).status).toBe(409);

      const sale = await sell([phone(1)]);
      expect(await check(1)).toMatchObject({
        sale: { number: sale.number },
        isWithinWarranty: true,
        problem: null,
      });
      const made = await claim();
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      expect(data(made)).toMatchObject({
        status: 'PENDING',
        isWithinWarranty: true,
      });
      expect((await claim()).status).toBe(409);
      const decided = await patch(`warranty-claims/${data(made).id}/status`, {
        status: 'APPROVED',
        adminNote: 'Send to service centre',
      });
      expect(data(decided).status).toBe('APPROVED');

      const back = await takeBack([{ saleItemId: sale.items[0].id }]);
      expect((await check(1)).problem).toContain('returned');
      const resold = await sell([phone(1)], {
        date: new Date().toISOString().slice(0, 10),
      });
      // A new customer, a new claim; out of warranty is allowed.
      await prisma.saleItem.update({
        where: { id: resold.items[0].id },
        data: { warrantyUntil: new Date('2020-01-01') },
      });
      expect(await check(1)).toMatchObject({
        isWithinWarranty: false,
        problem: null,
      });
      expect(data(await claim()).isWithinWarranty).toBe(false);
      const listed = data(await get('warranty-claims', { search: S(1) }));
      expect(listed.items).toHaveLength(2);
      expect(
        (await get('warranty-claims/check', { serial: 'NOPE-123' })).status,
      ).toBe(404);
      expect((await get('warranty-claims', {}, 'clerk')).status).toBe(403);
      await undo(resold);
      await undoReturn(back.id);
      await undo(sale);
    });

    it('keeps policies and requests with files', async () => {
      const policy = await created('warranty-policies', {
        title: `${tag} Official`,
        duration: '1 Year',
      });
      expect(
        (
          await post('warranty-policies', {
            title: `${tag} Official`,
            duration: 'x',
          })
        ).status,
      ).toBe(409);
      expect(
        data(await patch(`warranty-policies/${policy.id}`, { isActive: false }))
          .isActive,
      ).toBe(false);
      expect((await del(`warranty-policies/${policy.id}`)).status).toBe(204);

      const made = await created('warranty-requests', {
        name: `${tag} Karim`,
        phone: '01712345678',
        productName: 'Phone',
        message: 'It does not charge',
      });
      expect(made.number).toMatch(/^WR-\d{6}$/);
      expect(made).toMatchObject({
        phone: '+8801712345678',
        status: 'PENDING',
      });
      const withFile = await http()
        .post(`/api/warranty-requests/${made.id}/attachments`)
        .set(as('admin'))
        .attach('file', PDF, 'slip.pdf');
      expect(withFile.status, JSON.stringify(withFile.body)).toBe(201);
      const [file] = data(withFile).attachments;
      expect(file.fileName).toBe('slip.pdf');
      const without = await del(
        `warranty-requests/${made.id}/attachments/${file.id}`,
      );
      expect(data(without).attachments).toEqual([]);
      const solved = await patch(`warranty-requests/${made.id}`, {
        status: 'RESOLVED',
        adminNote: 'Cable replaced',
      });
      expect(data(solved)).toMatchObject({
        status: 'RESOLVED',
        adminNote: 'Cable replaced',
      });
      expect(
        data(await get('warranty-requests', { search: tag })).items,
      ).toHaveLength(1);
      expect((await del(`warranty-requests/${made.id}`)).status).toBe(204);
    });
  });

  it('reviews product verifications', async () => {
    const area = await prisma.area.findFirstOrThrow();
    const { productId } = await prisma.productVariant.findUniqueOrThrow({
      where: { id: ids.phone },
    });
    const made = await created('product-verifications', {
      name: `${tag} Rahim`,
      phone: '01712345678',
      productId,
      barcode: '8901234567890',
      shopName: 'Corner shop',
      address: 'House 5',
      areaId: area.id,
    });
    expect(made).toMatchObject({
      districtId: area.districtId,
      product: { id: productId },
      status: 'PENDING',
    });
    expect(made.fullAddress).toContain(area.name);
    expect(
      (await patch(`product-verifications/${made.id}`, { areaId: -1 })).status,
    ).toBe(400);
    const named = await patch(`product-verifications/${made.id}`, {
      shopName: 'Other shop',
    });
    expect(data(named)).toMatchObject({
      shopName: 'Other shop',
      areaId: area.id,
    });
    const invoice = await http()
      .put(`/api/product-verifications/${made.id}/invoice`)
      .set(as('admin'))
      .attach('file', PDF, 'invoice.pdf');
    expect(data(invoice).invoice.fileName).toBe('invoice.pdf');
    const decided = await patch(`product-verifications/${made.id}/status`, {
      status: 'REJECTED',
    });
    expect(data(decided).status).toBe('REJECTED');
    expect((await get('product-verifications', {}, 'clerk')).status).toBe(403);
    expect((await del(`product-verifications/${made.id}`)).status).toBe(204);
  });

  it('leaves stock and books in step', async () => {
    const res = await post('stock/verify');
    expect(data(res)).toMatchObject({ ok: true, levels: [], serials: [] });
    const value = (await level(ids.phone)).value;
    expect(
      new Decimal(value).plus((await level(ids.charger)).value).toFixed(2),
    ).toBe(await balance('INVENTORY'));
  });
});
