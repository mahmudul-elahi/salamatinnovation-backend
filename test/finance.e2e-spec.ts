import { randomBytes } from 'node:crypto';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/bcrypt';
import {
  ContactOrigin,
  ContactType,
  PaymentMethodType,
  UserKind,
} from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { UsersService } from '../src/modules/users/users.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { FilesCleanupJob } from '../src/modules/files/files-cleanup.job.js';
import { ACTIVE_IDS_CACHE_KEY } from '../src/modules/branches/branches.service.js';
import { FilesService } from '../src/modules/files/files.service.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Works in two branches of its own.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const CLERK_PASSWORD = 'Clerk@123456';

describe('Finance: expenses, income, directors, cash transfers (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const TAG = tag.toUpperCase();
  const tokens = { admin: '', clerk: '' };
  const ids = {
    a: '',
    b: '',
    cashA: '',
    cashB: '',
    bkash: '',
    director: '',
    role: '',
    supplier: '',
    customer: '',
    rent: '',
    commission: '',
  };
  const jobs: string[] = [];
  let keys = 0;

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
  const patch = (path: string, body: object) =>
    http().patch(`/api/${path}`).set(as('admin')).send(body);
  const get = (
    path: string,
    query: Record<string, string> = {},
    who: keyof typeof tokens = 'admin',
  ) => http().get(`/api/${path}`).query(query).set(as(who));
  const del = (path: string) => http().delete(`/api/${path}`).set(as('admin'));
  const login = async (email: string, password: string) => {
    const res = await http().post('/api/auth/login').send({ email, password });
    expect(res.status).toBe(200);
    return data(res).accessToken as string;
  };
  const day = (ago: number) =>
    new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

  /** Balance (debit - credit) of an account in a branch, from the API. */
  const balances = async (branchId: string) => {
    const res = await get('accounts', { branchId });
    expect(res.status).toBe(200);
    const { totals, items } = data(res);
    // Each branch's books balance on their own, always.
    expect(totals.debit).toBe(totals.credit);
    return (match: {
      paymentMethodId?: string;
      systemKey?: string;
      id?: string;
    }) => {
      const [key, value] = Object.entries(match)[0];
      const account = items.find(
        (i: Record<string, unknown>) => i[key] === value,
      );
      return account?.balance as string;
    };
  };
  const statistics = async (branchId = ids.a) =>
    data(await get(`directors/${ids.director}/statistics`, { branchId }));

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
    ids.role = (
      await prisma.role.create({ data: { name: `${tag} Director` } })
    ).id;
    ids.director = (
      await prisma.user.create({
        data: {
          email: `${tag}-director@example.com`,
          password: 'x',
          name: `${tag} Director`,
          kind: UserKind.DIRECTOR,
          roleId: ids.role,
        },
      })
    ).id;
    const method = async (
      name: string,
      type: PaymentMethodType,
      branchId: string,
      directorId?: string,
    ) =>
      (
        await prisma.paymentMethod.create({
          data: {
            name: `${tag} ${name}`,
            type,
            directorId,
            branches: { create: [{ branchId }] },
          },
        })
      ).id;
    ids.cashA = await method('Cash A', PaymentMethodType.CASH, ids.a);
    ids.cashB = await method('Cash B', PaymentMethodType.CASH, ids.b);
    ids.bkash = await method(
      'Director bKash',
      PaymentMethodType.MOBILE_WALLET,
      ids.a,
      ids.director,
    );
    const contact = async (role: 'customer' | 'supplier') =>
      (
        await prisma.contact.create({
          data: {
            name: `${tag} ${role}`,
            phone: `+88017${Math.floor(Math.random() * 1e8)
              .toString()
              .padStart(8, '0')}`,
            isCustomer: role === 'customer',
            isSupplier: role === 'supplier',
            origin: ContactOrigin.PEOPLE_CUSTOMER,
            type:
              role === 'customer'
                ? ContactType.OFFLINE_CUSTOMER
                : ContactType.SUPPLIER,
          },
        })
      ).id;
    ids.supplier = await contact('supplier');
    ids.customer = await contact('customer');

    const permissions = await prisma.permission.findMany({
      where: { name: { in: ['expenses:read', 'cash_transfers:read'] } },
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
  });

  afterAll(async () => {
    if (prisma) {
      const inBranches = { in: [ids.a, ids.b].filter(Boolean) };
      for (const id of jobs) await del(`documents/${id}`);
      const attachments = await prisma.moneyEntryAttachment.findMany({
        where: { moneyEntry: { branchId: inBranches } },
      });
      await prisma.cashTransfer.deleteMany({
        where: { fromBranchId: inBranches },
      });
      await prisma.moneyEntry.deleteMany({ where: { branchId: inBranches } });
      await app.get(FilesService).remove(attachments.map((a) => a.fileId));
      await prisma.payment.deleteMany({ where: { branchId: inBranches } });
      await prisma.journalEntry.deleteMany({
        where: { branchId: inBranches, reversalOfId: { not: null } },
      });
      await prisma.journalEntry.deleteMany({ where: { branchId: inBranches } });
      await prisma.contact.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.paymentMethod.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.account.deleteMany({
        where: {
          OR: [
            { director: { email: { startsWith: tag } } },
            { name: { startsWith: tag } },
          ],
        },
      });
      await prisma.user.deleteMany({ where: { email: { startsWith: tag } } });
      await prisma.role.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.branch.deleteMany({ where: { id: inBranches } });
    }
    await app?.close();
  });

  describe('categories', () => {
    it('are accounts with unique names, offered in lookups', async () => {
      const rent = await post('expense-categories', { name: `${tag} Rent` });
      expect(rent.status).toBe(201);
      expect(data(rent)).toMatchObject({ isActive: true, entryCount: 0 });
      expect(data(rent).code).toMatch(/^5900-\d{4}$/);
      ids.rent = data(rent).id;
      const income = await post('income-categories', {
        name: `${tag} Commission`,
      });
      expect(data(income).code).toMatch(/^4900-\d{4}$/);
      ids.commission = data(income).id;

      const again = await post('expense-categories', {
        name: `${tag} RENT`,
      });
      expect(again.status).toBe(409);
      // An income category is not an expense category.
      expect((await get(`expense-categories/${ids.commission}`)).status).toBe(
        404,
      );
      const lookup = await get('lookups/expense-categories', { search: tag });
      expect(data(lookup).items.map((i: { id: string }) => i.id)).toEqual([
        ids.rent,
      ]);
    });

    it('delete while unused', async () => {
      const spare = data(
        await post('expense-categories', { name: `${tag} Spare` }),
      );
      expect((await del(`expense-categories/${spare.id}`)).status).toBe(204);
    });

    it('delete once their only entries are deleted; the journal stays', async () => {
      const make = async () =>
        data(await post('expense-categories', { name: `${tag} Once` }));
      const once = await make();
      const expense = data(
        await post('expenses', {
          title: 'Once',
          categoryId: once.id,
          amount: '70',
          paymentMethodId: ids.cashA,
        }),
      );
      const path = `expense-categories/${once.id}`;
      expect((await del(path)).status).toBe(409);
      expect((await del(`expenses/${expense.id}`)).status).toBe(204);
      expect((await del(path)).status).toBe(204);
      expect((await get(path)).status).toBe(404);
      const { items } = data(await get('accounts'));
      expect(items.some((a: { id: string }) => a.id === once.id)).toBe(false);
      expect(
        await prisma.journalLine.count({ where: { accountId: once.id } }),
      ).toBe(2);
      // Its name is free again.
      const again = await make();
      expect(again.id).toEqual(expect.any(String));
      expect((await del(`expense-categories/${again.id}`)).status).toBe(204);
    });
  });

  describe('expenses', () => {
    it('post when recorded, again when edited, and come back out when deleted', async () => {
      const created = await post('expenses', {
        title: 'Rent',
        categoryId: ids.rent,
        amount: '1000',
        date: day(3),
        paymentMethodId: ids.cashA,
      });
      expect(created.status).toBe(201);
      const expense = data(created);
      expect(expense.number).toMatch(/^EXP-\d{6}$/);
      expect(expense).toMatchObject({
        paymentStatus: 'PAID',
        dueAmount: '0.00',
        category: { id: ids.rent },
      });
      let balance = await balances(ids.a);
      expect(balance({ id: ids.rent })).toBe('1000.00');

      const edited = await patch(`expenses/${expense.id}`, { amount: '800' });
      expect(edited.status).toBe(200);
      expect(data(edited)).toMatchObject({
        number: expense.number,
        amount: '800.00',
        paidAmount: '800.00',
      });
      expect(data(edited).journalEntry.id).not.toBe(expense.journalEntry.id);
      // The correction is on the expense's own day.
      const then = data(
        await get('accounts', { branchId: ids.a, asOf: day(3) }),
      ).items.find((i: { id: string }) => i.id === ids.rent);
      expect(then.balance).toBe('800.00');

      // A new title leaves the journal alone.
      const renamed = data(
        await patch(`expenses/${expense.id}`, { title: 'Rent December' }),
      );
      expect(renamed.journalEntry.id).toBe(data(edited).journalEntry.id);

      expect((await del(`expense-categories/${ids.rent}`)).status).toBe(409);
      expect((await del(`expenses/${expense.id}`)).status).toBe(204);
      expect((await get(`expenses/${expense.id}`)).status).toBe(404);
      balance = await balances(ids.a);
      expect(balance({ id: ids.rent })).toBe('0.00');
    });

    it('move to another branch, books included', async () => {
      const created = await post('expenses', {
        title: 'Wrong branch',
        categoryId: ids.rent,
        amount: '90',
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const { id } = data(created);
      const spent = async (branchId: string) =>
        (
          await prisma.journalLine.findMany({
            where: {
              accountId: ids.rent,
              entry: { branchId, reference: data(created).number },
            },
          })
        ).reduce((sum, l) => sum + Number(l.debit) - Number(l.credit), 0);
      const from = data(created).branch.id as string;
      const to = from === ids.a ? ids.b : ids.a;
      const moved = await patch(`expenses/${id}`, { branchId: to });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect(data(moved)).toMatchObject({
        branch: { id: to },
        amount: '90.00',
      });
      expect([await spent(from), await spent(to)]).toEqual([0, 90]);
      const nowhere = await patch(`expenses/${id}`, {
        branchId: '00000000-0000-4000-8000-000000000000',
      });
      expect(nowhere.status).toBe(400);
      expect((await del(`expenses/${id}`)).status).toBe(204);
    });

    it('can be left due without a supplier and paid in parts', async () => {
      const { id, number } = data(
        await post('expenses', {
          title: 'Electricity',
          categoryId: ids.rent,
          amount: '500',
          date: day(2),
        }),
      );
      const pay = (amount: string, date?: string) =>
        post(`expenses/${id}/payments`, {
          amount,
          date,
          paymentMethodId: ids.cashA,
        });
      expect((await pay('501')).status).toBe(400);
      expect((await pay('100', day(5))).status).toBe(400);
      const part = await pay('200');
      expect(part.status).toBe(201);
      expect(data(part)).toMatchObject({
        paymentStatus: 'PARTIALLY_PAID',
        dueAmount: '300.00',
      });
      expect((await patch(`expenses/${id}`, { amount: '600' })).status).toBe(
        409,
      );
      expect((await del(`expenses/${id}`)).status).toBe(409);

      // Two people pay the rest at once: only one goes through.
      const both = await Promise.all([pay('300'), pay('300')]);
      expect(both.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        201, 409,
      ]);
      const transactions = data(
        await get('expenses/transactions', {
          branchId: ids.a,
          search: number,
        }),
      );
      expect(
        transactions.items.map((t: { amount: string }) => t.amount).sort(),
      ).toEqual(['200.00', '300.00']);

      const { payments } = data(await get(`expenses/${id}`));
      for (const p of payments) {
        const res = await post(`expenses/${id}/payments/${p.id}/void`);
        expect(res.status).toBe(200);
      }
      const again = await post(
        `expenses/${id}/payments/${payments[0].id}/void`,
      );
      expect(again.status).toBe(409);
      expect(data(await get(`expenses/${id}`)).paymentStatus).toBe('DUE');
      expect((await balances(ids.a))({ systemKey: 'EXPENSES_PAYABLE' })).toBe(
        '500.00',
      );
      expect((await del(`expenses/${id}`)).status).toBe(204);
      expect((await balances(ids.a))({ systemKey: 'EXPENSES_PAYABLE' })).toBe(
        '0.00',
      );
    });

    it('of a supplier show in their ledger and are settled by their payments', async () => {
      const refused = await post('expenses', {
        title: 'Wrong',
        categoryId: ids.rent,
        amount: '10',
        contactId: ids.customer,
      });
      expect(refused.status).toBe(400);
      const { id } = data(
        await post('expenses', {
          title: 'Signboard',
          categoryId: ids.rent,
          amount: '900',
          contactId: ids.supplier,
        }),
      );
      const ledger = async () =>
        data(await get(`contacts/${ids.supplier}/ledger`, { branchId: ids.a }))
          .closing;
      expect(await ledger()).toBe('-900.00');
      // Through the expense, then through the supplier (oldest due first).
      expect(
        data(
          await post(`expenses/${id}/payments`, {
            amount: '400',
            paymentMethodId: ids.cashA,
          }),
        ),
      ).toMatchObject({ dueAmount: '500.00', payments: [{ byContact: true }] });
      const payment = data(
        await post('payments', {
          direction: 'OUT',
          contactId: ids.supplier,
          paymentMethodId: ids.cashA,
          amount: '500',
        }),
      );
      expect(data(await get(`expenses/${id}`)).paymentStatus).toBe('PAID');
      expect(await ledger()).toBe('0.00');
      await post(`payments/${payment.id}/void`);
      expect(data(await get(`expenses/${id}`))).toMatchObject({
        paymentStatus: 'PARTIALLY_PAID',
        dueAmount: '500.00',
      });
    });

    it('keep attachments and print a voucher', async () => {
      const { id } = data(
        await post('expenses', {
          title: 'Tea',
          categoryId: ids.rent,
          amount: '50',
          paymentMethodId: ids.cashA,
        }),
      );
      const voucher = await get(`expenses/${id}/voucher`);
      expect(voucher.status).toBe(200);
      expect(voucher.headers['content-type']).toContain('application/pdf');
      const upload = await http()
        .post(`/api/expenses/${id}/attachments`)
        .set(as('admin'))
        .attach('file', voucher.body as Buffer, 'bill.pdf');
      expect(upload.status).toBe(201);
      expect(data(upload)).toMatchObject({
        fileName: 'bill.pdf',
        mimeType: 'application/pdf',
      });
      expect(data(await get(`expenses/${id}`)).attachments).toHaveLength(1);
      expect(
        (await del(`expenses/${id}/attachments/${data(upload).id}`)).status,
      ).toBe(204);
      expect(data(await get(`expenses/${id}`)).attachmentCount).toBe(0);
    });

    it('stay inside the branch and the permissions', async () => {
      const { items, totals } = data(
        await get('expenses', { branchId: ids.a }),
      );
      expect(items.length).toBeGreaterThan(0);
      expect(totals).toEqual({
        amount: '950.00',
        paid: '450.00',
        due: '500.00',
      });
      expect((await get(`expenses/${items[0].id}`, {}, 'clerk')).status).toBe(
        404,
      );
      expect(data(await get('expenses', {}, 'clerk')).items).toEqual([]);
      expect((await post('expenses', {}, ids.b, 'clerk')).status).toBe(403);
      expect((await get('deposits', {}, 'clerk')).status).toBe(403);
    });
  });

  it('records other income, received now or owed by a customer', async () => {
    const body = {
      title: 'Commission',
      categoryId: ids.commission,
      amount: '300',
    };
    expect((await post('incomes', body)).status).toBe(400);
    const now = await post('incomes', { ...body, paymentMethodId: ids.cashA });
    expect(data(now).number).toMatch(/^INC-\d{6}$/);
    const { id } = data(
      await post('incomes', { ...body, contactId: ids.customer }),
    );
    const paid = await post(`incomes/${id}/payments`, {
      amount: '300',
      paymentMethodId: ids.cashA,
    });
    expect(data(paid).paymentStatus).toBe('PAID');
    expect((await balances(ids.a))({ id: ids.commission })).toBe('600.00');
  });

  describe('directors', () => {
    const deposit = (body: object = {}, branchId = ids.a) =>
      post(
        'deposits',
        {
          title: 'Capital',
          directorId: ids.director,
          amount: '5000',
          paymentMethodId: ids.cashA,
          ...body,
        },
        branchId,
      );

    it('deposit and withdraw only in branches they are linked to', async () => {
      expect((await deposit()).status).toBe(400);
      const linked = await http()
        .put(`/api/directors/${ids.director}/branches`)
        .set(as('admin'))
        .send({ branchIds: [ids.a] });
      expect(linked.status).toBe(200);
      const created = await deposit();
      expect(created.status).toBe(201);
      expect(data(created).number).toMatch(/^INV-\d{6}$/);
      expect((await deposit({ paymentMethodId: ids.bkash })).status).toBe(400);
      const lookup = await get('lookups/directors', { branchId: ids.a });
      expect(data(lookup).items.map((d: { id: string }) => d.id)).toEqual([
        ids.director,
      ]);
      const withdrawal = await post('withdrawals', {
        title: 'Personal',
        directorId: ids.director,
        amount: '1200',
        paymentMethodId: ids.cashA,
      });
      expect(data(withdrawal).number).toMatch(/^WTH-\d{6}$/);
      expect(await statistics()).toEqual({
        totalDeposit: '5000.00',
        totalWithdraw: '1200.00',
        balance: '3800.00',
      });
    });

    it('are credited for an expense paid from their bKash, until it is deleted', async () => {
      const { id } = data(
        await post('expenses', {
          title: 'Courier',
          categoryId: ids.rent,
          amount: '250',
          paymentMethodId: ids.bkash,
        }),
      );
      expect((await statistics()).balance).toBe('4050.00');
      const list = data(await get('deposits', { branchId: ids.a }));
      expect(list.totalAmount).toBe('5250.00');
      expect(
        list.items.find((d: { isAutomatic: boolean }) => d.isAutomatic),
      ).toMatchObject({
        documentId: null,
        type: 'EXPENSE',
        title: 'Courier',
        sourceId: id,
        amount: '250.00',
      });
      expect((await del(`expenses/${id}`)).status).toBe(204);
      expect(await statistics()).toMatchObject({
        totalDeposit: '5000.00',
        balance: '3800.00',
      });
    });

    it('are debited when a customer pays into their bKash', async () => {
      const payment = data(
        await post('payments', {
          direction: 'IN',
          contactId: ids.customer,
          paymentMethodId: ids.bkash,
          amount: '800',
        }),
      );
      const list = data(await get(`directors/${ids.director}/withdrawals`));
      expect(list.items).toHaveLength(2);
      expect(list.items[0]).toMatchObject({
        isAutomatic: true,
        number: payment.number,
        contact: { id: ids.customer },
        amount: '800.00',
      });
      expect((await statistics()).balance).toBe('3000.00');
      const branches = data(
        await get(`directors/${ids.director}/branch-balances`),
      );
      expect(branches).toEqual([
        expect.objectContaining({
          branch: expect.objectContaining({ id: ids.a }),
          balance: '3000.00',
        }),
      ]);
    });

    it('get a profile PDF in the background', async () => {
      const res = await http()
        .post('/api/documents')
        .set(as('admin'))
        .send({
          kind: 'director.profile',
          format: 'pdf',
          params: { directorId: ids.director, branchId: ids.a },
        });
      expect(res.status).toBeLessThan(300);
      const { id } = data(res);
      jobs.push(id);
      await vi.waitFor(
        async () =>
          expect(data(await get(`documents/${id}`)).status).toBe('DONE'),
        { timeout: 15_000, interval: 200 },
      );
    });

    it('are added by invitation and deleted at balance 0', async () => {
      expect((await del(`directors/${ids.director}`)).status).toBe(409);
      const created = await post('directors', {
        name: `${tag} New Director`,
        title: 'Investor',
        email: `${tag}-new@example.com`,
        phone: '+8801712345678',
        roleId: ids.role,
        branchIds: [ids.b],
      });
      expect(created.status).toBe(201);
      expect(data(created)).toMatchObject({
        balance: '0.00',
        branches: [{ id: ids.b }],
      });
      const { id } = data(created);
      const renamed = await patch(`directors/${id}`, { title: 'Chairman' });
      expect(data(renamed).title).toBe('Chairman');

      const login = (password: string) =>
        http()
          .post('/api/auth/login')
          .send({ email: `${tag}-new@example.com`, password });
      const chosen = 'Chosen@12345';
      expect(
        (await patch(`directors/${id}`, { password: 'short' })).status,
      ).toBe(400);
      const changed = await patch(`directors/${id}`, { password: chosen });
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
      expect(JSON.stringify(changed.body)).not.toContain(chosen);
      expect((await login(chosen)).status).toBe(200);
      const logged = await prisma.auditLog.findMany({
        where: { entityId: id },
      });
      expect(logged.map((row) => row.action)).toContain('PASSWORD_RESET');
      expect(JSON.stringify(logged)).not.toContain(chosen);
      expect((await del(`directors/${id}`)).status).toBe(204);
      expect((await get(`directors/${id}`)).status).toBe(404);
    });

    it('take a deposit without a method into the branch cash', async () => {
      const created = await deposit({
        paymentMethodId: undefined,
        amount: '10',
      });
      // A shared (all-branch) cash method in the database makes two.
      if (created.status === 400) {
        expect(created.body.message).toMatch(
          /more than one cash payment method/,
        );
        return;
      }
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(data(created).paymentMethod.id).toBe(ids.cashA);
      expect((await del(`deposits/${data(created).id}`)).status).toBe(204);
    });

    it('are added by the super admin only', async () => {
      // Every permission in the catalog does not make up for it.
      const role = await prisma.user.findUniqueOrThrow({
        where: { email: `${tag}-clerk@example.com` },
        select: { roleId: true },
      });
      const wanted = await prisma.permission.findFirstOrThrow({
        where: { name: 'directors:write' },
      });
      const key = { roleId: role.roleId!, permissionId: wanted.id };
      const had = await prisma.rolePermission.findUnique({
        where: { roleId_permissionId: key },
      });
      if (!had) await prisma.rolePermission.create({ data: key });
      const clerk = await prisma.user.findUniqueOrThrow({
        where: { email: `${tag}-clerk@example.com` },
      });
      await app.get(UsersService).invalidateAuthCache(clerk.id);
      const res = await post(
        'directors',
        {
          name: `${tag} Sneaky`,
          title: 'Investor',
          email: `${tag}-sneaky@example.com`,
          phone: '+8801712345679',
          roleId: ids.role,
          branchIds: [ids.b],
        },
        ids.b,
        'clerk',
      );
      expect(res.status, JSON.stringify(res.body)).toBe(403);
      expect(res.body.message).toContain('super admin');
      if (!had) {
        await prisma.rolePermission.delete({
          where: { roleId_permissionId: key },
        });
      }
      await app.get(UsersService).invalidateAuthCache(clerk.id);
    });

    it('are created without a role only when a "Director" role exists', async () => {
      const role = await prisma.role.findFirst({
        where: { name: { equals: 'Director', mode: 'insensitive' } },
      });
      const res = await post('directors', {
        name: `${tag} Roleless`,
        title: 'Investor',
        email: `${tag}-roleless@example.com`,
        branchIds: [ids.b],
      });
      expect(res.status).toBe(role ? 201 : 400);
      if (role)
        expect((await del(`directors/${data(res).id}`)).status).toBe(204);
    });

    it('get and lose a photo', async () => {
      const set = await http()
        .put(`/api/directors/${ids.director}/photo`)
        .set(as('admin'))
        .attach('file', PNG, { filename: 'me.png', contentType: 'image/png' });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(data(set).photoUrl).toEqual(expect.any(String));
      // The nightly cleanup leaves it alone.
      const { photoFileId } = await prisma.user.findUniqueOrThrow({
        where: { id: ids.director },
      });
      await prisma.file.update({
        where: { id: photoFileId! },
        data: { createdAt: new Date(Date.now() - 3 * 86_400_000) },
      });
      expect(await app.get(FilesCleanupJob).unusedFileIds()).not.toContain(
        photoFileId,
      );
      const removed = await http()
        .delete(`/api/directors/${ids.director}/photo`)
        .set(as('admin'));
      expect(removed.status).toBe(200);
      expect(data(removed)).toMatchObject({
        photoUrl: null,
        photoThumbUrl: null,
      });
    });
  });

  describe('cash transfers', () => {
    it('post nothing as a draft and one entry per branch when approved', async () => {
      const before = (await balances(ids.b))({ paymentMethodId: ids.cashB });
      const created = await post('cash-transfers', {
        toBranchId: ids.b,
        fromPaymentMethodId: ids.cashA,
        toPaymentMethodId: ids.cashB,
        amount: '700',
      });
      expect(created.status).toBe(201);
      const { id, number } = data(created);
      expect(number).toMatch(/^CT-\d{6}$/);
      expect((await balances(ids.b))({ paymentMethodId: ids.cashB })).toBe(
        before,
      );
      expect((await get(`cash-transfers/${id}`, {}, 'clerk')).status).toBe(200);

      const both = await Promise.all([
        post(`cash-transfers/${id}/approve`),
        post(`cash-transfers/${id}/approve`),
      ]);
      expect(both.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        200, 400,
      ]);
      const b = await balances(ids.b);
      expect(b({ paymentMethodId: ids.cashB })).toBe('700.00');
      expect(b({ systemKey: 'BRANCH_TRANSFERS' })).toBe('-700.00');
      expect((await balances(ids.a))({ systemKey: 'BRANCH_TRANSFERS' })).toBe(
        '700.00',
      );
      expect((await del(`cash-transfers/${id}`)).status).toBe(400);
    });

    it('can be cancelled or deleted as drafts, never to the same branch', async () => {
      const body = {
        toBranchId: ids.b,
        fromPaymentMethodId: ids.cashA,
        toPaymentMethodId: ids.cashB,
        amount: '10',
      };
      const one = data(await post('cash-transfers', body));
      expect(data(await post(`cash-transfers/${one.id}/cancel`)).status).toBe(
        'CANCELLED',
      );
      const two = data(await post('cash-transfers', body));
      expect((await del(`cash-transfers/${two.id}`)).status).toBe(204);
      expect(
        (await post('cash-transfers', { ...body, toBranchId: ids.a })).status,
      ).toBe(400);
    });
  });
});
