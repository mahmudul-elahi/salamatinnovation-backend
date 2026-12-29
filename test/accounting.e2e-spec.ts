import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/bcrypt';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  ContactOrigin,
  ContactType,
  DocPaymentStatus,
  PaymentMethodType,
  SystemAccount,
  UserKind,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { ACTIVE_IDS_CACHE_KEY } from '../src/modules/branches/branches.service.js';
import type { OpenDocument } from '../src/modules/accounting/ledger/allocation.js';
import { PostingService } from '../src/modules/accounting/ledger/posting.service.js';
import { lockContact } from '../src/modules/accounting/services/contact-accounts.js';
import {
  SettlementRegistry,
  type SettlementSide,
  type SettlementSource,
} from '../src/modules/accounting/settlement/settlement.registry.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Works in two branches of its own. Sales and purchases
// come in steps 17-18, so the test registers stand-in documents with the
// settlement registry and posts their entries the way those steps will.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const CASHIER_PASSWORD = 'Cashier@123456';
const SALE = 'E2E_SALE';
const PURCHASE = 'E2E_PURCHASE';

interface FakeDocument {
  type: string;
  id: string;
  number: string;
  contactId: string;
  branchId: string;
  date: Date;
  sequence: number;
  total: Decimal;
  paid: Decimal;
  status: DocPaymentStatus;
}

