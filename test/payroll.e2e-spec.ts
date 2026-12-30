import { randomBytes } from 'node:crypto';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/bcrypt';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { MailTransportService } from '../src/infrastructure/mail/mail-transport.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { ACTIVE_IDS_CACHE_KEY } from '../src/modules/branches/branches.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Works in two branches of its own, with a worker, a
// manager (both in A) and an outsider who manages B.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const PASSWORD = 'Worker@123456';
const PEOPLE = {
  worker: [],
  manager: [
    'payroll:read',
    'payroll:write',
    'payroll:approve',
    'payroll:pay',
    'payroll:settings',
  ],
  outsider: ['payroll:read', 'payroll:write', 'payroll:pay'],
} as const;
const PERIOD = { from: '2025-06-01', to: '2025-06-30' };
type Who = keyof typeof PEOPLE | 'admin';

describe('Payroll (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const tokens = {} as Record<Who, string>;
  const ids = {
    a: '',
    b: '',
    shift: '',
    otherShift: '',
    lunch: '',
    otherBreak: '',
    department: '',
    worker: '',
    manager: '',
    outsider: '',
  };

  const data = (res: request.Response) => res.body?.data;
  const send = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    who: Who,
    body?: object,
  ) =>
    request(app.getHttpServer())
      [method](`/api/${path}`)
      .set('Authorization', `Bearer ${tokens[who]}`)
      .send(body);
  const ok = async (call: request.Test, status = 200) => {
    const res = await call;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return data(res);
  };
  const login = async (email: string, password: string) =>
    (
      await ok(
        request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ email, password }),
      )
    ).accessToken as string;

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
      const code = `${tag}-${key}`.toUpperCase();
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

    const time = (value: string) => new Date(`1970-01-01T${value}:00Z`);
    const breakTime = async (name: string) =>
      (
        await prisma.breakTime.create({
          data: { name: `${tag} ${name}`, durationMinutes: 30 },
        })
      ).id;
    ids.lunch = await breakTime('Lunch');
    ids.otherBreak = await breakTime('Other');
    const shift = async (name: string) =>
      (
        await prisma.workShift.create({
          data: {
            name: `${tag} ${name}`,
            startTime: time('10:00'),
            endTime: time('18:00'),
            breaks: { create: { breakTimeId: ids.lunch } },
          },
        })
      ).id;
    ids.shift = await shift('Day');
    ids.otherShift = await shift('Other');
    ids.department = (
      await prisma.department.create({
        data: {
          name: `${tag} Department`,
          workShifts: {
            create: [
              { workShiftId: ids.shift },
              { workShiftId: ids.otherShift },
            ],
          },
        },
      })
    ).id;
    const designation = await prisma.designation.create({
      data: { name: `${tag} Title` },
    });
    const status = await prisma.employeeStatus.findFirstOrThrow();
    const password = await hash(PASSWORD);
    for (const who of Object.keys(PEOPLE) as (keyof typeof PEOPLE)[]) {
      const permissions = await prisma.permission.findMany({
        where: { name: { in: [...PEOPLE[who]] } },
      });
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
            employee: {
              create: {
                departmentId: ids.department,
                designationId: designation.id,
                statusId: status.id,
                gender: 'FEMALE',
                joiningDate: new Date(`2020-01-01T00:00:00Z`),
              },
            },
          },
        })
      ).id;
      tokens[who] = await login(`${tag}-${who}@example.com`, PASSWORD);
    }
    tokens.admin = await login(ADMIN.email, ADMIN.password);
  });

  afterAll(async () => {
    const named = { startsWith: tag };
    const own = { branchId: { in: [ids.a, ids.b] } };
    await prisma.payrun.deleteMany({ where: { payslips: { some: own } } });
    await prisma.salaryPayment.deleteMany({ where: own });
    await prisma.journalEntry.deleteMany({
      where: { ...own, reversalOfId: { not: null } },
    });
    await prisma.journalEntry.deleteMany({ where: own });
    await prisma.payComponent.deleteMany({ where: { name: named } });
    await prisma.user.deleteMany({ where: { email: named } });
    await prisma.role.deleteMany({ where: { name: named } });
    await prisma.department.deleteMany({ where: { name: named } });
    await prisma.designation.deleteMany({ where: { name: named } });
    await prisma.workShift.deleteMany({ where: { name: named } });
    await prisma.breakTime.deleteMany({ where: { name: named } });
    await prisma.branch.deleteMany({ where: { id: { in: [ids.a, ids.b] } } });
    await app
      .get<{ del(key: string): Promise<unknown> }>(CACHE_MANAGER)
      .del(ACTIVE_IDS_CACHE_KEY);
    await app.close();
  });

  const runPayroll = (body: object = {}, who: Who = 'manager') =>
    send('post', 'payruns', who, {
      from: PERIOD.from,
      to: PERIOD.to,
      basis: 'DAILY_LOG',
      components: [],
      ...body,
    });
  const slips = async (payrunId: string, who: Who = 'manager') =>
    (await ok(send('get', `payslips?payrunId=${payrunId}`, who))).items;
  /** What an account holds over branch A, debit less credit. */
  const balance = async (systemKey: 'SALARIES' | 'SALARIES_PAYABLE') => {
    const { _sum } = await prisma.journalLine.aggregate({
      where: { branchId: ids.a, account: { systemKey } },
      _sum: { debit: true, credit: true },
    });
    return Number(_sum.debit ?? 0) - Number(_sum.credit ?? 0);
  };

  let cash = '';
  let payrun = '';
  let slip = '';

  beforeAll(async () => {
    // 1 of the 30 days of June 2025 attended, no days off.
    await prisma.employee.update({
      where: { userId: ids.worker },
      data: { salary: 30000 },
    });
    await prisma.attendanceDay.create({
      data: {
        employeeId: ids.worker,
        date: new Date('2025-06-02'),
        branchId: ids.a,
        scheduledMinutes: 480,
        behavior: 'REGULAR',
        sessions: {
          create: {
            inAt: new Date('2025-06-02T04:00:00Z'),
            outAt: new Date('2025-06-02T12:00:00Z'),
          },
        },
      },
    });
    cash = (
      await prisma.paymentMethod.findFirstOrThrow({
        where: {
          type: 'CASH',
          isActive: true,
          directorId: null,
          branches: { none: {} },
        },
      })
    ).id;
  });

  it('keeps allowances and deductions with their values', async () => {
    const add = (name: string, kind: string) =>
      send('post', 'pay-components', 'manager', {
        name: `${tag} ${name}`,
        kind,
      });
    await ok(send('get', 'pay-components', 'worker'), 403);
    const bonus = await ok(add('Bonus', 'ALLOWANCE'), 201);
    const tax = await ok(add('Tax', 'STATUTORY'), 201);
    expect(bonus.amount).toBeNull();
    await ok(add('Tax', 'STATUTORY'), 409);

    const gross = (componentId: string) =>
      runPayroll({
        components: [{ componentId, amount: '10', base: 'PERCENT_GROSS' }],
      });
    await ok(gross(bonus.id), 400);

    // The values are shared by every payrun: put back what was there.
    type Value = { componentId: string; amount: string | null; base?: string };
    type Component = { id: string; amount: string | null; base?: string };
    const list = (await ok(send('get', 'pay-components', 'manager'))) as {
      items: Component[];
    };
    const before = list.items.map(({ id, amount, base }) => ({
      componentId: id,
      amount,
      base,
    }));
    const save = async (values: Value[]) => {
      const { items } = (await ok(
        send('put', 'pay-components/values', 'manager', { values }),
      )) as { items: Component[] };
      return items.find((row) => row.id === tax.id)!.amount;
    };
    const others = before.filter((v) => v.componentId !== tax.id);
    expect(await save([...others, { componentId: tax.id, amount: '0' }])).toBe(
      '0.00',
    );
    expect(await save([...others, { componentId: tax.id, amount: null }])).toBe(
      null,
    );
    const draft = await ok(gross(tax.id), 201);
    const [made] = await slips(draft.id);
    expect(made).toMatchObject({
      earnings: '1000.00',
      deductions: '100.00',
      netSalary: '900.00',
    });
    await ok(send('delete', `payruns/${draft.id}`, 'manager'), 204);
  });

  it('makes a draft, and says who got no payslip', async () => {
    await ok(runPayroll({}, 'worker'), 403);
    await ok(runPayroll({ to: undefined }), 400);
    await ok(runPayroll({ employeeIds: [ids.outsider] }), 400);
    const [one, two] = await Promise.all([runPayroll(), runPayroll()]);
    expect([one.status, two.status].sort((a, b) => a - b)).toEqual([201, 400]);
    const made = data(one.status === 201 ? one : two);
    payrun = made.id;
    expect(made).toMatchObject({
      name: 'Payroll June 2025',
      status: 'DRAFT',
      payslips: 1,
      totalNet: '1000.00',
      skipped: [{ id: ids.manager, reason: 'NO_SALARY' }],
    });
    const [row] = await slips(payrun);
    slip = row.id;
    expect(row).toMatchObject({
      status: 'DRAFT',
      basicSalary: '30000.00',
      work: { attendedDays: 1, absentDays: 29 },
    });
  });

  it('is hidden from other branches, and from staff until approved', async () => {
    await ok(send('get', `payruns/${payrun}`, 'outsider'), 404);
    await ok(send('delete', `payruns/${payrun}`, 'outsider'), 404);
    await ok(send('get', `payslips/${slip}`, 'outsider'), 404);
    expect(await slips(payrun, 'outsider')).toEqual([]);
    await ok(send('get', `payslips/${slip}`, 'worker'), 404);
    await ok(send('get', `payslips/${slip}`, 'admin'));
    await ok(send('get', 'payslips', 'worker'), 403);
  });

  it('takes lines by hand while a draft, not for yourself', async () => {
    const lines = (body: object[], status = 200) =>
      ok(
        send('put', `payslips/${slip}/lines`, 'manager', { lines: body }),
        status,
      );
    const bonus = { type: 'EARNING', label: 'Eid bonus', amount: '500.50' };
    expect((await lines([bonus, bonus])).netSalary).toBe('2001.00');
    expect((await lines([bonus])).netSalary).toBe('1500.50');
    await lines([{ ...bonus, type: 'BASIC' }], 400);

    await prisma.employee.update({
      where: { userId: ids.manager },
      data: { salary: 1000 },
    });
    const own = await ok(
      runPayroll({ employeeIds: [ids.manager], basis: 'NONE' }),
      201,
    );
    const [mine] = await slips(own.id);
    await ok(
      send('put', `payslips/${mine.id}/lines`, 'manager', { lines: [bonus] }),
      403,
    );
    await ok(send('delete', `payruns/${own.id}`, 'manager'), 204);
  });

  it('approval posts the cost and shows the payslip', async () => {
    const pay = { payrunId: payrun, paymentMethodId: cash };
    await ok(send('post', 'payslips/pay', 'manager', pay), 409);
    await ok(
      send('post', 'payslips/send', 'manager', { payrunId: payrun }),
      409,
    );
    await ok(send('post', `payruns/${payrun}/approve`, 'outsider'), 403);
    await ok(send('post', `payruns/${payrun}/approve`, 'manager'));
    await ok(send('post', `payruns/${payrun}/approve`, 'manager'), 409);
    expect(await balance('SALARIES')).toBe(1500.5);
    expect(await balance('SALARIES_PAYABLE')).toBe(-1500.5);
    const entry = await prisma.journalEntry.findFirstOrThrow({
      where: { sourceId: payrun },
    });
    expect(entry.date).toEqual(new Date(PERIOD.to));

    const own = await ok(send('get', 'payslips/me?year=2025', 'worker'));
    expect(own.items).toMatchObject([{ id: slip, status: 'APPROVED' }]);
    const file = await send('get', `payslips/${slip}/download`, 'worker');
    expect(file.headers['content-type']).toBe('application/pdf');
    await vi.waitFor(async () =>
      expect(
        await prisma.notification.count({
          where: { userId: ids.worker, type: 'payroll.payslip' },
        }),
      ).toBe(1),
    );
    await ok(
      send('put', `payslips/${slip}/lines`, 'manager', { lines: [] }),
      409,
    );
    await ok(send('delete', `payruns/${payrun}`, 'manager'), 409);
  });

  it('emails each payslip once per payrun', async () => {
    const mail = vi
      .spyOn(app.get(MailTransportService), 'send')
      .mockResolvedValue('console');
    const all = () =>
      send('post', 'payslips/send', 'manager', { payrunId: payrun });
    expect(await ok(all())).toEqual({ queued: 1 });
    await vi.waitFor(
      async () =>
        expect(
          (await ok(send('get', `payslips/${slip}`, 'manager'))).sentAt,
        ).not.toBeNull(),
      { timeout: 10_000, interval: 100 },
    );
    const sent = mail.mock.calls.filter(
      ([to]) => to === `${tag}-worker@example.com`,
    );
    expect(sent).toHaveLength(1);
    expect(sent[0][1].text).not.toContain('1500');
    expect(sent[0][2]?.[0].filename).toMatch(/^payslip-EMP-.*\.pdf$/);
    await ok(all(), 409);
    mail.mockRestore();
  });

  it('is paid once, voided, reopened and deleted', async () => {
    const pay = (who: Who = 'manager') =>
      send('post', 'payslips/pay', who, {
        payslipIds: [slip],
        paymentMethodId: cash,
      });
    await ok(pay('outsider'), 404);
    const results = await Promise.all([pay(), pay()]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const [payment] = data(results.find((r) => r.status === 200)!).items;
    expect(payment).toMatchObject({ amount: '1500.50', payslips: 1 });
    expect(await balance('SALARIES_PAYABLE')).toBe(0);
    expect(
      (await ok(send('get', `payruns/${payrun}`, 'manager'))).paidPayslips,
    ).toBe(1);
    const paid = await ok(
      send('get', `payslips?status=PAID&payrunId=${payrun}`, 'manager'),
    );
    expect(paid.items).toHaveLength(1);

    const reopen = () => send('post', `payruns/${payrun}/reopen`, 'manager');
    const voidIt = (who: Who = 'manager') =>
      send('post', `salary-payments/${payment.id}/void`, who);
    await ok(reopen(), 409);
    await ok(voidIt('outsider'), 404);
    await ok(voidIt(), 204);
    await ok(voidIt(), 409);
    expect(await balance('SALARIES_PAYABLE')).toBe(-1500.5);

    expect(await ok(reopen())).toMatchObject({
      status: 'DRAFT',
      approvedBy: null,
    });
    expect(await balance('SALARIES')).toBe(0);
    expect(await balance('SALARIES_PAYABLE')).toBe(0);
    await ok(send('post', `payruns/${payrun}/approve`, 'manager'));
    expect(await balance('SALARIES')).toBe(1500.5);
    await ok(reopen());
    expect(await balance('SALARIES')).toBe(0);
    await ok(send('delete', `payruns/${payrun}`, 'manager'), 204);
  });

  it('uses the salary of the period, not a later raise', async () => {
    await prisma.employeeJobHistory.createMany({
      data: [
        { amount: 15000, startDate: '2025-01-01', endDate: '2025-06-30' },
        { amount: 30000, startDate: '2025-07-01', endDate: null },
      ].map((row) => ({
        ...row,
        employeeId: ids.worker,
        type: 'SALARY' as const,
        startDate: new Date(row.startDate),
        endDate: row.endDate && new Date(row.endDate),
      })),
    });
    const draft = await ok(
      runPayroll({ employeeIds: [ids.worker], basis: 'NONE' }),
      201,
    );
    expect(draft.totalNet).toBe('15000.00');
  });

  it('pays by the rules of the shift, and more for a holiday worked', async () => {
    const holiday = await prisma.holiday.create({
      data: {
        name: `${tag} Feast`,
        startDate: new Date('2025-08-10'),
        endDate: new Date('2025-08-10'),
        payMultiplier: 2,
        departments: { connect: { id: ids.department } },
      },
    });
    await prisma.workShift.update({
      where: { id: ids.shift },
      data: { graceMinutes: 15, halfDayHours: 4, fullDayHours: 7.5 },
    });
    const work = (date: string, from: string, to: string) =>
      prisma.attendanceDay.create({
        data: {
          employeeId: ids.worker,
          date: new Date(date),
          branchId: ids.a,
          workShiftId: ids.shift,
          scheduledMinutes: 480,
          behavior: 'REGULAR',
          sessions: {
            create: {
              inAt: new Date(`${date}T${from}:00+06:00`),
              outAt: new Date(`${date}T${to}:00+06:00`),
            },
          },
        },
      });
    // A whole day (10 minutes late), a half day, and the holiday.
    await work('2025-08-05', '10:10', '18:00');
    await work('2025-08-06', '10:00', '15:00');
    await work('2025-08-10', '10:00', '18:00');
    const draft = await ok(
      runPayroll({ from: '2025-08-01', to: '2025-08-31' }),
      201,
    );
    const [row] = await slips(draft.id);
    const detail = await ok(send('get', `payslips/${row.id}`, 'manager'));
    // 30000 over 31 days is 967.74 a day: 1 day, half a day and the paid
    // holiday, then the holiday's hours once more.
    expect(detail).toMatchObject({
      earnings: '3387.09',
      items: [
        { type: 'BASIC', amount: '2419.35' },
        { type: 'EARNING', label: 'Holiday work', amount: '967.74' },
      ],
      work: { attendedDays: 3, holidayMinutes: 480 },
    });
    await ok(send('delete', `payruns/${draft.id}`, 'manager'), 204);
    await prisma.holiday.delete({ where: { id: holiday.id } });
  });

  it('pays more for a day off worked, once when it is a holiday', async () => {
    // Fridays off, and the 5th of September 2025 is one.
    await prisma.employeeDaysOff.create({
      data: {
        employeeId: ids.worker,
        startDate: new Date('2025-09-01'),
        weekendDays: ['FRIDAY'],
      },
    });
    await prisma.attendanceDay.create({
      data: {
        employeeId: ids.worker,
        date: new Date('2025-09-05'),
        branchId: ids.a,
        workShiftId: ids.shift,
        scheduledMinutes: 0,
        behavior: 'REGULAR',
        sessions: {
          create: {
            inAt: new Date('2025-09-05T10:00:00+06:00'),
            outAt: new Date('2025-09-05T18:00:00+06:00'),
          },
        },
      },
    });
    const paid = async () => {
      const draft = await ok(
        runPayroll({ from: '2025-09-01', to: '2025-09-30' }),
        201,
      );
      const [row] = await slips(draft.id);
      const detail = await ok(send('get', `payslips/${row.id}`, 'manager'));
      await ok(send('delete', `payruns/${draft.id}`, 'manager'), 204);
      return detail;
    };
    // Four Fridays of 1000 each, and the one worked once more.
    expect(await paid()).toMatchObject({
      earnings: '5000.00',
      items: [
        { type: 'BASIC', amount: '4000.00' },
        { type: 'EARNING', label: 'Day off work', amount: '1000.00' },
      ],
      work: { attendedDays: 1, dayOffMinutes: 480, holidayMinutes: 0 },
    });
    const holiday = await prisma.holiday.create({
      data: {
        name: `${tag} Friday feast`,
        startDate: new Date('2025-09-05'),
        endDate: new Date('2025-09-05'),
        payMultiplier: 3,
        departments: { connect: { id: ids.department } },
      },
    });
    expect(await paid()).toMatchObject({
      earnings: '6000.00',
      items: [{ type: 'BASIC' }, { label: 'Holiday work', amount: '2000.00' }],
      work: { dayOffMinutes: 0, holidayMinutes: 480 },
    });
    await prisma.holiday.delete({ where: { id: holiday.id } });
    await prisma.employeeDaysOff.deleteMany({
      where: { employeeId: ids.worker },
    });
  });

  it('shows what a plain payrun would do', async () => {
    expect(await ok(send('get', 'payruns/defaults', 'manager'))).toMatchObject({
      basis: 'HOURLY',
      employees: 2,
    });
  });
});
