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
const PASSWORD = 'Clerk@123456';
const PEOPLE = {
  // Undoes mistakes, but does not approve what others ask.
  clerk: [
    'payments:read',
    'payments:receive',
    'payments:send',
    'payments:void',
  ],
  // Takes money, but does not undo.
  cashier: ['payments:read', 'payments:receive'],
  approver: ['payments:read', 'payments:approve_corrections'],
  outsider: [
    'payments:read',
    'payments:receive',
    'payments:approve_corrections',
  ],
} as const;
type Who = keyof typeof PEOPLE | 'admin';

describe('Payment corrections (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const TAG = tag.toUpperCase();
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<
    | 'a'
    | 'b'
    | 'cash'
    | 'bank'
    | 'closed'
    | 'elsewhere'
    | 'supplier'
    | 'customer'
    | 'charger'
    | 'phone'
    | 'rent',
    string
  > &
    Record<keyof typeof PEOPLE, string>;
  let keys = 0;

  /** A date that many days ago, in the business time zone. */
  const day = (ago: number) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(
      new Date(Date.now() - ago * 86_400_000),
    );
  const today = day(0);
  /** The day that gets locked. */
  const lockedDay = day(3);

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const as = (who: Who, branchId?: string) => ({
    Authorization: `Bearer ${tokens[who]}`,
    ...(branchId && { 'X-Branch-Id': branchId }),
  });
  const post = (path: string, body: object = {}, who: Who = 'admin') =>
    http()
      .post(`/api/${path}`)
      .set(as(who, who === 'outsider' ? ids.b : ids.a))
      .set('Idempotency-Key', `${tag}-${++keys}`)
      .send(body);
  const get = (path: string, query: object = {}, who: Who = 'admin') =>
    http()
      .get(`/api/${path}`)
      .query(query)
      .set(as(who, who === 'outsider' ? ids.b : ids.a));
  const ok = async (call: request.Test, status = 200) => {
    const res = await call;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return data(res);
  };
  const refuse = async (call: request.Test, status: number, says?: string) => {
    const res = await call;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    if (says) expect(JSON.stringify(res.body.message)).toContain(says);
  };
  const login = async (email: string, password: string) =>
    (await ok(http().post('/api/auth/login').send({ email, password })))
      .accessToken as string;
  const create = (path: string, body: object) => ok(post(path, body), 201);
  const correct = (id: string, body: object, who: Who = 'admin') =>
    post(`payments/${id}/correct`, body, who);

  const pay = (amount: string, method = ids.cash) => ({
    paymentMethodId: method,
    amount,
  });
  const chargers = (quantity: number, unitPrice: string) => ({
    variantId: ids.charger,
    quantity,
    unitPrice,
  });
  const sell = (more: object = {}) =>
    create('sales', {
      customerId: ids.customer,
      items: [chargers(1, '1000')],
      ...more,
    });
  const buy = (more: object = {}) =>
    create('purchases', {
      supplierId: ids.supplier,
      items: [chargers(10, '50')],
      ...more,
    });
  /** What is in a method, from the journal: [cash, bank]. */
  const held = async (date?: string) =>
    Promise.all(
      [ids.cash, ids.bank].map(async (paymentMethodId) => {
        const { _sum } = await prisma.journalLine.aggregate({
          where: {
            branchId: ids.a,
            account: { paymentMethod: { id: paymentMethodId } },
            ...(date && { entry: { date: new Date(date) } }),
          },
          _sum: { debit: true, credit: true },
        });
        return Number(_sum.debit ?? 0) - Number(_sum.credit ?? 0);
      }),
    );
  /** How much cash and bank changed while something ran. */
  const moved = async (work: () => Promise<unknown>, date?: string) => {
    const before = await held(date);
    await work();
    const after = await held(date);
    return after.map((v, i) => v - before[i]);
  };
  const inbox = (userId: string, type: string) =>
    prisma.notification.findMany({ where: { userId, type } });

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
    const method = async (
      name: string,
      type: PaymentMethodType,
      branchId = ids.a,
      isActive = true,
    ) =>
      (
        await prisma.paymentMethod.create({
          data: {
            name: `${tag} ${name}`,
            type,
            isActive,
            branches: { create: [{ branchId }] },
          },
        })
      ).id;
    ids.cash = await method('Cash', 'CASH');
    ids.bank = await method('Bank', 'BANK');
    ids.closed = await method('Closed', 'BANK', ids.a, false);
    ids.elsewhere = await method('Elsewhere', 'BANK', ids.b);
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
    ids.customer = await contact('customer', false);

    const password = await hash(PASSWORD);
    for (const who of Object.keys(PEOPLE) as (keyof typeof PEOPLE)[]) {
      const permissions = await prisma.permission.findMany({
        where: { name: { in: [...PEOPLE[who]] } },
      });
      expect(permissions).toHaveLength(PEOPLE[who].length);
      ids[who] = (
        await prisma.user.create({
          data: {
            email: `${tag}-${who}@example.com`,
            password,
            name: `${tag} ${who}`,
            branches: {
              create: [{ branchId: who === 'outsider' ? ids.b : ids.a }],
            },
            role: {
              create: {
                name: `${tag} ${who}`,
                permissions: {
                  create: permissions.map((p) => ({ permissionId: p.id })),
                },
              },
            },
          },
        })
      ).id;
      tokens[who] = await login(`${tag}-${who}@example.com`, PASSWORD);
    }
    tokens.admin = await login(ADMIN.email, ADMIN.password);

    const category = await create('categories', { name: `${tag} Goods` });
    ids.charger = (
      await create('products', {
        name: `${tag} Charger`,
        categoryId: category.id,
        tracking: 'NONE',
        variants: [
          { sku: `${TAG}-C`, attributeValueIds: [], maxRetailPrice: '1500' },
        ],
      })
    ).variants[0].id;
    ids.phone = (
      await create('products', {
        name: `${tag} Phone`,
        categoryId: category.id,
        tracking: 'SERIAL',
        variants: [
          { sku: `${TAG}-P`, attributeValueIds: [], maxRetailPrice: '1500' },
        ],
      })
    ).variants[0].id;
    ids.rent = (await create('expense-categories', { name: `${tag} Rent` })).id;
    await buy({ date: day(5), items: [chargers(200, '50')] });
  });

  afterAll(async () => {
    if (prisma) {
      const branchId = { in: [ids.a, ids.b] };
      const named = { startsWith: tag };
      await prisma.notification.deleteMany({
        where: { title: { contains: tag } },
      });
      await prisma.paymentCorrection.deleteMany({ where: { branchId } });
      await prisma.dayClosing.deleteMany({ where: { branchId } });
      await prisma.moneyEntry.deleteMany({ where: { branchId } });
      await prisma.purchaseReturn.deleteMany({ where: { branchId } });
      await prisma.purchase.deleteMany({ where: { branchId } });
      await prisma.saleReturn.deleteMany({ where: { branchId } });
      await prisma.sale.deleteMany({ where: { branchId } });
      await prisma.payment.deleteMany({ where: { branchId } });
      await prisma.journalEntry.deleteMany({
        where: { branchId, reversalOfId: { not: null } },
      });
      await prisma.journalEntry.deleteMany({ where: { branchId } });
      await prisma.stockMovement.deleteMany({
        where: { variantId: { in: [ids.charger, ids.phone] } },
      });
      await prisma.stockLevel.deleteMany({
        where: { variantId: { in: [ids.charger, ids.phone] } },
      });
      await prisma.serialUnit.deleteMany({ where: { variantId: ids.phone } });
      await prisma.product.deleteMany({ where: { name: named } });
      await prisma.category.deleteMany({ where: { name: named } });
      await prisma.contact.deleteMany({ where: { name: named } });
      await prisma.paymentMethod.deleteMany({ where: { name: named } });
      await prisma.account.deleteMany({ where: { name: named } });
      await prisma.user.deleteMany({ where: { email: named } });
      await prisma.role.deleteMany({ where: { name: named } });
      await prisma.branch.deleteMany({ where: { id: branchId } });
    }
    await app?.close();
  });

  describe('on an open day', () => {
    it('changes a sale at once: method, amount, due and status', async () => {
      const sale = await sell({ date: day(1), payments: [pay('1000')] });
      expect(
        await moved(async () => {
          const done = await ok(
            correct(sale.id, { paymentMethodId: ids.bank, paidAmount: '600' }),
          );
          expect(done).toMatchObject({
            status: 'APPROVED',
            needsApproval: false,
            document: { type: 'SALE', id: sale.id, number: sale.number },
            date: day(1),
            bookedOn: day(1),
            old: { paymentMethod: { id: ids.cash }, paidAmount: '1000.00' },
            new: { paymentMethod: { id: ids.bank }, paidAmount: '600.00' },
            reason: null,
            reviewedBy: null,
          });
        }, day(1)),
      ).toEqual([-1000, 600]);
      const after = await ok(get(`sales/${sale.id}`));
      expect(after).toMatchObject({
        paidAmount: '600.00',
        dueAmount: '400.00',
        paymentStatus: 'PARTIALLY_PAID',
      });
      const posted = after.payments.filter(
        (p: { status: string }) => p.status === 'POSTED',
      );
      expect(posted).toHaveLength(1);

      // By the payment's own id too, and only its amount.
      await ok(correct(posted[0].id, { paidAmount: '1000' }));
      expect(await ok(get(`sales/${sale.id}`))).toMatchObject({
        paidAmount: '1000.00',
        paymentStatus: 'PAID',
      });
      await refuse(correct(posted[0].id, { paidAmount: '5' }), 409, 'voided');
      // 0: it was not paid at all.
      expect(await ok(correct(sale.id, { paidAmount: '0' }))).toMatchObject({
        new: { paymentMethod: null, paidAmount: '0.00' },
      });
      expect(await ok(get(`sales/${sale.id}`))).toMatchObject({
        paidAmount: '0.00',
        paymentStatus: 'DUE',
      });
      // And paid after all.
      await refuse(correct(sale.id, { paidAmount: '700' }), 400, 'how was');
      expect(
        await moved(
          () =>
            ok(
              correct(sale.id, {
                paymentMethodId: ids.cash,
                paidAmount: '700',
              }),
            ),
          day(1),
        ),
      ).toEqual([700, 0]);
      expect(await ok(get(`sales/${sale.id}`))).toMatchObject({
        paidAmount: '700.00',
        dueAmount: '300.00',
      });
    });

    it('refuses what cannot be', async () => {
      const sale = await sell({ payments: [pay('1000')] });
      const change = (body: object) => correct(sale.id, body);
      const bank = ids.bank;
      await refuse(change({ paidAmount: '1000' }), 400, 'already has');
      await refuse(change({ paymentMethodId: bank }), 400);
      await refuse(change({ paidAmount: '-1' }), 400);
      for (const paymentMethodId of [ids.closed, ids.elsewhere, ids.a]) {
        await refuse(
          change({ paymentMethodId, paidAmount: '1000' }),
          400,
          'not active or not used',
        );
      }
      const over = await change({ paidAmount: '1001' });
      expect([400, 409]).toContain(over.status);
      await refuse(correct(ids.customer, { paidAmount: '1' }), 404);
      // Nothing of that stayed.
      expect(await ok(get(`sales/${sale.id}`))).toMatchObject({
        paidAmount: '1000.00',
        paymentStatus: 'PAID',
      });

      const split = await sell({
        payments: [pay('600'), pay('400', ids.bank)],
      });
      await refuse(correct(split.id, { paidAmount: '900' }), 409, '2 payments');
      const inBank = split.payments.find(
        (p: { amount: string }) => p.amount === '400.00',
      );
      await ok(correct(inBank.id, { paidAmount: '300' }));
      expect(await ok(get(`sales/${split.id}`))).toMatchObject({
        paidAmount: '900.00',
      });
    });

    it('corrects what was paid out for a trade-in, by its sale', async () => {
      const sale = await sell({
        items: [
          chargers(1, '1000'),
          {
            kind: 'TRADE_IN',
            variantId: ids.phone,
            serial: `${TAG}-T1`,
            unitPrice: '1500',
          },
        ],
        payments: [pay('500')],
      });
      expect(sale.grandTotal).toBe('-500.00');
      expect(
        await moved(() =>
          ok(
            correct(sale.id, { paymentMethodId: ids.bank, paidAmount: '300' }),
          ),
        ),
      ).toEqual([500, -300]);
      expect(await ok(get(`sales/${sale.id}`))).toMatchObject({
        paidAmount: '300.00',
        paymentStatus: 'PARTIALLY_PAID',
      });
      await refuse(
        correct(sale.tradeInPurchase.id, { paidAmount: '1' }),
        409,
        'trade-in',
      );
    });

    it('takes a payment of several documents by its own id', async () => {
      const [one, two] = [await sell(), await sell()];
      const allocations = [one, two].map((sale) => ({
        documentType: 'SALE',
        documentId: sale.id,
        amount: '1000',
      }));
      const payment = await create('payments', {
        contactId: ids.customer,
        direction: 'IN',
        ...pay('2000'),
        allocations,
      });
      await refuse(
        correct(one.id, { paidAmount: '900' }),
        409,
        `correct that payment itself (${payment.id})`,
      );
      expect(
        await ok(correct(payment.id, { paidAmount: '1500' })),
      ).toMatchObject({
        document: { type: 'PAYMENT', number: payment.number },
      });
      const paid = await Promise.all(
        [one, two].map(async ({ id }) =>
          Number((await ok(get(`sales/${id}`))).paidAmount),
        ),
      );
      expect(paid[0] + paid[1]).toBe(1500);
    });

    it('needs the right to take, give and undo money', async () => {
      const sale = await sell({ payments: [pay('1000')] });
      const purchase = await buy({ payments: [pay('100')] });
      const body = { paidAmount: '90' };
      await refuse(correct(sale.id, body, 'approver'), 403);
      await refuse(correct(sale.id, body, 'cashier'), 403, 'payments:void');
      await refuse(correct(purchase.id, body, 'cashier'), 403, 'payments:send');
      await refuse(correct(sale.id, body, 'outsider'), 404);
      await refuse(
        get(`payment-corrections`, { branchId: ids.a }, 'outsider'),
        403,
      );
      await ok(correct(sale.id, body, 'clerk'));
      await ok(correct(purchase.id, body, 'clerk'));
      expect(await ok(get(`purchases/${purchase.id}`))).toMatchObject({
        paidAmount: '90.00',
        dueAmount: '410.00',
      });
    });
  });

  describe('on a locked day', () => {
    let sale: { id: string; number: string };
    /** Everything the closing shows of the locked day. */
    const closing = async () => {
      const rows = (report: string) =>
        ok(get(`day-closings/${lockedDay}/rows/${report}`, { limit: 100 }));
      const [shown, ...reports] = await Promise.all([
        ok(get(`day-closings/${lockedDay}`)),
        rows('closing-balance'),
        rows('profit-loss'),
        rows('balance-sheet'),
      ]);
      const { methods, documents, status } = shown;
      // A document's row shows how it is paid now; what it adds up to stays.
      const figures = reports.map(({ items, totals }) => ({
        totals,
        items: items.map((row: object) => ({
          ...row,
          paymentMethod: undefined,
          status: undefined,
        })),
      }));
      return { methods, documents, status, figures };
    };
    let before: Awaited<ReturnType<typeof closing>>;
    const other = {} as Record<
      | 'purchase'
      | 'unrecorded'
      | 'saleReturn'
      | 'purchaseReturn'
      | 'expense'
      | 'contactExpense'
      | 'unpaid',
      { id: string; number: string }
    >;

    beforeAll(async () => {
      const date = lockedDay;
      sale = await sell({ date, payments: [pay('1000')] });
      other.unpaid = await sell({ date });
      other.purchase = await buy({ date, payments: [pay('200')] });
      other.unrecorded = await create('unrecorded-purchases', {
        date,
        paymentMethodId: ids.cash,
        note: 'A part',
        items: [chargers(1, '30')],
      });
      const bought = await buy({ date });
      other.purchaseReturn = await create('purchase-returns', {
        date,
        items: [{ purchaseItemId: bought.items[0].id, quantity: 4 }],
      });
      await create(`purchase-returns/${other.purchaseReturn.id}/payments`, {
        date,
        ...pay('150'),
      });
      const sold = await sell({ date, payments: [pay('1000')] });
      other.saleReturn = await create('sale-returns', {
        date,
        items: [{ saleItemId: sold.items[0].id }],
        refund: pay('800'),
      });
      const expense = { title: `${tag} Rent`, categoryId: ids.rent, date };
      other.expense = await create('expenses', { ...expense, ...pay('100') });
      other.contactExpense = await create('expenses', {
        ...expense,
        amount: '100',
        contactId: ids.supplier,
      });

      const { methods } = await ok(get(`day-closings/${lockedDay}`));
      await ok(
        http()
          .put(`/api/day-closings/${lockedDay}`)
          .set(as('admin', ids.a))
          .send({
            counts: methods.map(
              (m: { paymentMethod: { id: string }; expected: string }) => ({
                paymentMethodId: m.paymentMethod.id,
                counted: m.expected,
              }),
            ),
          }),
      );
      await ok(post(`day-closings/${lockedDay}/lock`));
      before = await closing();
    });

    it('waits for someone else, who books it today', async () => {
      const body = { paymentMethodId: ids.bank, paidAmount: '600' };
      await refuse(correct(sale.id, body, 'clerk'), 400, 'reason');
      const reason = 'Paid by card, 400 is still due';
      const over = await correct(sale.id, { paidAmount: '5000', reason });
      expect([400, 409]).toContain(over.status);

      let asked = { id: '' };
      expect(
        await moved(async () => {
          asked = await ok(correct(sale.id, { ...body, reason }, 'clerk'));
        }),
      ).toEqual([0, 0]);
      expect(asked).toMatchObject({
        status: 'PENDING',
        needsApproval: true,
        document: { type: 'SALE', id: sale.id, number: sale.number },
        date: lockedDay,
        old: { paymentMethod: { id: ids.cash }, paidAmount: '1000.00' },
        new: { paymentMethod: { id: ids.bank }, paidAmount: '600.00' },
        reason,
        requestedBy: { id: ids.clerk },
        bookedOn: null,
      });
      await refuse(
        correct(sale.id, { ...body, reason }, 'clerk'),
        409,
        'already waiting',
      );
      expect(await ok(get(`sales/${sale.id}`))).toMatchObject({
        paidAmount: '1000.00',
      });

      const list = await ok(
        get('payment-corrections', { status: 'PENDING' }, 'approver'),
      );
      expect(list.items.map((c: { id: string }) => c.id)).toEqual([asked.id]);
      const found = await ok(
        get('payment-corrections', { search: sale.number }),
      );
      expect(found.meta.total).toBe(1);

      const path = `payment-corrections/${asked.id}`;
      await refuse(get(path, {}, 'outsider'), 404);
      await refuse(post(`${path}/approve`, {}, 'outsider'), 404);
      await refuse(post(`${path}/approve`, {}, 'clerk'), 403);
      await vi.waitFor(async () => {
        expect(
          await inbox(ids.approver, 'payments.correction_requested'),
        ).toMatchObject([
          {
            body: reason,
            link: `/admin/accounting/daily-closing/payment-corrections?correction=${asked.id}`,
          },
        ]);
      });
      expect(
        await inbox(ids.outsider, 'payments.correction_requested'),
      ).toHaveLength(0);

      expect(
        await moved(async () => {
          expect(
            await ok(post(`${path}/approve`, { comment: 'Seen' }, 'approver')),
          ).toMatchObject({
            status: 'APPROVED',
            reviewedBy: { id: ids.approver },
            comment: 'Seen',
            bookedOn: today,
          });
        }, today),
      ).toEqual([-1000, 600]);
      expect(await ok(get(`sales/${sale.id}`))).toMatchObject({
        paidAmount: '600.00',
        dueAmount: '400.00',
        paymentStatus: 'PARTIALLY_PAID',
      });
      const after = await closing();
      expect(after).toEqual(before);
      await refuse(post(`${path}/approve`, {}, 'approver'), 409, 'decided');
      await refuse(post(`${path}/reject`, {}, 'approver'), 409, 'decided');
      await vi.waitFor(async () => {
        for (const id of [ids.clerk, ids.approver]) {
          expect(await inbox(id, 'payments.correction_reviewed')).toMatchObject(
            [{ link: expect.stringContaining(`?correction=${asked.id}`) }],
          );
        }
      });
    });

    it('is never decided by who asked, not even the super admin', async () => {
      const { id } = await ok(
        correct(other.expense.id, { paidAmount: '80', reason: 'Typo' }),
      );
      const path = `payment-corrections/${id}`;
      await refuse(post(`${path}/approve`), 403, 'someone else');
      await refuse(post(`${path}/reject`), 403, 'someone else');
      expect(
        await moved(() =>
          ok(post(`${path}/reject`, { comment: 'No' }, 'approver')),
        ),
      ).toEqual([0, 0]);
      expect(await ok(get(path))).toMatchObject({
        status: 'REJECTED',
        comment: 'No',
        bookedOn: null,
      });
    });

    it('covers every kind of document, on the day of approval', async () => {
      const cases: [
        keyof typeof other,
        string,
        string,
        string,
        [number, number],
      ][] = [
        ['purchase', 'PURCHASE', 'purchases', '250', [200, -250]],
        ['unrecorded', 'PURCHASE', 'unrecorded-purchases', '30', [30, -30]],
        ['saleReturn', 'SALE_RETURN', 'sale-returns', '1000', [800, -1000]],
        [
          'purchaseReturn',
          'PURCHASE_RETURN',
          'purchase-returns',
          '120',
          [-150, 120],
        ],
        ['expense', 'EXPENSE', 'expenses', '70', [100, -70]],
        ['contactExpense', 'EXPENSE', 'expenses', '40', [0, -40]],
        ['unpaid', 'SALE', 'sales', '500', [0, 500]],
      ];
      for (const [key, type, path, paidAmount, expected] of cases) {
        const { id } = other[key];
        const asked = await ok(
          correct(
            id,
            { paymentMethodId: ids.bank, paidAmount, reason: 'By bank' },
            'clerk',
          ),
        );
        expect(asked, key).toMatchObject({
          status: 'PENDING',
          document: { type, id },
          date: lockedDay,
        });
        expect(
          await moved(
            () =>
              ok(
                post(`payment-corrections/${asked.id}/approve`, {}, 'approver'),
              ),
            today,
          ),
          key,
        ).toEqual(expected);
        expect(await ok(get(`${path}/${id}`)), key).toMatchObject({
          paidAmount: `${paidAmount}.00`,
        });
      }
      await refuse(
        correct(other.unrecorded.id, { paidAmount: '20', reason: 'Less' }),
        400,
      );
      const after = await closing();
      expect(after).toEqual(before);
      expect(await held(lockedDay)).toEqual(
        [ids.cash, ids.bank].map((id) => {
          const m = before.methods.find(
            (x: { paymentMethod: { id: string } }) => x.paymentMethod.id === id,
          );
          return Number(m?.expected ?? 0) - Number(m?.opening ?? 0);
        }),
      );
    });

    it('is refused once the payment has changed meanwhile', async () => {
      // Now paid today, so it can be voided while the request waits.
      const { payments } = await ok(get(`sales/${other.unpaid.id}`));
      const posted = payments.find(
        (p: { status: string }) => p.status === 'POSTED',
      );
      await ok(post(`payments/${posted.id}/void`, { reason: 'Undo' }));
      const asked = await ok(
        correct(
          other.unpaid.id,
          { paymentMethodId: ids.cash, paidAmount: '300', reason: 'Cash' },
          'clerk',
        ),
      );
      await create('payments', {
        contactId: ids.customer,
        direction: 'IN',
        ...pay('200'),
        allocations: [
          {
            documentType: 'SALE',
            documentId: other.unpaid.id,
            amount: '200',
          },
        ],
      });
      const path = `payment-corrections/${asked.id}`;
      await refuse(post(`${path}/approve`, {}, 'approver'), 409, 'has changed');
      await ok(post(`${path}/reject`, {}, 'approver'));
    });

    it('is asked and approved once, also at the same time', async () => {
      const again = await sell({ date: today, payments: [pay('1000')] });
      await sell({
        date: today,
        items: [chargers(10, '1000')],
        payments: [pay('5000'), pay('5000', ids.bank)],
      });
      const count = await ok(get(`day-closings/${today}`));
      await ok(
        http()
          .put(`/api/day-closings/${today}`)
          .set(as('admin', ids.a))
          .send({
            counts: count.methods.map(
              (m: { paymentMethod: { id: string }; expected: string }) => ({
                paymentMethodId: m.paymentMethod.id,
                counted: m.expected,
              }),
            ),
          }),
      );
      await ok(post(`day-closings/${today}/lock`));
      const body = { paidAmount: '900', reason: 'Less' };
      const asked = await Promise.all(
        [1, 2, 3].map(() => correct(again.id, body, 'clerk')),
      );
      expect(asked.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        200, 409, 409,
      ]);
      const { id } = data(asked.find((r) => r.status === 200)!);
      const approve = () =>
        post(`payment-corrections/${id}/approve`, {}, 'approver');
      // Today is closed as well, so there is no day to book it on yet.
      await refuse(approve(), 409, 'closed up to');
      await ok(post(`day-closings/${today}/reopen`));
      expect(
        await moved(async () => {
          const done = await Promise.all([approve(), approve()]);
          expect(done.map((r) => r.status).sort((x, y) => x - y)).toEqual([
            200, 409,
          ]);
        }),
      ).toEqual([-100, 0]);
    });

    it('lists what was booked at once only when asked to', async () => {
      const documentId = other.saleReturn.id;
      // Its refund is from the day of approval by now, and that is open.
      const direct = await ok(
        correct(documentId, { paidAmount: '900' }, 'clerk'),
      );
      expect(direct).toMatchObject({ needsApproval: false, bookedOn: today });
      const count = async (more: object = {}) =>
        (await ok(get('payment-corrections', { documentId, ...more }))).meta
          .total;
      expect(await count()).toBe(1);
      expect(await count({ includeDirect: true })).toBe(2);
    });
  });
});
