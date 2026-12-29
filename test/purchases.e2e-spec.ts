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
import { FilesService } from '../src/modules/files/files.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Works in two branches of its own.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const CLERK_PASSWORD = 'Clerk@123456';

describe('Purchases and purchase returns (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const TAG = tag.toUpperCase();
  const tokens = { admin: '', clerk: '' };
  const ids = {
    a: '',
    b: '',
    cashA: '',
    supplier: '',
    other: '',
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
  const day = (ago: number) =>
    new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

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
    ids.other = await contact('other supplier', true);
    ids.customer = await contact('customer', false);

    const permissions = await prisma.permission.findMany({
      where: {
        name: {
          in: ['purchases:read', 'purchases:write', 'purchase_returns:read'],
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
  });

  afterAll(async () => {
    if (prisma) {
      const inBranches = { in: [ids.a, ids.b].filter(Boolean) };
      const inVariants = {
        in: [ids.phone, ids.tablet, ids.charger].filter(Boolean),
      };
      const bills = await prisma.purchase.findMany({
        where: { branchId: inBranches, billFileId: { not: null } },
      });
      await prisma.purchaseReturn.deleteMany({
        where: { branchId: inBranches },
      });
      await prisma.purchase.deleteMany({ where: { branchId: inBranches } });
      await app.get(FilesService).remove(bills.map((b) => b.billFileId!));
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

  describe('purchases', () => {
    it('put goods in stock at landed cost and owe the supplier', async () => {
      const purchase = await buy([phones('1000', 1, 2), chargers(10, '50')], {
        supplierRef: 'INV-77',
        discountType: 'PERCENT',
        discountValue: '10',
        shippingCost: '250',
      });
      expect(purchase.number).toMatch(/^PP-\d{6}$/);
      // 2500 - 250 + 250.
      expect(purchase).toMatchObject({
        subTotal: '2500.00',
        discountAmount: '250.00',
        grandTotal: '2500.00',
        dueAmount: '2500.00',
        paymentStatus: 'DUE',
        totalQuantity: 12,
      });
      expect(purchase.items).toHaveLength(3);
      expect(await level(ids.phone)).toEqual({ quantity: 2, value: '2000.00' });
      expect(await level(ids.charger)).toEqual({
        quantity: 10,
        value: '500.00',
      });
      expect(await unit(1)).toMatchObject({
        status: 'IN_STOCK',
        branchId: ids.a,
      });
      expect(await balance('PAYABLES')).toBe('2500.00');
      expect(await balance('INVENTORY')).toBe('2500.00');
      expect(
        await prisma.contactBranch.count({
          where: { contactId: ids.supplier, branchId: ids.a },
        }),
      ).toBe(1);
      const found = data(
        await get('purchases', { branchId: ids.a, search: S(2) }),
      );
      expect(found.items).toHaveLength(1);
      expect(found.totals).toMatchObject({
        quantity: 12,
        due: '2500.00',
      });
      const timeline = data(await get(`contacts/${ids.supplier}/timeline`));
      expect(timeline.items).toContainEqual(
        expect.objectContaining({
          type: 'accounts.purchase',
          reference: purchase.number,
          dueChange: '-2500.0000',
          effect: 'billed',
        }),
      );
      expect((await del(`purchases/${purchase.id}`)).status).toBe(204);
      expect(await level(ids.phone)).toEqual({ quantity: 0, value: '0.00' });
      expect((await unit(1)).status).toBe('GENERATED');
      expect(await balance('PAYABLES')).toBe('0.00');
    });

    it('refuse what cannot be bought', async () => {
      await buy([phones('900', 'held')], {}, ids.b);
      const cases: [object, number, RegExp][] = [
        [{ items: [phones('900', 'held')] }, 409, /held|stock/i],
        [{ items: [phones('900', 'x', 'x')] }, 400, /twice/],
        [
          { items: [{ variantId: ids.phone, quantity: 2, unitPrice: '1' }] },
          400,
          /one serial per unit/,
        ],
        [
          {
            items: [{ ...chargers(1, '5'), serials: [S('y')] }],
          },
          400,
          /not tracked/,
        ],
        [
          { supplierId: ids.customer, items: [chargers(1, '5')] },
          400,
          /not a supplier/,
        ],
        [
          {
            items: [chargers(1, '5')],
            payments: [{ paymentMethodId: ids.cashA, amount: '6' }],
          },
          400,
          /more than the total/,
        ],
        [
          {
            items: [chargers(1, '5')],
            discountType: 'FIXED',
            discountValue: '6',
          },
          400,
          /more than the subtotal/,
        ],
      ];
      for (const [body, status, message] of cases) {
        const res = await post('purchases', {
          supplierId: ids.supplier,
          ...body,
        });
        expect(res.status, JSON.stringify(res.body)).toBe(status);
        expect(JSON.stringify(res.body.message)).toMatch(message);
      }
      expect(await level(ids.charger)).toMatchObject({ quantity: 0 });
    });

    it('are paid at once, later, and due again when a payment is voided', async () => {
      const purchase = await buy([chargers(10, '100')], {
        date: day(2),
        payments: [{ paymentMethodId: ids.cashA, amount: '400' }],
      });
      expect(purchase).toMatchObject({
        paidAmount: '400.00',
        paymentStatus: 'PARTIALLY_PAID',
      });
      expect(purchase.payments).toHaveLength(1);
      const path = `purchases/${purchase.id}/payments`;
      const early = await post(path, {
        paymentMethodId: ids.cashA,
        amount: '1',
        date: day(5),
      });
      expect(early.status).toBe(400);

      // Two people pay the rest at once: one goes through.
      const both = await Promise.all(
        [1, 2].map(() =>
          post(path, { paymentMethodId: ids.cashA, amount: '600' }),
        ),
      );
      expect(both.filter((r) => r.status === 201)).toHaveLength(1);
      const paid = data(await get(`purchases/${purchase.id}`));
      expect(paid).toMatchObject({ dueAmount: '0.00', paymentStatus: 'PAID' });
      expect(await balance(ids.cashA)).toBe('-1000.00');
      const log = data(
        await get('purchases/transactions', { branchId: ids.a }),
      );
      expect(log.items).toHaveLength(2);

      expect((await del(`purchases/${purchase.id}`)).status).toBe(409);
      for (const payment of paid.payments) {
        expect(
          (await post(`payments/${payment.id}/void`, { reason: 'test' }))
            .status,
        ).toBeLessThan(300);
      }
      expect((await del(`purchases/${purchase.id}`)).status).toBe(204);
      expect(await balance(ids.cashA)).toBe('0.00');
    });

    it('can be edited where the goods have not moved on', async () => {
      const items = [phones('1000', 10, 11), chargers(5, '20')];
      const purchase = await buy(items);
      await move(10, ids.a, ids.b);

      // The moved unit's line is the same, so the rest can change.
      const edited = await put(`purchases/${purchase.id}`, {
        supplierId: ids.supplier,
        items: [phones('1000', 10, 12), chargers(8, '20')],
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(data(edited)).toMatchObject({
        number: purchase.number,
        grandTotal: '2160.00',
        date: purchase.date,
      });
      expect((await unit(11)).status).toBe('GENERATED');
      expect(await level(ids.charger)).toEqual({
        quantity: 8,
        value: '160.00',
      });
      // Its price can't change any more, nor can it be deleted.
      const moved = await put(`purchases/${purchase.id}`, {
        supplierId: ids.supplier,
        items: [phones('900', 10, 12), chargers(8, '20')],
      });
      expect(moved.status).toBe(409);
      expect((await del(`purchases/${purchase.id}`)).status).toBe(409);
      expect(data(await get(`purchases/${purchase.id}`)).grandTotal).toBe(
        '2160.00',
      );

      await move(10, ids.b, ids.a);
      expect((await del(`purchases/${purchase.id}`)).status).toBe(204);
    });

    it('can correct a serial keyed in on the wrong product', async () => {
      const purchase = await buy([phones('700', 20)]);
      const fixed = await put(`purchases/${purchase.id}`, {
        supplierId: ids.other,
        items: [{ ...phones('700', 20), variantId: ids.tablet }],
      });
      expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
      expect(await unit(20)).toMatchObject({
        variantId: ids.tablet,
        status: 'IN_STOCK',
      });
      expect(await level(ids.phone)).toMatchObject({ quantity: 0 });
      expect(data(fixed).supplier.id).toBe(ids.other);
      expect((await del(`purchases/${purchase.id}`)).status).toBe(204);
    });

    it('take 300 units in one go', async () => {
      const serials = Array.from({ length: 300 }, (_, i) => `bulk${i}`);
      const purchase = await buy([phones('10', ...serials)]);
      expect(purchase.items).toHaveLength(300);
      expect((await del(`purchases/${purchase.id}`)).status).toBe(204);
    });

    it('print an invoice, keep a bill and offer the last price', async () => {
      const purchase = await buy([phones('1234.5', 30), chargers(1, '5')]);
      const invoice = await get(`purchases/${purchase.id}/invoice`);
      expect(invoice.status).toBe(200);
      expect(invoice.headers['content-type']).toContain('application/pdf');
      const bill = await http()
        .put(`/api/purchases/${purchase.id}/bill`)
        .set(as('admin'))
        .attach('file', invoice.body as Buffer, 'bill.pdf');
      expect(bill.status, JSON.stringify(bill.body)).toBe(200);
      expect(data(bill).bill.fileName).toBe('bill.pdf');
      const removed = await del(`purchases/${purchase.id}/bill`);
      expect(data(removed).bill).toBeNull();
      const lookup = await get('lookups/purchase-variants', {
        search: `${TAG}-PHONE`,
      });
      expect(data(lookup).items).toMatchObject([
        {
          id: ids.phone,
          variantId: ids.phone,
          tracking: 'SERIAL',
          lastPrice: '1234.50',
        },
      ]);
      expect((await del(`purchases/${purchase.id}`)).status).toBe(204);
    });

    it('unrecorded ones are paid on the spot', async () => {
      const purchase = await created('unrecorded-purchases', {
        boughtFrom: 'Motalib Plaza',
        paymentMethodId: ids.cashA,
        note: 'Urgent repair part',
        items: [chargers(2, '30')],
      });
      expect(purchase.number).toMatch(/^UP-\d{6}$/);
      expect(purchase).toMatchObject({
        supplier: null,
        paymentStatus: 'PAID',
        grandTotal: '60.00',
      });
      expect(await balance(ids.cashA)).toBe('-60.00');
      const path = `unrecorded-purchases/${purchase.id}`;
      const other = await created('unrecorded-purchases', {
        boughtFrom: 'Motalib Plaza',
        paymentMethodId: ids.cashA,
        note: 'A cable',
        items: [chargers(1, '30')],
      });
      const page = async (n: number) =>
        data(
          await http()
            .get('/api/unrecorded-purchases')
            .query({ branchId: ids.a, limit: 1, page: n })
            .set(as('admin')),
        ).items.map((i: { id: string }) => i.id);
      expect([...(await page(1)), ...(await page(2))].sort()).toEqual(
        [purchase.id, other.id].sort(),
      );
      expect((await del(`unrecorded-purchases/${other.id}`)).status).toBe(204);
      const edited = await http()
        .patch(`/api/${path}`)
        .set(as('admin'))
        .send({ note: 'Part for a repair' });
      expect(data(edited)).toMatchObject({
        note: 'Part for a repair',
        boughtFrom: 'Motalib Plaza',
      });
      expect((await get(`purchases/${purchase.id}`)).status).toBe(404);
      const back = await post('purchase-returns', {
        items: [{ purchaseItemId: purchase.items[0].id }],
      });
      expect(back.status).toBe(400);
      expect((await del(path)).status).toBe(204);
      expect(await balance(ids.cashA)).toBe('0.00');
      expect(await level(ids.charger)).toMatchObject({ quantity: 0 });
    });
  });

  describe('purchase returns', () => {
    it('are refunded or deducted, edited and undone', async () => {
      const purchase = await buy([phones('1000', 40, 41), chargers(10, '50')]);
      const [first, second, loose] = purchase.items;
      const lookup = await get(
        'lookups/purchase-return-items',
        { supplierId: ids.supplier },
        'admin',
        ids.a,
      );
      expect(data(lookup).items).toHaveLength(3);
      expect(
        (data(lookup).items as { variantId: string }[]).find(
          (item) => item.variantId === ids.phone,
        ),
      ).toMatchObject({
        purchaseId: purchase.id,
        tracking: 'SERIAL',
        unitPrice: '1000.00',
        available: 1,
      });

      const returned = await created('purchase-returns', {
        items: [
          { purchaseItemId: first.id, unitPrice: '900' },
          { purchaseItemId: loose.id, quantity: 4 },
        ],
      });
      expect(returned.number).toMatch(/^PR-\d{6}$/);
      expect(returned).toMatchObject({
        supplier: { id: ids.supplier },
        grandTotal: '1100.00',
        dueAmount: '1100.00',
      });
      expect((await unit(40)).status).toBe('RETURNED_TO_SUPPLIER');
      expect(await balance('PAYABLES')).toBe('1400.00');
      expect(await balance('COST_OF_GOODS_SOLD')).toBe('100.00');
      const path = `purchase-returns/${returned.id}`;

      const again = await post('purchase-returns', {
        items: [{ purchaseItemId: first.id }],
      });
      expect(again.status).toBe(409);
      const tooMany = await post('purchase-returns', {
        items: [{ purchaseItemId: loose.id, quantity: 7 }],
      });
      expect(tooMany.status).toBe(409);
      // The purchase keeps its returned lines.
      const change = await put(`purchases/${purchase.id}`, {
        supplierId: ids.supplier,
        items: [phones('1000', 41), chargers(10, '50')],
      });
      expect(change.status).toBe(409);

      const refunded = await created(`${path}/payments`, {
        paymentMethodId: ids.cashA,
        amount: '300',
      });
      expect(refunded).toMatchObject({
        paidAmount: '300.00',
        paymentStatus: 'PARTIALLY_PAID',
      });
      expect(await balance(ids.cashA)).toBe('300.00');
      const deducted = await created(`${path}/deductions`, {});
      expect(deducted).toMatchObject({ paymentStatus: 'PAID' });
      let bought = data(await get(`purchases/${purchase.id}`));
      expect(bought).toMatchObject({ paidAmount: '800.00' });
      expect(bought.payments).toMatchObject([
        { type: 'RETURN_DEDUCTION', number: returned.number },
      ]);
      // What is still due on documents is what the account says is owed.
      expect(await balance('PAYABLES')).toBe('1700.00');
      expect(bought.dueAmount).toBe('1700.00');
      expect(
        data(await get('purchase-returns/transactions', { branchId: ids.a }))
          .items,
      ).toHaveLength(2);

      expect((await del(path)).status).toBe(409);
      for (const payment of deducted.payments) {
        const voided = await post(`${path}/payments/${payment.id}/void`);
        expect(voided.status).toBe(200);
      }
      bought = data(await get(`purchases/${purchase.id}`));
      expect(bought.paidAmount).toBe('0.00');
      expect(await balance(ids.cashA)).toBe('0.00');

      const edited = await put(path, {
        items: [
          { purchaseItemId: second.id },
          { purchaseItemId: loose.id, quantity: 4 },
        ],
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(data(edited).grandTotal).toBe('1200.00');
      expect((await unit(40)).status).toBe('IN_STOCK');
      expect((await unit(41)).status).toBe('RETURNED_TO_SUPPLIER');
      expect(await balance('COST_OF_GOODS_SOLD')).toBe('0.00');
      expect((await get(`${path}/invoice`)).status).toBe(200);

      expect((await del(path)).status).toBe(204);
      expect(await level(ids.phone)).toEqual({ quantity: 2, value: '2000.00' });
      expect(await level(ids.charger)).toEqual({
        quantity: 10,
        value: '500.00',
      });
      expect((await del(`purchases/${purchase.id}`)).status).toBe(204);
      expect(await balance('INVENTORY')).toBe('0.00');
    });

    it('go from the branch that holds the unit, to one supplier', async () => {
      const mine = await buy([phones('500', 50), chargers(1, '5')]);
      const theirs = await buy([phones('500', 51)], { supplierId: ids.other });
      const mixed = await post('purchase-returns', {
        items: [mine, theirs].map((p) => ({ purchaseItemId: p.items[0].id })),
      });
      expect(mixed.status).toBe(400);
      await move(50, ids.a, ids.b);
      const line = { purchaseItemId: mine.items[0].id };
      expect((await post('purchase-returns', { items: [line] })).status).toBe(
        409,
      );
      const loose = await post(
        'purchase-returns',
        { items: [{ purchaseItemId: mine.items[1].id }] },
        ids.b,
      );
      expect(loose.status).toBe(400);
      const returned = await created(
        'purchase-returns',
        { items: [line] },
        ids.b,
      );
      const path = `purchase-returns/${returned.id}`;
      const edited = await put(path, { items: [line], note: 'Broken' });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);

      // Bought again, the old return can't be undone.
      const rebought = await buy([phones('450', 50)]);
      expect((await del(path)).status).toBe(409);
      expect((await del(`purchases/${rebought.id}`)).status).toBe(204);
      expect((await unit(50)).status).toBe('RETURNED_TO_SUPPLIER');
      expect((await del(path)).status).toBe(204);
    });

    it('let only one of two parallel returns take a unit', async () => {
      const purchase = await buy([phones('100', 60)]);
      const items = [{ purchaseItemId: purchase.items[0].id }];
      const results = await Promise.all(
        [1, 2].map(() => post('purchase-returns', { items })),
      );
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
    });
  });

  it('stay inside the branch and the permissions', async () => {
    const inA = await buy([chargers(1, '5')]);
    expect((await get(`purchases/${inA.id}`, {}, 'clerk')).status).toBe(404);
    expect((await get('purchases', { branchId: ids.a }, 'clerk')).status).toBe(
      403,
    );
    const list = data(await get('purchases', {}, 'clerk'));
    expect(
      list.items.every(
        (p: { branch: { id: string } }) => p.branch.id === ids.b,
      ),
    ).toBe(true);
    const body = { supplierId: ids.supplier, items: [chargers(1, '5')] };
    expect((await post('purchases', body, ids.b, 'clerk')).status).toBe(201);
    const paying = {
      ...body,
      payments: [{ paymentMethodId: ids.cashA, amount: '5' }],
    };
    expect((await post('purchases', paying, ids.b, 'clerk')).status).toBe(403);
    expect(
      (await post('purchase-returns', { items: [] }, ids.b, 'clerk')).status,
    ).toBe(403);
  });

  it('leaves stock and books in step', async () => {
    const res = await post('stock/verify');
    expect(res.status).toBe(200);
    expect(data(res)).toMatchObject({ ok: true, levels: [], serials: [] });
    await balance('INVENTORY', ids.a);
    await balance('INVENTORY', ids.b);
  });
});
