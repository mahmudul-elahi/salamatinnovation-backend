import { randomBytes } from 'node:crypto';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/bcrypt';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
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
    'leave:read',
    'leave:write',
    'leave:review',
    'leave:manage',
    'attendance:read',
    'attendance:write',
    'holidays:write',
    'events:read',
    'events:write',
    'announcements:read',
    'announcements:write',
    'assets:read',
    'assets:write',
  ],
  outsider: ['leave:read', 'leave:review'],
} as const;
type Who = keyof typeof PEOPLE | 'admin';

describe('Leave, communications and assets (e2e)', () => {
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

  /** A date that many days ago at the branch. */
  const day = (ago: number) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(
      new Date(Date.now() - ago * 86_400_000),
    );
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
    await prisma.asset.deleteMany({ where: { category: { name: named } } });
    await prisma.assetCategory.deleteMany({ where: { name: named } });
    await prisma.holiday.deleteMany({ where: { name: named } });
    await prisma.companyEvent.deleteMany({ where: { title: named } });
    await prisma.announcement.deleteMany({ where: { title: named } });
    await prisma.user.deleteMany({ where: { email: named } });
    await prisma.leaveType.deleteMany({ where: { name: named } });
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

  const notified = (who: keyof typeof PEOPLE, type: string) =>
    prisma.notification.count({ where: { userId: ids[who], type } });
  const upload = async (path: string, who: Who) => {
    const image = await sharp({
      create: { width: 20, height: 20, channels: 3, background: '#888' },
    })
      .png()
      .toBuffer();
    return ok(
      request(app.getHttpServer())
        .post(`/api/${path}`)
        .set('Authorization', `Bearer ${tokens[who]}`)
        .attach('file', image, 'note.png'),
      201,
    );
  };

  describe('leave', () => {
    let casual = '';
    let unpaid = '';
    let free: string[] = [];
    const allowance = async (who: Who = 'worker') =>
      (await ok(send('get', 'leave/me/allowances', who))).items.find(
        (a: { leaveType: { id: string } }) => a.leaveType.id === casual,
      );
    const ask = (body: object, who: Who = 'worker') =>
      send('post', 'leave-requests', who, {
        leaveTypeId: casual,
        duration: 'SINGLE_DAY',
        ...body,
      });
    const review = (id: string, status: string, who: Who = 'manager') =>
      send('patch', `leave-requests/${id}/status`, who, { status });

    beforeAll(async () => {
      // Days around today, in this year, that are no holiday.
      const holidays = await ok(
        send('get', `holidays/calendar?from=${day(8)}&to=${day(-8)}`, 'worker'),
      );
      free = [-4, -3, -2, 2, 3, 4, 5, 6, -5, -6]
        .map(day)
        .filter(
          (d) =>
            d.slice(0, 4) === day(0).slice(0, 4) &&
            !holidays.some(
              (h: { startDate: string; endDate: string }) =>
                h.startDate <= d && h.endDate >= d,
            ),
        );
    });

    it('types are managed with leave:manage', async () => {
      const type = { name: `${tag} Casual`, isPaid: true, days: 2 };
      await ok(send('post', 'leave-types', 'worker', type), 403);
      casual = (
        await ok(
          send('post', 'leave-types', 'manager', {
            ...type,
            accrual: 'YEARLY',
          }),
          201,
        )
      ).id;
      unpaid = (
        await ok(
          send('post', 'leave-types', 'manager', {
            name: `${tag} Unpaid`,
            isPaid: false,
            days: 0,
          }),
          201,
        )
      ).id;
    });

    it('is granted once, however often the job runs', async () => {
      const first = await ok(send('post', 'leave/grant', 'manager'));
      expect(first.granted).toBeGreaterThan(0);
      expect(await ok(send('post', 'leave/grant', 'manager'))).toEqual({
        granted: 0,
        carried: 0,
      });
      expect(await allowance()).toMatchObject({ earned: 2, available: 2 });
    });

    it('goes from asked to approved, and lowers the balance', async () => {
      const request = await ok(
        ask({ startDate: free[0], note: 'Wedding' }),
        201,
      );
      expect(request).toMatchObject({ days: 1, status: 'PENDING' });
      expect(await allowance()).toMatchObject({ pending: 1, available: 1 });
      await ok(ask({ startDate: free[0], duration: 'HALF_DAY' }), 409);

      const withFile = await upload(
        `leave-requests/${request.id}/attachments`,
        'worker',
      );
      expect(withFile.attachments[0].fileName).toBe('note.png');

      await ok(review(request.id, 'APPROVED', 'worker'), 403);
      await ok(review(request.id, 'APPROVED', 'outsider'), 404);
      await ok(review(request.id, 'APPROVED'));
      expect(await allowance()).toMatchObject({ used: 1, available: 1 });
      await vi.waitFor(async () =>
        expect(await notified('worker', 'leave.reviewed')).toBe(1),
      );
      await ok(send('delete', `leave-requests/${request.id}`, 'worker'), 409);

      const month = free[0].slice(0, 7);
      const calendar = await ok(
        send('get', `attendance/me/calendar?month=${month}`, 'worker'),
      );
      expect(
        calendar.days.find((d: { date: string }) => d.date === free[0]),
      ).toMatchObject({ code: 'LV', label: `${tag} Casual` });
      const summary = await ok(
        send(
          'get',
          `employees/${ids.worker}/leave-summary?month=${month}`,
          'manager',
        ),
      );
      expect(summary.counts.approved).toBe(1);

      await ok(review(request.id, 'REJECTED'));
      expect(await allowance()).toMatchObject({ used: 0, available: 2 });
    });

    it('cannot go over the balance, unless it is adjusted', async () => {
      const path = `employees/${ids.worker}/leave-allowances/${casual}`;
      await ok(send('put', path, 'manager', { days: -2, note: 'Test' }));
      await ok(ask({ startDate: free[1] }), 409);
      await ok(ask({ startDate: free[1], leaveTypeId: unpaid }), 201);
      await ok(send('put', path, 'manager', { days: 0 }));
      expect(await allowance()).toMatchObject({ adjusted: 0, available: 2 });
      await ok(
        send(
          'put',
          `employees/${ids.manager}/leave-allowances/${casual}`,
          'manager',
          { days: 50 },
        ),
        403,
      );
    });

    it('carries over what was left last year, worked out again each run', async () => {
      const lastYear = Number(day(0).slice(0, 4)) - 1;
      const key = { employeeId: ids.worker, leaveTypeId: casual };
      await prisma.leaveGrant.create({
        data: {
          ...key,
          kind: 'ACCRUAL',
          days: 5,
          periodStart: new Date(`${lastYear}-01-01`),
        },
      });
      await ok(
        send('patch', `leave-types/${casual}`, 'manager', {
          carryForward: true,
        }),
      );
      const carried = async () => {
        await ok(send('post', 'leave/grant', 'manager'));
        return (await allowance()).carriedForward;
      };
      expect(await carried()).toBe(5);
      const date = new Date(`${lastYear}-03-03`);
      const taken = await prisma.leaveRequest.create({
        data: {
          ...key,
          duration: 'SINGLE_DAY',
          startDate: date,
          endDate: date,
          days: 1,
          status: 'APPROVED',
        },
      });
      expect(await carried()).toBe(4);
      await prisma.leaveRequest.delete({ where: { id: taken.id } });
      expect(await carried()).toBe(5);
    });

    it('checks hours and dates', async () => {
      const hours = { duration: 'HOURS', startDate: free[2] };
      await ok(ask({ ...hours, startTime: '12:00', endTime: '10:00' }), 400);
      const saved = await ok(
        ask({ ...hours, startTime: '10:00', endTime: '12:00' }),
        201,
      );
      expect(saved.days).toBe(0.5);
      await ok(ask({ startDate: '2019-12-31' }), 400);
      await ok(ask({ startDate: free[3], duration: 'MULTI_DAY' }), 400);
      const cancelled = await ok(
        send('post', `leave-requests/${saved.id}/cancel`, 'worker'),
      );
      expect(cancelled.status).toBe('CANCELLED');
      await ok(
        send('post', `leave-requests/${saved.id}/cancel`, 'worker'),
        409,
      );
    });

    it('is asked for others only with leave:write', async () => {
      const body = { startDate: free[2], employeeId: ids.manager };
      await ok(ask(body), 403);
      const own = await ok(ask({ startDate: free[2] }, 'manager'), 201);
      await ok(review(own.id, 'APPROVED'), 403);
      await ok(send('get', `leave-requests/${own.id}`, 'worker'), 404);
      // Full access finds, decides and deletes everyone's (DATA-HR-7).
      const one = `leave-requests/${own.id}`;
      expect(await ok(send('get', one, 'admin'))).toMatchObject({ id: own.id });
      const decide = (status: string) =>
        send('patch', `${one}/status`, 'admin', { status });
      await ok(decide('REJECTED'));
      await ok(decide('PENDING'));
      await ok(send('delete', one, 'admin'), 204);
      await ok(send('get', one, 'manager'), 404);
    });
  });

  describe('holidays', () => {
    it('are left out of leave, per department, and repeat', async () => {
      await ok(send('post', 'holidays', 'worker', {}), 403);
      const holiday = await ok(
        send('post', 'holidays', 'manager', {
          name: `${tag} Feast`,
          startDate: '2021-07-06',
          endDate: '2021-07-07',
          repeatsYearly: true,
          departmentIds: [ids.department],
        }),
        201,
      );
      expect(holiday.payMultiplier).toBe('2');
      const rate = (payMultiplier: string) =>
        send('patch', `holidays/${holiday.id}`, 'manager', { payMultiplier });
      expect((await ok(rate('1.5'))).payMultiplier).toBe('1.5');
      await ok(rate('0.5'), 400);
      await ok(rate('2'));
      const calendar = await ok(
        send(
          'get',
          'holidays/calendar?from=2031-07-01&to=2031-07-31',
          'worker',
        ),
      );
      expect(calendar).toMatchObject([
        { id: holiday.id, startDate: '2031-07-06', endDate: '2031-07-07' },
      ]);
      const types = await ok(send('get', 'leave-types', 'worker'));
      const unpaid = types.items.find(
        (t: { name: string }) => t.name === `${tag} Unpaid`,
      );
      const request = (startDate: string, endDate: string) =>
        send('post', 'leave-requests', 'worker', {
          leaveTypeId: unpaid.id,
          duration: 'MULTI_DAY',
          startDate,
          endDate,
        });
      await ok(request('2031-07-06', '2031-07-07'), 400);
      const saved = await ok(request('2031-07-05', '2031-07-08'), 201);
      expect(saved.days).toBe(2);
    });

    it('count next to the days off of the person asking', async () => {
      const types = await ok(send('get', 'leave-types', 'worker'));
      const { id: leaveTypeId } = types.items.find(
        (t: { name: string }) => t.name === `${tag} Unpaid`,
      );
      await prisma.employeeDaysOff.create({
        data: {
          employeeId: ids.worker,
          startDate: new Date('2031-08-01'),
          weekendDays: ['MONDAY'],
        },
      });
      const request = (startDate: string, endDate: string) =>
        send('post', 'leave-requests', 'worker', {
          leaveTypeId,
          duration: 'MULTI_DAY',
          startDate,
          endDate,
        });
      // 4 August 2031 is a Monday.
      await ok(request('2031-08-04', '2031-08-04'), 400);
      const saved = await ok(request('2031-08-03', '2031-08-05'), 201);
      expect(saved.days).toBe(2);
      await prisma.employeeDaysOff.deleteMany({
        where: { employeeId: ids.worker },
      });
    });

    it('can be overruled for one person by a mark', async () => {
      const path = `attendance/marks/${ids.worker}/2031-07-06`;
      await ok(send('put', path, 'worker', { code: 'ABSENT' }), 403);
      const code = async () =>
        (
          await ok(
            send('get', 'attendance/me/calendar?month=2031-07', 'worker'),
          )
        ).days[5].code;
      expect(await code()).toBe('H');
      await ok(send('put', path, 'manager', { code: 'DAY_OFF' }), 204);
      expect(await code()).toBe('OFF');
      await ok(send('delete', path, 'manager'), 204);
      expect(await code()).toBe('H');
    });
  });

  describe('events and announcements', () => {
    it('an event tells its audience and fills up', async () => {
      const draft = await ok(
        send('post', 'events', 'manager', {
          title: `${tag} Training`,
          startsAt: new Date(Date.now() + 86_400_000).toISOString(),
          endsAt: new Date(Date.now() + 90_000_000).toISOString(),
          capacity: 1,
          state: 'DRAFT',
          employeeIds: [ids.worker, ids.manager],
        }),
        201,
      );
      const rsvp = (who: Who) => send('put', `events/${draft.id}/rsvp`, who);
      await ok(rsvp('worker'), 404);
      const publish = () =>
        ok(
          send('patch', `events/${draft.id}`, 'manager', {
            state: 'PUBLISHED',
          }),
        );
      await publish();
      await publish();
      expect(await notified('worker', 'events.published')).toBe(1);
      expect(await notified('outsider', 'events.published')).toBe(0);

      await ok(rsvp('outsider'), 404);
      const results = await Promise.all([rsvp('worker'), rsvp('manager')]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      const event = await ok(send('get', `events/${draft.id}`, 'manager'));
      expect(event).toMatchObject({ status: 'LIVE', goingCount: 1 });
      await ok(send('get', 'events', 'worker'), 403);
    });

    it('an event has meals, a waiting list and a code at the door', async () => {
      const event = await ok(
        send('post', 'events', 'manager', {
          title: `${tag} Dinner`,
          startsAt: new Date(Date.now() + 86_400_000).toISOString(),
          endsAt: new Date(Date.now() + 90_000_000).toISOString(),
          capacity: 1,
          mealOptions: ['Chicken', 'Vegetarian'],
          employeeIds: [ids.worker, ids.manager],
        }),
        201,
      );
      const path = `events/${event.id}`;
      const rsvp = (who: Who, body?: object) =>
        send('put', `${path}/rsvp`, who, body);

      await ok(rsvp('worker', { mealChoice: 'Fish' }), 400);
      expect(await ok(rsvp('worker', { mealChoice: 'Chicken' }))).toMatchObject(
        { going: true, mealChoice: 'Chicken', waitingPosition: null },
      );
      // Again changes the meal, and takes no second place.
      expect(
        await ok(rsvp('worker', { mealChoice: 'Vegetarian' })),
      ).toMatchObject({ mealChoice: 'Vegetarian', goingCount: 1 });

      const full = await rsvp('manager');
      expect(full.status).toBe(409);
      expect(full.body.code).toBe('EVENT_FULL');
      expect(
        await ok(rsvp('manager', { joinWaitingList: true })),
      ).toMatchObject({ going: false, waitingPosition: 1, waitingCount: 1 });
      expect(await ok(send('get', path, 'manager'))).toMatchObject({
        goingCount: 1,
        attendees: [{ id: ids.worker, mealChoice: 'Vegetarian' }],
        waitingList: [{ id: ids.manager }],
      });

      // The place that comes free goes to the first in line, who is told.
      expect(await ok(send('delete', `${path}/rsvp`, 'worker'))).toMatchObject({
        going: false,
        goingCount: 1,
        waitingCount: 0,
      });
      expect(await notified('manager', 'events.place')).toBe(1);
      // So does a place that is added.
      await ok(
        rsvp('worker', { joinWaitingList: true, mealChoice: 'Chicken' }),
      );
      const wider = await ok(
        send('patch', path, 'manager', {
          capacity: 2,
          mealOptions: ['Vegetarian'],
        }),
      );
      expect(wider).toMatchObject({ goingCount: 2, waitingCount: 0 });
      expect(await notified('worker', 'events.place')).toBe(1);
      expect(
        wider.attendees.map((a: { mealChoice: string }) => a.mealChoice),
      ).toEqual([null, null]);

      await ok(send('get', `${path}/check-in-code`, 'worker'), 403);
      const { code } = await ok(
        send('get', `${path}/check-in-code`, 'manager'),
      );
      const checkIn = (value: string, who: Who = 'worker') =>
        send('post', 'events/check-in', who, { code: value });
      expect((await checkIn(`${event.id}.nope`)).body.code).toBe(
        'INVALID_CODE',
      );
      expect((await checkIn(code)).body.code).toBe('CHECK_IN_CLOSED');
      await prisma.companyEvent.update({
        where: { id: event.id },
        data: { startsAt: new Date(Date.now() + 60 * 60_000) },
      });
      await ok(checkIn(code, 'outsider'), 404);
      const first = await ok(checkIn(code));
      expect(first.checkedInAt).toBeTruthy();
      expect((await ok(checkIn(code))).checkedInAt).toBe(first.checkedInAt);
    });

    it('an announcement goes out on its day and is confirmed', async () => {
      const post = (body: object) =>
        ok(
          send('post', 'announcements', 'manager', {
            title: `${tag} News`,
            departmentIds: [ids.department],
            acknowledgementRequired: true,
            ...body,
          }),
          201,
        );
      const later = await post({ publishDate: day(-3) });
      expect(later.status).toBe('SCHEDULED');
      expect(await notified('worker', 'announcements.published')).toBe(0);
      await ok(
        send('post', `announcements/${later.id}/acknowledge`, 'worker'),
        404,
      );

      const { id } = await post({});
      expect(await notified('worker', 'announcements.published')).toBe(1);
      await upload(`announcements/${id}/attachments`, 'manager');
      const remind = (who: Who = 'manager') =>
        send('post', `announcements/${id}/remind`, who);
      await ok(remind('worker'), 403);
      const acknowledge = () =>
        ok(send('post', `announcements/${id}/acknowledge`, 'worker'), 204);
      await acknowledge();
      await acknowledge();
      const own = await ok(send('get', 'announcements/me', 'worker'));
      expect(own.items.find((a: { id: string }) => a.id === id)).toMatchObject({
        acknowledged: true,
        attachments: [{ fileName: 'note.png' }],
      });
      const full = await ok(send('get', `announcements/${id}`, 'manager'));
      expect(full.acknowledgedBy).toMatchObject([{ id: ids.worker }]);
      expect(full).toMatchObject({ audienceCount: 3, remindedAt: null });

      // Only those who have not confirmed, once an hour.
      expect(await ok(remind())).toEqual({ reminded: 2 });
      expect(await notified('worker', 'announcements.reminder')).toBe(0);
      expect(await notified('manager', 'announcements.reminder')).toBe(1);
      const again = await remind();
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('REMINDED_RECENTLY');
      await ok(
        send('patch', `announcements/${id}`, 'manager', {
          expiryDate: '2020-01-01',
        }),
        400,
      );
      await ok(send('delete', `announcements/${id}`, 'manager'), 204);
    });
  });

  describe('assets', () => {
    it('are assigned, handed on, returned, repaired and retired', async () => {
      const category = await ok(
        send('post', 'asset-categories', 'manager', {
          name: `${tag} Laptops`,
          prefix: `${tag.slice(3)}-`,
          lifespanMonths: 36,
        }),
        201,
      );
      const asset = await ok(
        send('post', 'assets', 'manager', {
          categoryId: category.id,
          name: 'ThinkPad',
          purchaseCost: '36000',
        }),
        201,
      );
      expect(asset).toMatchObject({
        code: `${tag.slice(3).toUpperCase()}-0001`,
        status: 'AVAILABLE',
        currentValue: '36000.00',
      });
      const move = (action: string, body: object = {}, status = 200) =>
        ok(
          send('post', `assets/${asset.id}/${action}`, 'manager', body),
          status,
        );
      await move('return', { condition: 'GOOD' }, 409);
      await move('assign', { employeeId: ids.worker });
      const own = await ok(send('get', 'assets/me', 'worker'));
      expect(own.items).toMatchObject([{ id: asset.id }]);
      expect(own.items[0]).not.toHaveProperty('purchaseCost');
      await move('retire', {}, 409);
      await move('assign', { employeeId: ids.manager });
      expect(
        await move('return', { condition: 'DAMAGED', note: 'Screen' }),
      ).toMatchObject({ status: 'MAINTENANCE', holder: null });
      await move('repair', { cost: '1500' });
      expect(await move('retire')).toMatchObject({
        status: 'RETIRED',
        currentValue: '0.00',
      });
      const history = await ok(
        send('get', `assets/${asset.id}/history`, 'manager'),
      );
      expect(
        history.items.map((m: { action: string }) => m.action).reverse(),
      ).toEqual([
        'PURCHASED',
        'ASSIGNED',
        'RETURNED',
        'ASSIGNED',
        'RETURNED',
        'REPAIRED',
        'RETIRED',
      ]);
      await ok(send('delete', `assets/${asset.id}`, 'manager'), 409);
      await ok(send('get', 'assets', 'worker'), 403);
    });
  });
});