describe('Accounting: payments, advances, ledgers, journal (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let posting: PostingService;
  let registry: SettlementRegistry;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const TAG = tag.toUpperCase();
  const cashierEmail = `${tag}-cashier@example.com`;
  const directorEmail = `${tag}-director@example.com`;
  const tokens = { admin: '', cashier: '' };
  const ids = {
    a: '',
    b: '',
    cash: '',
    bOnly: '',
    directorMethod: '',
    director: '',
    c1: '',
    c2: '',
    c3: '',
    c4: '',
    s1: '',
  };
  const accounts: Partial<Record<SystemAccount, string>> = {};
  const documents = new Map<string, FakeDocument>();
  let sequence = 0;
  let keys = 0;

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const as = (who: keyof typeof tokens, branchId?: string) => ({
    Authorization: `Bearer ${tokens[who]}`,
    ...(branchId && { 'X-Branch-Id': branchId }),
  });
  const login = async (email: string, password: string) => {
    const res = await http().post('/api/auth/login').send({ email, password });
    expect(res.status).toBe(200);
    return data(res).accessToken as string;
  };
  const binary = (
    res: request.Response,
    done: (e: null, b: Buffer) => void,
  ) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => done(null, Buffer.concat(chunks)));
  };
  const daysAgo = (n: number) =>
    new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

  const pay = (
    branchId: string,
    body: Record<string, unknown>,
    who: keyof typeof tokens = 'admin',
  ) =>
    http()
      .post('/api/payments')
      .set(as(who, branchId))
      .set('Idempotency-Key', `${tag}-${++keys}`)
      .send(body);
  const advance = (
    branchId: string,
    body: Record<string, unknown>,
    who: keyof typeof tokens = 'admin',
  ) =>
    http()
      .post('/api/advances')
      .set(as(who, branchId))
      .set('Idempotency-Key', `${tag}-${++keys}`)
      .send(body);
  const voidPayment = (id: string, who: keyof typeof tokens = 'admin') =>
    http().post(`/api/payments/${id}/void`).set(as(who)).send({});
  const ledger = (contactId: string, query: Record<string, string> = {}) =>
    http()
      .get(`/api/contacts/${contactId}/ledger`)
      .query({ branchId: ids.a, limit: 100, ...query })
      .set(as('admin'));
  const trialBalance = async (branchId?: string) => {
    const res = await http()
      .get('/api/accounts')
      .query(branchId ? { branchId } : {})
      .set(as('admin'));
    expect(res.status).toBe(200);
    return data(res).totals as { debit: string; credit: string };
  };

  /** A sale or purchase as steps 17-18 will post it, payable through the registry. */
  const document = async (
    kind: 'sale' | 'purchase',
    contactId: string,
    total: number,
    date: string,
    branchId = ids.a,
  ) => {
    const type = kind === 'sale' ? SALE : PURCHASE;
    const doc: FakeDocument = {
      type,
      id: crypto.randomUUID(),
      number: `${kind === 'sale' ? 'PS' : 'PP'}-${TAG}-${++sequence}`,
      contactId,
      branchId,
      date: new Date(`${date}T00:00:00.000Z`),
      sequence,
      total: new Decimal(total),
      paid: new Decimal(0),
      status: DocPaymentStatus.DUE,
    };
    const amount = new Decimal(total);
    const zero = new Decimal(0);
    await prisma.$transaction(async (tx) => {
      await lockContact(tx, contactId, branchId);
      await posting.post(tx, {
        branchId,
        date: doc.date,
        sourceType: type,
        sourceId: doc.id,
        reference: doc.number,
        userId: null,
        lines:
          kind === 'sale'
            ? [
                {
                  account: { system: SystemAccount.RECEIVABLES },
                  contactId,
                  debit: amount,
                  credit: zero,
                },
                {
                  account: { system: SystemAccount.SALES },
                  debit: zero,
                  credit: amount,
                },
              ]
            : [
                {
                  account: { system: SystemAccount.INVENTORY },
                  debit: amount,
                  credit: zero,
                },
                {
                  account: { system: SystemAccount.PAYABLES },
                  contactId,
                  debit: zero,
                  credit: amount,
                },
              ],
      });
    });
    documents.set(doc.id, doc);
    return doc;
  };

  const source = (type: string, side: SettlementSide): SettlementSource => {
    const open = (d: FakeDocument): OpenDocument => ({
      type: d.type,
      id: d.id,
      number: d.number,
      date: d.date,
      sequence: d.sequence,
      total: d.total,
      paid: d.paid,
    });
    return {
      type,
      side,
      label: type.toLowerCase(),
      lockOpen: (_tx, contactId, branchId) =>
        Promise.resolve(
          [...documents.values()]
            .filter(
              (d) =>
                d.type === type &&
                d.contactId === contactId &&
                d.branchId === branchId &&
                d.paid.lt(d.total),
            )
            .map(open),
        ),
      lock: (_tx, list) =>
        Promise.resolve(
          list.flatMap((id) => {
            const d = documents.get(id);
            return d && d.type === type ? [open(d)] : [];
          }),
        ),
      setPaid: (_tx, id, paid, status) => {
        const d = documents.get(id)!;
        d.paid = paid;
        d.status = status;
        return Promise.resolve();
      },
    };
  };

  const contact = async (name: string, roles: 'customer' | 'supplier') => {
    const row = await prisma.contact.create({
      data: {
        name: `${tag} ${name}`,
        phone: `+8801${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`,
        isCustomer: roles === 'customer',
        isSupplier: roles === 'supplier',
        businessName: roles === 'supplier' ? `${tag} ${name} Ltd` : null,
        origin:
          roles === 'customer'
            ? ContactOrigin.PEOPLE_CUSTOMER
            : ContactOrigin.PEOPLE_SUPPLIER,
        type:
          roles === 'customer'
            ? ContactType.OFFLINE_CUSTOMER
            : ContactType.SUPPLIER,
      },
    });
    return row.id;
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
    posting = app.get(PostingService);
    registry = app.get(SettlementRegistry);
    registry.register(source(SALE, 'RECEIVABLE'), source(PURCHASE, 'PAYABLE'));

    for (const [key, code] of [
      ['a', `${TAG}-A`],
      ['b', `${TAG}-B`],
    ] as const) {
      const branch = await prisma.branch.create({
        data: {
          code,
          slug: code.toLowerCase(),
          name: `${tag} Branch ${key.toUpperCase()}`,
          timezone: 'Asia/Dhaka',
        },
      });
      ids[key] = branch.id;
    }
    // Made here, not through the API: drop the cached list of active branches.
    await app
      .get<{ del(key: string): Promise<unknown> }>(CACHE_MANAGER)
      .del(ACTIVE_IDS_CACHE_KEY);
    const director = await prisma.user.create({
      data: {
        email: directorEmail,
        password: await hash('Director@123456'),
        name: `${tag} Director`,
        kind: UserKind.DIRECTOR,
        role: { create: { name: `${tag} Director` } },
      },
    });
    ids.director = director.id;
    ids.cash = (
      await prisma.paymentMethod.create({
        data: {
          name: `${tag} Cash`,
          type: PaymentMethodType.CASH,
          branches: { create: [{ branchId: ids.a }, { branchId: ids.b }] },
        },
      })
    ).id;
    ids.bOnly = (
      await prisma.paymentMethod.create({
        data: {
          name: `${tag} B only`,
          type: PaymentMethodType.BANK,
          branches: { create: [{ branchId: ids.b }] },
        },
      })
    ).id;
    ids.directorMethod = (
      await prisma.paymentMethod.create({
        data: {
          name: `${tag} Director bKash`,
          type: PaymentMethodType.MOBILE_WALLET,
          directorId: ids.director,
          branches: { create: [{ branchId: ids.a }] },
        },
      })
    ).id;
    ids.c1 = await contact('Customer One', 'customer');
    ids.c2 = await contact('Customer Two', 'customer');
    ids.c3 = await contact('Customer Three', 'customer');
    ids.c4 = await contact('Customer Four', 'customer');
    ids.s1 = await contact('Supplier One', 'supplier');

    const permissions = await prisma.permission.findMany({
      where: {
        name: { in: ['payments:read', 'payments:receive', 'ledgers:read'] },
      },
    });
    await prisma.user.create({
      data: {
        email: cashierEmail,
        password: await hash(CASHIER_PASSWORD),
        name: `${tag} Cashier`,
        branches: { create: [{ branchId: ids.a }] },
        role: {
          create: {
            name: `${tag} Cashier`,
            permissions: {
              create: permissions.map((p) => ({ permissionId: p.id })),
            },
          },
        },
      },
    });
    tokens.admin = await login(ADMIN.email, ADMIN.password);
    tokens.cashier = await login(cashierEmail, CASHIER_PASSWORD);
  });

  afterAll(async () => {
    registry?.unregister(SALE);
    registry?.unregister(PURCHASE);
    if (prisma) {
      const branchIds = [ids.a, ids.b].filter(Boolean);
      await prisma.payment.deleteMany({
        where: { branchId: { in: branchIds } },
      });
      await prisma.journalEntry.deleteMany({
        where: { branchId: { in: branchIds }, reversalOfId: { not: null } },
      });
      await prisma.journalEntry.deleteMany({
        where: { branchId: { in: branchIds } },
      });
      await prisma.contact.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.paymentMethod.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.account.deleteMany({ where: { directorId: ids.director } });
      await prisma.user.deleteMany({
        where: { email: { in: [cashierEmail, directorEmail] } },
      });
      await prisma.role.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });
    }
    await app?.close();
  });

  describe('chart of accounts', () => {
    it('lists the system accounts and an account per payment method, balanced', async () => {
      const res = await http().get('/api/accounts').set(as('admin'));
      expect(res.status).toBe(200);
      const items = data(res).items as {
        id: string;
        code: string;
        systemKey: SystemAccount | null;
        paymentMethodId: string | null;
        isGroup: boolean;
        needsContact: boolean;
      }[];
      for (const item of items) {
        if (item.systemKey) accounts[item.systemKey] = item.id;
      }
      expect(items.find((a) => a.code === '1200')).toMatchObject({
        systemKey: 'RECEIVABLES',
        needsContact: true,
      });
      expect(
        items.find((a) => a.systemKey === 'PAYMENT_METHODS')?.isGroup,
      ).toBe(true);
      const cash = items.find((a) => a.paymentMethodId === ids.cash);
      expect(cash?.code).toMatch(/^1100-\d{4}$/);
      const totals = data(res).totals;
      expect(totals.debit).toBe(totals.credit);
    });

    it('needs accounting:read', async () => {
      const res = await http().get('/api/accounts').set(as('cashier'));
      expect(res.status).toBe(403);
    });
  });

  describe('collecting dues', () => {
    let first: FakeDocument;
    let second: FakeDocument;
    let paymentId = '';

    it('checks the request', async () => {
      first = await document('sale', ids.c1, 1000, daysAgo(40));
      second = await document('sale', ids.c1, 1000, daysAgo(10));
      const body = {
        direction: 'IN',
        contactId: ids.c1,
        paymentMethodId: ids.cash,
        amount: '100',
      };
      const noKey = await http()
        .post('/api/payments')
        .set(as('admin', ids.a))
        .send(body);
      expect(noKey.status).toBe(400);
      expect((await pay(ids.a, { ...body, amount: '0' })).status).toBe(400);
      expect(
        (await pay(ids.a, { ...body, date: '2099-01-01' })).body.message,
      ).toMatch(/future/);
      expect(
        (await pay(ids.a, { ...body, paymentMethodId: ids.bOnly })).body
          .message,
      ).toMatch(/not used in this branch/);
      expect(
        (await pay(ids.a, { ...body, contactId: ids.s1 })).body.message,
      ).toMatch(/is not a customer/);
      expect(
        (await pay(ids.a, { ...body, direction: 'OUT' })).body.message,
      ).toMatch(/is not a supplier/);
      // The cashier may collect, but not pay suppliers.
      const out = await pay(
        ids.a,
        { ...body, direction: 'OUT', contactId: ids.s1 },
        'cashier',
      );
      expect(out.status).toBe(403);
      expect(await prisma.payment.count({ where: { contactId: ids.c1 } })).toBe(
        0,
      );
    });

    it('lists what the customer owes, aged', async () => {
      const res = await http()
        .get('/api/receivables')
        .query({ branchId: ids.a, search: tag })
        .set(as('admin'));
      expect(res.status).toBe(200);
      const row = data(res).items.find(
        (r: { contact: { id: string } }) => r.contact.id === ids.c1,
      );
      expect(row).toMatchObject({
        due: '2000.00',
        advance: '0.00',
        net: '2000.00',
        ageing: {
          days0to30: '1000.00',
          days31to60: '1000.00',
          days61to90: '0.00',
          over90: '0.00',
        },
      });
    });

    it('collects 1,500 against two sales of 1,000: the first paid, the second partly', async () => {
      const res = await pay(
        ids.a,
        {
          direction: 'IN',
          contactId: ids.c1,
          paymentMethodId: ids.cash,
          amount: '1500',
          note: 'Counter',
        },
        'cashier',
      );
      expect(res.status).toBe(201);
      const payment = data(res);
      paymentId = payment.id;
      expect(payment).toMatchObject({
        kind: 'PAYMENT',
        direction: 'IN',
        status: 'POSTED',
        amount: '1500.00',
        advanceUsed: '0.00',
        settled: '1500.00',
        advanceCreated: '0.00',
        paymentMethod: { id: ids.cash },
        allocations: [
          { documentId: first.id, amount: '1000.00' },
          { documentId: second.id, amount: '500.00' },
        ],
      });
      expect(payment.number).toMatch(/^CLT-\d{6}$/);
      expect(payment.journalEntry.number).toMatch(/^JV-\d{6}$/);
      expect(first).toMatchObject({ status: 'PAID' });
      expect(first.paid.toFixed(2)).toBe('1000.00');
      expect(second).toMatchObject({ status: 'PARTIALLY_PAID' });
      expect(second.paid.toFixed(2)).toBe('500.00');
    });

    it('shows on the ledger with a running balance', async () => {
      const res = await ledger(ids.c1);
      expect(res.status).toBe(200);
      const body = data(res);
      expect(
        body.items.map(
          (r: { debit: string; credit: string; balance: string }) => [
            r.debit,
            r.credit,
            r.balance,
          ],
        ),
      ).toEqual([
        ['1000.00', '0.00', '1000.00'],
        ['1000.00', '0.00', '2000.00'],
        ['0.00', '1500.00', '500.00'],
      ]);
      expect(body.items[2]).toMatchObject({
        type: 'PAYMENT_RECEIVED',
        typeLabel: 'Payment received',
        sourceId: paymentId,
      });
      expect(body).toMatchObject({
        opening: '0.00',
        totals: { debit: '2000.00', credit: '1500.00' },
        closing: '500.00',
        balances: { receivable: '500.00', customerAdvance: '0.00' },
      });

      // From a day between the sales: opening + lines = closing.
      const later = data(await ledger(ids.c1, { from: daysAgo(20) }));
      expect(later.opening).toBe('1000.00');
      expect(later.items).toHaveLength(2);
      expect(
        new Decimal(later.opening)
          .plus(later.totals.debit)
          .minus(later.totals.credit)
          .toFixed(2),
      ).toBe(later.closing);
      expect(later.closing).toBe('500.00');
    });

    it('ages what is still due from the newest sale', async () => {
      const res = await http()
        .get('/api/receivables')
        .query({ branchId: ids.a, search: tag })
        .set(as('admin'));
      const row = data(res).items.find(
        (r: { contact: { id: string } }) => r.contact.id === ids.c1,
      );
      expect(row).toMatchObject({
        due: '500.00',
        ageing: { days0to30: '500.00', days31to60: '0.00' },
      });
    });

    it('lists the money in the transactions of the payment method', async () => {
      const res = await http()
        .get('/api/transactions')
        .query({ branchId: ids.a, paymentMethodId: ids.cash })
        .set(as('admin'));
      expect(res.status).toBe(200);
      const body = data(res);
      expect(body.items).toHaveLength(1);
      expect(body.items[0]).toMatchObject({
        reference: expect.stringMatching(/^CLT-/),
        moneyIn: '1500.00',
        moneyOut: '0.00',
        balance: '1500.00',
        contact: { id: ids.c1 },
        paymentMethod: { id: ids.cash },
      });
      expect(body).toMatchObject({
        opening: '0.00',
        totals: { moneyIn: '1500.00', moneyOut: '0.00' },
        closing: '1500.00',
      });
    });

    it('prints the credit voucher', async () => {
      const res = await http()
        .get(`/api/payments/${paymentId}/voucher`)
        .set(as('cashier'))
        .buffer(true)
        .parse(binary);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect((res.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    });

    it('voids: the money goes back out and both sales are due again', async () => {
      expect((await voidPayment(paymentId, 'cashier')).status).toBe(403);
      const res = await http()
        .post(`/api/payments/${paymentId}/void`)
        .set(as('admin'))
        .send({ reason: 'Wrong customer' });
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        status: 'VOIDED',
        voidReason: 'Wrong customer',
        voidEntry: { number: expect.stringMatching(/^JV-/) },
      });
      expect(first).toMatchObject({ status: 'DUE' });
      expect(second).toMatchObject({ status: 'DUE' });
      expect(first.paid.toFixed(2)).toBe('0.00');
      expect(second.paid.toFixed(2)).toBe('0.00');

      const after = data(await ledger(ids.c1));
      expect(after.closing).toBe('2000.00');
      expect(after.items.at(-1)).toMatchObject({
        type: 'PAYMENT_VOID',
        debit: '1500.00',
      });
      const again = await voidPayment(paymentId);
      expect(again.status).toBe(409);
      expect(again.body.message).toMatch(/already voided/);

      const totals = await trialBalance(ids.a);
      expect(totals.debit).toBe(totals.credit);
    });

    it('pays the documents chosen, the rest becomes an advance', async () => {
      const base = {
        direction: 'IN',
        contactId: ids.c1,
        paymentMethodId: ids.cash,
        amount: '1200',
      };
      const tooMuch = await pay(ids.a, {
        ...base,
        allocations: [
          { documentType: SALE, documentId: second.id, amount: '1000.01' },
        ],
      });
      expect(tooMuch.status).toBe(400);
      expect(tooMuch.body.message).toMatch(/has 1000.00 due/);
      const unknown = await pay(ids.a, {
        ...base,
        allocations: [
          {
            documentType: SALE,
            documentId: crypto.randomUUID(),
            amount: '10',
          },
        ],
      });
      expect(unknown.body.message).toMatch(/not a due E2E_SALE/);

      const res = await pay(ids.a, {
        ...base,
        allocations: [
          { documentType: SALE, documentId: second.id, amount: '1000' },
        ],
      });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        settled: '1000.00',
        advanceCreated: '200.00',
        allocations: [{ documentId: second.id, amount: '1000.00' }],
      });
      expect(first.status).toBe('DUE');
      expect(second.status).toBe('PAID');
    });
  });

  describe('advances', () => {
    let firstId = '';
    let secondId = '';
    let later: FakeDocument;

    it('keeps what is left over as an advance', async () => {
      await document('sale', ids.c2, 1000, daysAgo(5));
      const res = await pay(ids.a, {
        direction: 'IN',
        contactId: ids.c2,
        paymentMethodId: ids.cash,
        amount: '1500',
      });
      expect(res.status).toBe(201);
      firstId = data(res).id;
      expect(data(res)).toMatchObject({
        kind: 'PAYMENT',
        settled: '1000.00',
        advanceCreated: '500.00',
      });

      const lookup = await http()
        .get('/api/lookups/ledger-contacts')
        .query({ ids: ids.c2, branchId: ids.a })
        .set(as('cashier'));
      expect(lookup.status).toBe(200);
      expect(data(lookup).items[0]).toMatchObject({
        id: ids.c2,
        customerAdvance: '500.00',
        balance: '-500.00',
      });
    });

    it('uses the advance first on the next payment', async () => {
      later = await document('sale', ids.c2, 800, daysAgo(1));
      const res = await pay(ids.a, {
        direction: 'IN',
        contactId: ids.c2,
        paymentMethodId: ids.cash,
        amount: '400',
      });
      expect(res.status).toBe(201);
      secondId = data(res).id;
      expect(data(res)).toMatchObject({
        kind: 'PAYMENT',
        amount: '400.00',
        advanceUsed: '500.00',
        settled: '800.00',
        advanceCreated: '100.00',
        allocations: [{ documentId: later.id, amount: '800.00' }],
      });
      expect(later.status).toBe('PAID');
      const balances = data(await ledger(ids.c2)).balances;
      expect(balances).toMatchObject({
        receivable: '0.00',
        customerAdvance: '100.00',
        balance: '-100.00',
      });
    });

    it('refuses to void a payment whose advance later payments used', async () => {
      const res = await voidPayment(firstId);
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/Void those first/);
    });

    it('voids the later payment (its advance comes back), then the first', async () => {
      expect((await voidPayment(secondId)).status).toBe(200);
      expect(later.status).toBe('DUE');
      expect(data(await ledger(ids.c2)).balances.customerAdvance).toBe(
        '500.00',
      );
      expect((await voidPayment(firstId)).status).toBe(200);
      const body = data(await ledger(ids.c2));
      expect(body.balances).toMatchObject({
        receivable: '1800.00',
        customerAdvance: '0.00',
        balance: '1800.00',
      });
      expect(body.closing).toBe('1800.00');
    });

    it('records an advance directly, with or without money moving', async () => {
      const opening = await advance(ids.a, {
        type: 'RECEIVABLE',
        contactId: ids.c3,
        amount: '300',
        note: 'Brought in from the old system',
      });
      expect(opening.status).toBe(201);
      expect(data(opening)).toMatchObject({
        kind: 'ADVANCE',
        paymentMethod: null,
        advanceCreated: '300.00',
      });
      expect(data(opening).number).toMatch(/^ADV-\d{6}$/);
      const entry = await http()
        .get(`/api/journal/${data(opening).journalEntry.id}`)
        .set(as('admin'));
      expect(
        data(entry).lines.map(
          (l: { account: { code: string }; debit: string; credit: string }) => [
            l.account.code,
            l.debit,
            l.credit,
          ],
        ),
      ).toEqual([
        ['3900', '300.00', '0.00'],
        ['2200', '0.00', '300.00'],
      ]);

      const cash = await advance(ids.a, {
        type: 'RECEIVABLE',
        contactId: ids.c3,
        amount: '200',
        paymentMethodId: ids.cash,
      });
      expect(cash.status).toBe(201);
      expect(data(cash).paymentMethod).toMatchObject({ id: ids.cash });

      // The cashier may not record supplier advances.
      const supplier = await advance(
        ids.a,
        { type: 'PAYABLE', contactId: ids.s1, amount: '50' },
        'cashier',
      );
      expect(supplier.status).toBe(403);
    });

    it('a payment that only adds to the advance is numbered as an advance', async () => {
      const sale = await document('sale', ids.c3, 450, daysAgo(2));
      const res = await pay(ids.a, {
        direction: 'IN',
        contactId: ids.c3,
        paymentMethodId: ids.cash,
        amount: '100',
      });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        kind: 'ADVANCE',
        advanceUsed: '450.00',
        settled: '450.00',
        advanceCreated: '100.00',
      });
      expect(data(res).number).toMatch(/^ADV-/);
      expect(sale.status).toBe('PAID');
      expect(data(await ledger(ids.c3)).balances.customerAdvance).toBe(
        '150.00',
      );
    });
  });

  describe('paying suppliers', () => {
    let purchase: FakeDocument;
    let paymentId = '';

    it("pays from a director's own method: the director's account pays", async () => {
      purchase = await document('purchase', ids.s1, 1200, daysAgo(70));
      const payables = await http()
        .get('/api/payables')
        .query({ branchId: ids.a, search: tag })
        .set(as('admin'));
      expect(data(payables).items).toEqual([
        expect.objectContaining({
          contact: expect.objectContaining({ id: ids.s1 }),
          due: '1200.00',
          ageing: expect.objectContaining({ days61to90: '1200.00' }),
        }),
      ]);

      const res = await pay(ids.a, {
        direction: 'OUT',
        contactId: ids.s1,
        paymentMethodId: ids.directorMethod,
        amount: '1000',
      });
      expect(res.status).toBe(201);
      paymentId = data(res).id;
      expect(data(res).number).toMatch(/^SLT-\d{6}$/);
      expect(purchase.status).toBe('PARTIALLY_PAID');

      const entry = data(
        await http()
          .get(`/api/journal/${data(res).journalEntry.id}`)
          .set(as('admin')),
      );
      expect(entry.type).toBe('PAYMENT_SENT');
      expect(entry.lines).toEqual([
        expect.objectContaining({
          account: expect.objectContaining({ code: '2100' }),
          contact: expect.objectContaining({ id: ids.s1 }),
          debit: '1000.00',
        }),
        expect.objectContaining({
          account: expect.objectContaining({
            name: `${tag} Director (director)`,
            type: 'EQUITY',
          }),
          paymentMethod: expect.objectContaining({ id: ids.directorMethod }),
          credit: '1000.00',
        }),
      ]);
      const director = await prisma.account.findUniqueOrThrow({
        where: { directorId: ids.director },
      });
      expect(director.code).toMatch(/^3100-\d{4}$/);
    });

    it('shows in the transactions of the method and the payables', async () => {
      const res = await http()
        .get('/api/transactions')
        .query({ branchId: ids.a, paymentMethodId: ids.directorMethod })
        .set(as('admin'));
      expect(data(res).items).toEqual([
        expect.objectContaining({
          moneyIn: '0.00',
          moneyOut: '1000.00',
          type: 'PAYMENT_SENT',
          contact: expect.objectContaining({ id: ids.s1 }),
        }),
      ]);
      const payables = await http()
        .get('/api/payables')
        .query({ branchId: ids.a, search: tag })
        .set(as('admin'));
      expect(data(payables).items[0]).toMatchObject({ due: '200.00' });
      const ledgerBody = data(await ledger(ids.s1));
      expect(ledgerBody.balances).toMatchObject({
        payable: '200.00',
        balance: '-200.00',
      });
    });

    it('prints a debit voucher and lists the payment for its document', async () => {
      const voucher = await http()
        .get(`/api/payments/${paymentId}/voucher`)
        .set(as('admin'))
        .buffer(true)
        .parse(binary);
      expect(voucher.status).toBe(200);
      const list = await http()
        .get('/api/payments')
        .query({
          documentType: PURCHASE,
          documentId: purchase.id,
          direction: 'OUT',
        })
        .set(as('admin'));
      expect(data(list).items.map((p: { id: string }) => p.id)).toEqual([
        paymentId,
      ]);
    });
  });

  describe('branches', () => {
    it("keeps each branch's money and payments apart", async () => {
      // Nothing is due to c1 in B: all of it is an advance there.
      const res = await pay(ids.b, {
        direction: 'IN',
        contactId: ids.c1,
        paymentMethodId: ids.bOnly,
        amount: '50',
      });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({ kind: 'ADVANCE', settled: '0.00' });

      const hidden = await http()
        .get(`/api/payments/${data(res).id}`)
        .set(as('cashier'));
      expect(hidden.status).toBe(404);
      const list = await http()
        .get('/api/payments')
        .query({ search: tag })
        .set(as('cashier'));
      expect(
        data(list).items.every(
          (p: { branch: { id: string } }) => p.branch.id === ids.a,
        ),
      ).toBe(true);
      const other = await http().get('/api/payments').set(as('cashier', ids.b));
      expect(other.status).toBe(403);
    });
  });

  describe('two payments at once', () => {
    it('never pay a document twice', async () => {
      const sale = await document('sale', ids.c4, 1000, daysAgo(3));
      const body = {
        direction: 'IN',
        contactId: ids.c4,
        paymentMethodId: ids.cash,
        amount: '700',
      };
      const results = await Promise.all([pay(ids.a, body), pay(ids.a, body)]);
      expect(results.map((r) => r.status)).toEqual([201, 201]);
      expect(sale.status).toBe('PAID');
      const created = results
        .map((r) => new Decimal(data(r).advanceCreated))
        .reduce((s, v) => s.plus(v), new Decimal(0));
      expect(created.toFixed(2)).toBe('400.00');
      const allocated = await prisma.paymentAllocation.aggregate({
        where: { documentId: sale.id },
        _sum: { amount: true },
      });
      expect(allocated._sum.amount?.toString()).toBe('1000');
      expect(data(await ledger(ids.c4)).closing).toBe('-400.00');
    });
  });

  describe('manual journal entries', () => {
    let entryId = '';
    const entry = (lines: Record<string, unknown>[]) =>
      http()
        .post('/api/journal')
        .set(as('admin', ids.a))
        .send({ memo: 'Opening due', lines });

    it('checks the lines', async () => {
      const receivables = accounts.RECEIVABLES!;
      const opening = accounts.OPENING_BALANCES!;
      const cases: [Record<string, unknown>[], RegExp][] = [
        [
          [
            { accountId: receivables, debit: '300' },
            { accountId: opening, credit: '300' },
          ],
          /needs the customer or supplier/,
        ],
        [
          [
            { accountId: receivables, contactId: ids.c3, debit: '300' },
            { accountId: opening, contactId: ids.c3, credit: '300' },
          ],
          /does not take a contact/,
        ],
        [
          [
            { accountId: receivables, contactId: ids.c3, debit: '300' },
            { accountId: opening, credit: '299' },
          ],
          /must be equal/,
        ],
        [
          [
            { accountId: accounts.PAYMENT_METHODS!, debit: '300' },
            { accountId: opening, credit: '300' },
          ],
          /is a group/,
        ],
        [
          [
            {
              accountId: receivables,
              contactId: ids.c3,
              debit: '1',
              credit: '1',
            },
            { accountId: opening, credit: '0' },
          ],
          /not both/,
        ],
      ];
      for (const [lines, message] of cases) {
        const res = await entry(lines);
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(message);
      }
      const cashier = await http()
        .post('/api/journal')
        .set(as('cashier', ids.a))
        .send({ memo: 'x', lines: [] });
      expect(cashier.status).toBe(403);
    });

    it('posts a balanced entry', async () => {
      const res = await entry([
        { accountId: accounts.RECEIVABLES!, contactId: ids.c3, debit: '300' },
        { accountId: accounts.OPENING_BALANCES!, credit: '300' },
      ]);
      expect(res.status).toBe(201);
      entryId = data(res).id;
      expect(data(res)).toMatchObject({
        type: 'MANUAL',
        amount: '300.00',
        memo: 'Opening due',
        number: expect.stringMatching(/^JV-\d{6}$/),
      });
      expect(data(await ledger(ids.c3)).balances.receivable).toBe('300.00');
    });

    it('takes a payment method for the money side, a reference and line notes', async () => {
      const method = await prisma.paymentMethod.findFirstOrThrow({
        where: {
          isActive: true,
          account: { isNot: null },
          OR: [
            { branches: { none: {} } },
            { branches: { some: { branchId: ids.a } } },
          ],
        },
        include: { account: true },
      });
      const vat = await prisma.account.findFirstOrThrow({
        where: { systemKey: 'VAT_PAYABLE' },
      });
      const post = (body: object) =>
        http()
          .post('/api/journal')
          .set(as('admin', ids.a))
          .send({ memo: 'VAT paid', ...body });
      const res = await post({
        reference: 'CHALLAN-77',
        paymentMethodId: method.id,
        lines: [
          { accountId: vat.id, debit: '150', description: 'VAT November' },
        ],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(data(res)).toMatchObject({
        amount: '150.00',
        reference: 'CHALLAN-77',
      });
      const lines = await prisma.journalLine.findMany({
        where: { entryId: data(res).id },
      });
      expect(
        lines.map((l) => [
          l.accountId,
          l.debit.toString(),
          l.credit.toString(),
          l.description,
        ]),
      ).toEqual(
        expect.arrayContaining([
          [vat.id, '150', '0', 'VAT November'],
          [method.account!.id, '0', '150', null],
        ]),
      );
      await http()
        .post(`/api/journal/${data(res).id}/reverse`)
        .set(as('admin'))
        .send({});
    });

    it('reverses it once; payment entries are voided instead', async () => {
      const res = await http()
        .post(`/api/journal/${entryId}/reverse`)
        .set(as('admin'))
        .send({ reason: 'Typed twice' });
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        type: 'MANUAL_REVERSAL',
        reversalOf: { id: entryId },
      });
      expect(data(await ledger(ids.c3)).balances.receivable).toBe('0.00');
      const again = await http()
        .post(`/api/journal/${entryId}/reverse`)
        .set(as('admin'))
        .send({});
      expect(again.status).toBe(409);

      const payment = await prisma.payment.findFirstOrThrow({
        where: { contactId: ids.c3 },
      });
      const fromPayment = await http()
        .post(`/api/journal/${payment.journalEntryId}/reverse`)
        .set(as('admin'))
        .send({});
      expect(fromPayment.status).toBe(400);
      expect(fromPayment.body.message).toMatch(/voided/);
    });
  });

  describe('ledger lists and downloads', () => {
    it('lists contacts by the side of their balance', async () => {
      const debit = await http()
        .get('/api/ledgers')
        .query({ branchId: ids.a, search: tag, balanceSide: 'debit' })
        .set(as('admin'));
      expect(debit.status).toBe(200);
      const owing = data(debit).items.map((c: { id: string }) => c.id);
      expect(owing).toEqual(expect.arrayContaining([ids.c1, ids.c2]));
      expect(owing).not.toContain(ids.c3);
      const credit = await http()
        .get('/api/ledgers')
        .query({ branchId: ids.a, search: tag, balanceSide: 'credit' })
        .set(as('admin'));
      const owed = data(credit).items as { id: string; balance: string }[];
      expect(owed.find((c) => c.id === ids.c3)?.balance).toBe('-150.00');
      expect(owed.find((c) => c.id === ids.s1)?.balance).toBe('-200.00');
    });

    it('downloads the ledger: opening + lines = closing', async () => {
      const json = data(await ledger(ids.c1, { from: daysAgo(20) }));
      const xlsx = await http()
        .get(`/api/contacts/${ids.c1}/ledger/download`)
        .query({ branchId: ids.a, from: daysAgo(20), format: 'xlsx' })
        .set(as('admin'))
        .buffer(true)
        .parse(binary);
      expect(xlsx.status).toBe(200);
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(xlsx.body as never);
      const sheet = book.worksheets[0];
      const rows = sheet.getSheetValues().filter(Boolean) as unknown[][];
      // Header, opening, one row per ledger line, total.
      expect(rows).toHaveLength(json.items.length + 3);
      const opening = rows[1];
      const total = rows.at(-1)!;
      expect(opening[2]).toBe('Opening balance');
      expect(Number(opening[7]).toFixed(2)).toBe(json.opening);
      expect(total[2]).toBe('Total');
      expect(
        new Decimal(Number(opening[7]))
          .plus(Number(total[5]))
          .minus(Number(total[6]))
          .toFixed(2),
      ).toBe(json.closing);
      expect(Number(total[7]).toFixed(2)).toBe(json.closing);

      const pdf = await http()
        .get(`/api/contacts/${ids.c1}/ledger/download`)
        .query({ branchId: ids.a })
        .set(as('admin'))
        .buffer(true)
        .parse(binary);
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      // The cashier may read ledgers but not download them.
      const refused = await http()
        .get(`/api/contacts/${ids.c1}/ledger/download`)
        .set(as('cashier', ids.a));
      expect(refused.status).toBe(403);
    });
  });

  describe('the books stay balanced', () => {
    it('every entry balances and the trial balance is level', async () => {
      const unbalanced = await prisma.$queryRaw<{ id: string }[]>`
        SELECT e.id FROM journal_entries e
        JOIN journal_lines l ON l."entryId" = e.id
        WHERE e."branchId" IN (${ids.a}, ${ids.b})
        GROUP BY e.id
        HAVING SUM(l.debit) <> SUM(l.credit)`;
      expect(unbalanced).toEqual([]);
      for (const branchId of [ids.a, ids.b, undefined]) {
        const totals = await trialBalance(branchId);
        expect(totals.debit).toBe(totals.credit);
      }
    });

    it('the account statement runs from opening to closing', async () => {
      const cashAccount = await prisma.account.findUniqueOrThrow({
        where: { paymentMethodId: ids.cash },
      });
      const res = await http()
        .get(`/api/accounts/${cashAccount.id}/statement`)
        .query({ branchId: ids.a, limit: 100 })
        .set(as('admin'));
      expect(res.status).toBe(200);
      const body = data(res);
      expect(
        new Decimal(body.opening)
          .plus(body.debit)
          .minus(body.credit)
          .toFixed(2),
      ).toBe(body.closing);
      expect(body.items.at(-1).balance).toBe(body.closing);
    });
  });
});
