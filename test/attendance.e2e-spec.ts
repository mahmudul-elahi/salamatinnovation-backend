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
    'attendance:read',
    'attendance:write',
    'attendance:delete',
    'attendance:review',
    'attendance:export',
  ],
  outsider: ['attendance:read', 'attendance:write', 'attendance:review'],
} as const;
type Who = keyof typeof PEOPLE | 'admin';

describe('Attendance (e2e)', () => {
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
  const utc = (date: string, time: string) =>
    new Date(`${date}T${time}:00+06:00`).toISOString();
  const data = (res: request.Response) => res.body?.data;
  const send = (
    method: 'get' | 'post' | 'patch' | 'delete',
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
  const hr = (body: object) => ok(send('patch', 'settings/hr', 'admin', body));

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
                joiningDate: new Date(`${day(20)}T00:00:00Z`),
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
    await hr({ ipRule: 'NONE', allowedIps: [], geofences: [] });
    const named = { startsWith: tag };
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

  describe('punching', () => {
    it('asks which shift when the department has several', async () => {
      const today = await ok(send('get', 'attendance/me/today', 'worker'));
      expect(today).toMatchObject({
        punchedIn: false,
        date: day(0),
        timeZone: 'Asia/Dhaka',
        geo: { provider: 'none', apiKey: null },
      });
      expect(today.workShifts).toHaveLength(2);
      await ok(send('post', 'attendance/me/punch-in', 'worker', {}), 400);
      await ok(
        send('post', 'attendance/me/punch-in', 'worker', {
          workShiftId: ids.a,
        }),
        400,
      );
    });

    it('is for employees only', async () => {
      await ok(send('get', 'attendance/me/today', 'admin'), 404);
    });

    it('punches in once, with a selfie and a place', async () => {
      await hr({
        geofences: [
          {
            branchId: ids.a,
            latitude: 23.7925,
            longitude: 90.4078,
            radiusMeters: 100,
          },
        ],
      });
      const selfie = await sharp({
        create: { width: 20, height: 20, channels: 3, background: '#888' },
      })
        .jpeg()
        .toBuffer();
      const punch = () =>
        request(app.getHttpServer())
          .post('/api/attendance/me/punch-in')
          .set('Authorization', `Bearer ${tokens.worker}`)
          .field('workShiftId', ids.shift)
          .field('workFromHome', 'false')
          .field('latitude', '23.7926')
          .field('longitude', '90.4078')
          .field('address', 'Gulshan 2')
          .field('note', '')
          .attach('selfie', selfie, 'me.jpg');
      const results = await Promise.all([punch(), punch()]);
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        200, 409,
      ]);
      const today = await ok(send('get', 'attendance/me/today', 'worker'));
      expect(today).toMatchObject({
        punchedIn: true,
        status: 'APPROVED',
        workShift: { id: ids.shift },
        breakOptions: [{ id: ids.lunch }],
      });
      expect(JSON.stringify(today)).not.toContain('elfie');
      // The refused punch left no file behind.
      expect(
        await prisma.file.count({
          where: {
            purpose: 'ATTENDANCE_SELFIE',
            uploadedById: ids.worker,
          },
        }),
      ).toBe(1);
    });

    it("takes the shift's breaks, one at a time", async () => {
      const start = (breakTimeId: string) =>
        send('post', 'attendance/me/break-start', 'worker', { breakTimeId });
      await ok(start(ids.otherBreak), 400);
      const today = await ok(start(ids.lunch));
      expect(today.currentBreak.breakTime.id).toBe(ids.lunch);
      await ok(start(ids.lunch), 409);

      const active = await ok(
        send('get', 'attendance/breaks?active=true', 'manager'),
      );
      expect(active.items).toHaveLength(1);
      expect(
        (await ok(send('get', 'attendance/breaks?active=true', 'outsider')))
          .items,
      ).toHaveLength(0);
      await ok(
        send('post', `attendance/breaks/${active.items[0].id}/end`, 'manager'),
      );
      await ok(send('post', 'attendance/me/break-end', 'worker'), 409);
      await ok(
        send('post', 'attendance/breaks', 'manager', {
          employeeId: ids.worker,
          breakTimeId: ids.lunch,
        }),
        201,
      );
    });

    it('punches out, ending the break, and adds a second session', async () => {
      const out = await ok(send('post', 'attendance/me/punch-out', 'worker'));
      expect(out).toMatchObject({ punchedIn: false, currentBreak: null });
      expect(out.breaks).toHaveLength(2);
      await ok(send('post', 'attendance/me/punch-out', 'worker'), 409);
      await ok(
        send('post', 'attendance/me/punch-in', 'worker', {
          workFromHome: true,
        }),
      );
      await ok(send('post', 'attendance/me/punch-out', 'worker'));

      const list = await ok(
        send('get', `attendance?employeeId=${ids.worker}`, 'manager'),
      );
      expect(list.items).toHaveLength(1);
      const [first, second] = list.items[0].sessions;
      expect(first).toMatchObject({
        workFromHome: false,
        inNote: null,
        inPlace: { address: 'Gulshan 2', inFence: true },
        outPlace: { inFence: false },
      });
      expect(first.inSelfieUrl).toMatch(/^http/);
      expect(second.workFromHome).toBe(true);
      expect(list.items[0].workedSeconds).toBe(first.seconds + second.seconds);
    });

    it('can be limited to the shop network, except from home', async () => {
      await hr({ ipRule: 'ALLOW', allowedIps: ['203.0.113.0/24'] });
      const punch = (workFromHome: boolean) =>
        send('post', 'attendance/me/punch-in', 'worker', { workFromHome });
      await ok(punch(false), 403);
      await ok(punch(true));
      await ok(send('post', 'attendance/me/punch-out', 'worker'));
      await hr({ ipRule: 'NONE', allowedIps: [] });
    });
  });

  describe('managing', () => {
    let id = '';
    const body = () => ({
      employeeId: ids.worker,
      date: day(5),
      workShiftId: ids.shift,
      sessions: [
        { in: '10:20', out: '13:00' },
        { in: '14:00', out: '20:20' },
      ],
    });

    it('enters a day by hand, with overtime', async () => {
      const saved = await ok(
        send('post', 'attendance', 'manager', body()),
        201,
      );
      id = saved.id;
      expect(saved).toMatchObject({
        behavior: 'LATE',
        scheduledMinutes: 480,
        workedSeconds: 9 * 3600,
        overtimeSeconds: 3600,
        firstInAt: utc(day(5), '10:20'),
      });
      await ok(send('post', 'attendance', 'manager', body()), 409);
    });

    it.each([
      [
        'overlaps',
        { sessions: [{ in: '10:00', out: '12:00' }, { in: '11:00' }] },
      ],
      ['bad times', { sessions: [{ in: '25:00' }] }],
      ['no sessions', { sessions: [] }],
      ['before joining', { date: '2020-01-01' }],
    ])('refuses %s', async (_name, more) => {
      await ok(
        send('post', 'attendance', 'manager', {
          ...body(),
          date: day(6),
          ...more,
        }),
        400,
      );
    });

    it('changes sessions, keeping those sent with their id', async () => {
      const before = await ok(send('get', `attendance/${id}`, 'manager'));
      const saved = await ok(
        send('patch', `attendance/${id}`, 'manager', {
          sessions: [{ id: before.sessions[0].id, in: '10:05', out: '18:00' }],
          note: 'Camera shows 10:05',
        }),
      );
      expect(saved).toMatchObject({
        behavior: 'REGULAR',
        note: 'Camera shows 10:05',
        sessions: [{ id: before.sessions[0].id }],
      });
      expect(
        await prisma.auditLog.count({
          where: { entityType: 'Attendance', entityId: id },
        }),
      ).toBe(2);
    });

    it('is not for your own record, other branches or other staff', async () => {
      await ok(
        send('post', 'attendance', 'manager', {
          ...body(),
          employeeId: ids.manager,
        }),
        403,
      );
      await ok(send('get', `attendance/${id}`, 'outsider'), 404);
      await ok(send('patch', `attendance/${id}`, 'outsider', {}), 404);
      await ok(send('get', 'attendance', 'worker'), 403);
      await ok(send('delete', `attendance/${id}`, 'outsider'), 403);
    });

    it('deletes a day', async () => {
      await ok(send('delete', `attendance/${id}`, 'manager'), 204);
      await ok(send('get', `attendance/${id}`, 'manager'), 404);
    });
  });

  describe('shift rules', () => {
    const time = (value: string | null) =>
      value && new Date(`1970-01-01T${value}:00Z`);
    const lunch = (startTime: string | null, endTime: string | null) =>
      prisma.breakTime.update({
        where: { id: ids.lunch },
        data: { startTime: time(startTime), endTime: time(endTime) },
      });
    const rules = (data: object) =>
      prisma.workShift.update({ where: { id: ids.shift }, data });
    const days: string[] = [];
    const enter = async (ago: number, from: string, to: string) => {
      const saved = await ok(
        send('post', 'attendance', 'manager', {
          employeeId: ids.worker,
          workShiftId: ids.shift,
          date: day(ago),
          sessions: [{ in: from, out: to }],
        }),
        201,
      );
      days.push(saved.id);
      return saved;
    };

    beforeAll(async () => {
      await rules({ graceMinutes: 15, halfDayHours: 4, fullDayHours: 7.5 });
      await lunch('13:00', '14:00');
    });
    afterAll(async () => {
      for (const id of days) {
        await send('delete', `attendance/${id}`, 'manager');
      }
      await rules({
        graceMinutes: null,
        halfDayHours: null,
        fullDayHours: null,
      });
      await lunch(null, null);
    });

    it('forgive a late start within the grace', async () => {
      expect(await enter(8, '10:15', '18:00')).toMatchObject({
        behavior: 'REGULAR',
        isHalfDay: false,
      });
      expect(await enter(9, '10:20', '18:00')).toMatchObject({
        behavior: 'LATE',
      });
    });

    it('tell a half day, and count the lunch taken as worked', async () => {
      expect(await enter(10, '10:00', '15:00')).toMatchObject({
        isHalfDay: true,
      });
      const saved = await ok(
        send('post', 'attendance', 'manager', {
          employeeId: ids.worker,
          workShiftId: ids.shift,
          date: day(11),
          sessions: [
            { in: '10:00', out: '13:00' },
            { in: '14:00', out: '18:00' },
          ],
        }),
        201,
      );
      days.push(saved.id);
      expect(saved).toMatchObject({
        workedSeconds: 8 * 3600,
        paidBreakSeconds: 3600,
        isHalfDay: false,
      });
    });
  });

  describe('shift swaps', () => {
    it('are asked, approved and worked, and can be taken back', async () => {
      const evening = await prisma.workShift.create({
        data: {
          name: `${tag} Evening`,
          startTime: new Date('1970-01-01T14:00:00Z'),
          endTime: new Date('1970-01-01T22:00:00Z'),
        },
      });
      const usual = (userId: string, workShiftId: string | null) =>
        prisma.employee.update({ where: { userId }, data: { workShiftId } });
      await usual(ids.worker, ids.shift);
      await usual(ids.manager, evening.id);
      // On time for their own shift, long before the other's.
      const entered = await ok(
        send('post', 'attendance', 'admin', {
          employeeId: ids.worker,
          date: day(9),
          sessions: [{ in: '10:20', out: '18:00' }],
        }),
        201,
      );
      expect(entered.behavior).toBe('LATE');
      const ask = (who: Who, body: object = {}) =>
        send('post', 'shift-swaps', who, {
          date: day(9),
          otherEmployeeId: ids.manager,
          reason: 'A wedding',
          ...body,
        });
      const swap = await ok(ask('worker'), 201);
      expect(swap).toMatchObject({
        status: 'PENDING',
        employeeShift: { id: ids.shift, startTime: '10:00' },
        otherShift: { id: evening.id, startTime: '14:00' },
      });
      await ok(ask('worker'), 409);
      await ok(ask('worker', { otherEmployeeId: ids.worker }), 400);
      expect(
        (await ok(send('get', 'shift-swaps/me', 'worker'))).items,
      ).toHaveLength(1);
      await ok(send('get', 'shift-swaps', 'worker'), 403);
      const seen = async (who: Who) =>
        (await ok(send('get', `shift-swaps?search=${tag}`, who))).items.length;
      expect(await seen('manager')).toBe(1);
      expect(await seen('admin')).toBe(1);
      expect(await seen('outsider')).toBe(0);
      await ok(send('post', `shift-swaps/${swap.id}/approve`, 'worker'), 403);

      // Nobody decides on a swap of their own.
      await ok(send('post', `shift-swaps/${swap.id}/approve`, 'manager'), 403);
      expect(
        await ok(
          send('post', `shift-swaps/${swap.id}/approve`, 'admin', {
            comment: 'Fine',
          }),
        ),
      ).toMatchObject({ status: 'APPROVED', comment: 'Fine' });

      // The day is measured against the other's shift.
      const worked = () => ok(send('get', `attendance/${entered.id}`, 'admin'));
      expect((await worked()).behavior).toBe('EARLY');
      await ok(send('delete', `shift-swaps/${swap.id}`, 'worker'), 409);
      expect(
        await ok(send('post', `shift-swaps/${swap.id}/reject`, 'admin')),
      ).toMatchObject({ status: 'REJECTED' });
      expect((await worked()).behavior).toBe('LATE');

      const second = await ok(ask('worker'), 201);
      await ok(send('delete', `shift-swaps/${second.id}`, 'worker'), 204);
      await prisma.shiftSwap.deleteMany({ where: { employeeId: ids.worker } });
      await usual(ids.worker, null);
      await usual(ids.manager, null);
    });
  });

  describe('weekly days off', () => {
    const weekday = (date: string) =>
      new Date(`${date}T00:00:00Z`)
        .toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })
        .toUpperCase();
    const daysOff = (body: object) =>
      ok(send('patch', `employees/${ids.worker}`, 'admin', body));
    const codeOf = async (who: 'worker' | 'manager', date: string) =>
      (
        await ok(
          send('get', `attendance/me/calendar?month=${date.slice(0, 7)}`, who),
        )
      ).days.find((d: { date: string }) => d.date === date).code;

    beforeAll(async () => {
      await prisma.employee.updateMany({
        where: { userId: { in: [ids.worker, ids.manager] } },
        data: { workShiftId: ids.shift },
      });
    });
    afterAll(async () => {
      const employeeId = { in: [ids.worker, ids.manager] };
      await prisma.shiftSwap.deleteMany({ where: { employeeId } });
      await prisma.employeeDaysOff.deleteMany({ where: { employeeId } });
      await prisma.employee.updateMany({
        where: { userId: employeeId },
        data: { workShiftId: null },
      });
    });

    it('change the days worked since then, and no others', async () => {
      const enter = (ago: number) =>
        ok(
          send('post', 'attendance', 'admin', {
            employeeId: ids.worker,
            date: day(ago),
            sessions: [{ in: '10:20', out: '18:00' }],
          }),
          201,
        );
      // The same weekday, a week apart, and the day after.
      const entered = [await enter(18), await enter(11), await enter(10)];
      const shown = async () =>
        Promise.all(
          entered.map(async ({ id }) => {
            const row = await ok(send('get', `attendance/${id}`, 'admin'));
            return [row.behavior, row.scheduledMinutes, row.overtimeSeconds];
          }),
        );
      const usual = ['LATE', 480, 0];
      expect(await shown()).toEqual([usual, usual, usual]);

      await daysOff({
        weekendDays: [weekday(day(11))],
        weekendDaysFrom: day(14),
      });
      const off = ['REGULAR', 0, 460 * 60];
      expect(await shown()).toEqual([usual, off, usual]);
      // Entered now, on a day that is off already.
      await ok(send('delete', `attendance/${entered[1].id}`, 'admin'), 204);
      expect(await codeOf('worker', day(11))).toBe('OFF');
      entered[1] = await enter(11);
      expect(await shown()).toEqual([usual, off, usual]);
      // Its times can be changed; it stays a day off.
      const [session] = entered[1].sessions;
      const edited = await ok(
        send('patch', `attendance/${entered[1].id}`, 'admin', {
          workShiftId: ids.otherShift,
          sessions: [{ id: session.id, in: '11:00', out: '15:00' }],
        }),
      );
      expect(edited).toMatchObject({
        behavior: 'REGULAR',
        scheduledMinutes: 0,
        overtimeSeconds: 4 * 3600,
      });

      await daysOff({ weekendDays: null, weekendDaysFrom: day(14) });
      expect((await shown())[1]).toEqual(['LATE', 480, 0]);
      for (const { id } of entered) {
        await ok(send('delete', `attendance/${id}`, 'admin'), 204);
      }
    });

    it('can be swapped by two people on one shift', async () => {
      // Off a week ago for the worker; the manager works every day.
      await daysOff({
        weekendDays: [weekday(day(11))],
        weekendDaysFrom: day(14),
      });
      expect(await codeOf('worker', day(11))).toBe('OFF');
      expect(await codeOf('manager', day(11))).toBe('A');
      const ask = (date: string) =>
        send('post', 'shift-swaps', 'worker', {
          date,
          otherEmployeeId: ids.manager,
          reason: 'A wedding',
        });
      await ok(ask(day(10)), 400);
      const swap = await ok(ask(day(11)), 201);
      expect(swap).toMatchObject({
        employeeShift: { startTime: null },
        otherShift: { startTime: '10:00' },
      });
      // The manager came that day, and turns out to have been off.
      const came = await ok(
        send('post', 'attendance', 'admin', {
          employeeId: ids.manager,
          date: day(11),
          sessions: [{ in: '10:20', out: '18:00' }],
        }),
        201,
      );
      const planned = async () =>
        (await ok(send('get', `attendance/${came.id}`, 'admin')))
          .scheduledMinutes;
      expect(await planned()).toBe(480);
      await ok(send('post', `shift-swaps/${swap.id}/approve`, 'admin'));
      expect(await planned()).toBe(0);
      expect(await codeOf('worker', day(11))).toBe('A');

      // Changing the worker's days off reaches who worked in their place.
      await daysOff({ weekendDays: [], weekendDaysFrom: day(14) });
      expect(await planned()).toBe(480);
      await daysOff({
        weekendDays: [weekday(day(11))],
        weekendDaysFrom: day(14),
      });
      expect(await planned()).toBe(0);
      await ok(send('post', `shift-swaps/${swap.id}/reject`, 'admin'));
      expect(await planned()).toBe(480);
      expect(await codeOf('worker', day(11))).toBe('OFF');
      await ok(send('delete', `attendance/${came.id}`, 'admin'), 204);
      expect(await codeOf('manager', day(11))).toBe('A');
    });

    it('make a punch a day off, whatever the shift says', async () => {
      const before = await prisma.attendanceDay.findMany({
        where: { employeeId: ids.manager },
      });
      expect(before).toEqual([]);
      await prisma.workShift.update({
        where: { id: ids.shift },
        data: { weekendDays: [weekday(day(0)) as 'FRIDAY'] },
      });
      const punch = async () => {
        await ok(send('post', 'attendance/me/punch-in', 'manager', {}));
        const row = await prisma.attendanceDay.findFirstOrThrow({
          where: { employeeId: ids.manager },
        });
        await prisma.attendanceDay.deleteMany({
          where: { employeeId: ids.manager },
        });
        return row.scheduledMinutes;
      };
      expect(await punch()).toBe(0);
      // Works on the shift's day off, and has none.
      await prisma.employeeDaysOff.create({
        data: { employeeId: ids.manager, startDate: new Date(day(1)) },
      });
      expect(await punch()).toBe(480);
      await prisma.workShift.update({
        where: { id: ids.shift },
        data: { weekendDays: [] },
      });
    });
  });

  describe('corrections', () => {
    const review = (id: string, status: string, who: Who = 'manager') =>
      send('patch', `attendance-corrections/${id}/status`, who, {
        status,
        comment: 'Checked',
      });
    const worked = async (ago: number) =>
      (
        await ok(
          send(
            'get',
            `attendance?employeeId=${ids.worker}&from=${day(ago)}&to=${day(ago)}`,
            'manager',
          ),
        )
      ).items;

    it('add a missed day when approved, and take it away again', async () => {
      const ask = {
        date: day(3),
        type: 'MISSING_PUNCH',
        in: '10:00',
        out: '18:00',
        note: 'Phone was broken',
      };
      await ok(
        send('post', 'attendance-corrections', 'worker', {
          ...ask,
          in: undefined,
        }),
        400,
      );
      const { id } = await ok(
        send('post', 'attendance-corrections', 'worker', ask),
        201,
      );
      await ok(send('post', 'attendance-corrections', 'worker', ask), 409);
      await ok(review(id, 'APPROVED', 'worker'), 403);
      await ok(review(id, 'APPROVED', 'outsider'), 404);

      expect(await ok(review(id, 'APPROVED'))).toMatchObject({
        status: 'APPROVED',
        originalInAt: null,
        inAt: utc(day(3), '10:00'),
      });
      expect(await worked(3)).toMatchObject([
        { behavior: 'REGULAR', workedSeconds: 8 * 3600 },
      ]);
      await vi.waitFor(async () => {
        expect(
          await prisma.notification.count({
            where: { userId: ids.worker, type: 'attendance.correction' },
          }),
        ).toBe(1);
      });
      await ok(send('delete', `attendance-corrections/${id}`, 'worker'), 409);

      await ok(review(id, 'REJECTED'));
      expect(await worked(3)).toHaveLength(0);
      await ok(review(id, 'APPROVED'));
      expect(await worked(3)).toHaveLength(1);
    });

    it('change one session, and put it back', async () => {
      const entered = await ok(
        send('post', 'attendance', 'manager', {
          employeeId: ids.worker,
          date: day(2),
          workShiftId: ids.shift,
          sessions: [{ in: '10:40' }],
        }),
        201,
      );
      const { id } = await ok(
        send('post', 'attendance-corrections', 'worker', {
          date: day(2),
          type: 'REMOTE_WORK',
          sessionId: entered.sessions[0].id,
          in: '09:30',
          out: '17:30',
        }),
        201,
      );
      await ok(review(id, 'APPROVED'));
      expect(await worked(2)).toMatchObject([
        {
          behavior: 'EARLY',
          workedSeconds: 8 * 3600,
          sessions: [{ workFromHome: true }],
        },
      ]);
      await ok(review(id, 'PENDING'));
      expect(await worked(2)).toMatchObject([
        {
          behavior: 'LATE',
          sessions: [
            { inAt: utc(day(2), '10:40'), outAt: null, workFromHome: false },
          ],
        },
      ]);
      await ok(send('delete', `attendance-corrections/${id}`, 'worker'), 204);
    });

    it('excuse a late start', async () => {
      const { id } = await ok(
        send('post', 'attendance-corrections', 'worker', {
          date: day(2),
          type: 'LATE',
          note: 'Flood',
        }),
        201,
      );
      await ok(review(id, 'APPROVED'));
      expect(await worked(2)).toMatchObject([{ behavior: 'REGULAR' }]);
      const own = await ok(send('get', 'attendance-corrections/me', 'worker'));
      expect(own.items).toHaveLength(2);
    });

    it('are asked for others only with attendance:write', async () => {
      const ask = { date: day(4), type: 'MISSING_PUNCH', in: '10:00' };
      await ok(
        send('post', 'attendance-corrections', 'worker', {
          ...ask,
          employeeId: ids.manager,
        }),
        403,
      );
      const own = await ok(
        send('post', 'attendance-corrections', 'manager', ask),
        201,
      );
      await ok(review(own.id, 'APPROVED'), 403);
      await ok(send('get', `attendance-corrections/${own.id}`, 'worker'), 404);
      // Full access finds, decides and deletes everyone's (DATA-HR-7).
      const one = `attendance-corrections/${own.id}`;
      expect(await ok(send('get', one, 'admin'))).toMatchObject({
        id: own.id,
        status: 'PENDING',
      });
      await ok(review(own.id, 'REJECTED', 'admin'));
      await ok(review(own.id, 'PENDING', 'admin'));
      await ok(send('delete', one, 'admin'), 204);
      await ok(send('get', one, 'manager'), 404);
    });
  });

  describe('reports', () => {
    // The days worked above can fall in last month.
    const month = day(3).slice(0, 7);

    it('show the month per employee', async () => {
      const report = await ok(
        send(
          'get',
          `attendance/report?month=${month}&search=${tag}`,
          'manager',
        ),
      );
      expect(report.summary.employees).toBe(2);
      const worker = report.employees.find(
        (e: { id: string }) => e.id === ids.worker,
      );
      const at = (ago: number) =>
        worker.days.find((d: { date: string }) => d.date === day(ago));
      expect(at(3)).toMatchObject({ code: 'P', workedSeconds: 8 * 3600 });
      const calendar = await ok(
        send('get', `attendance/me/calendar?month=${month}`, 'worker'),
      );
      expect(calendar.days).toEqual(worker.days);
      await ok(send('get', 'attendance/report?month=2026-13', 'manager'), 400);
    });

    it("show an employee's numbers to managers of their branch", async () => {
      const path = `employees/${ids.worker}`;
      const stats = await ok(
        send('get', `${path}/attendance-stats?month=${month}`, 'manager'),
      );
      expect(stats.availability).toBe('bad');
      expect(stats.present).toBeGreaterThan(0);
      const summary = await ok(
        send('get', `${path}/attendance-summary`, 'manager'),
      );
      expect(summary.lastOutAt).toEqual(expect.any(String));
      await ok(send('get', `${path}/attendance-stats`, 'outsider'), 404);
      await ok(send('get', `${path}/attendance-calendar`, 'worker'), 403);
    });

    it('export needs attendance:export', async () => {
      const file = (who: Who) =>
        send('post', 'documents', who, {
          kind: 'attendance.report',
          format: 'csv',
          params: { month },
        }).set('Idempotency-Key', `${tag}-${who}`);
      expect((await file('outsider')).status).toBe(403);
      const job = await ok(file('manager'), 201);
      await vi.waitFor(
        async () => {
          const { status } = await ok(
            send('get', `documents/${job.id}`, 'manager'),
          );
          expect(status).toBe('DONE');
        },
        { timeout: 15_000, interval: 200 },
      );
      const csv = await send('get', `documents/${job.id}/download`, 'manager');
      expect(csv.status).toBeLessThan(400);
    }, 20_000);
  });
});
