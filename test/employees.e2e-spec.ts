import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import sharp from 'sharp';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import type { RenderedMail } from '../src/infrastructure/mail/mail.constants.js';
import { MailService } from '../src/infrastructure/mail/mail.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`): demo branches, roles, departments, designations and
// employees. The Store Manager (manager@) works in GUL-01 and DHN-01 and has
// no salary permissions; the HR Manager (hr@) has them all.

const ACCOUNTS = {
  superAdmin: {
    email: 'admin@salamatinnovation.com',
    password: 'Admin@123456',
  },
  manager: {
    email: 'manager@salamatinnovation.com',
    password: 'Manager@123456',
  },
  accountant: {
    email: 'accountant@salamatinnovation.com',
    password: 'Accountant@123456',
  },
  hr: {
    email: 'hr@salamatinnovation.com',
    password: 'Hr@1234567',
  },
};
type Who = keyof typeof ACCOUNTS;

describe('Employees (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens = {} as Record<Who, string>;
  const ids = {
    branch: {} as Record<string, string>,
    role: {} as Record<string, string>,
    department: '',
    designation: '',
    status: {} as Record<string, string>,
    workShift: '',
  };
  const sentMail: { to: string; mail: RenderedMail }[] = [];
  const tag = randomBytes(3).toString('hex');
  const staffRole = `E2E ${tag} Staff`;
  const emailFor = (who: string) => `e2e-${tag}-${who}@example.com`;

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const auth = (who: Who) => ({ Authorization: `Bearer ${tokens[who]}` });
  const newEmployee = (
    who: string,
    overrides: Record<string, unknown> = {},
  ) => ({
    name: `E2E ${who}`,
    email: emailFor(who),
    phone: '+8801711111111',
    gender: 'FEMALE',
    designationId: ids.designation,
    departmentId: ids.department,
    statusId: ids.status['PROBATION'],
    joiningDate: '2026-10-01',
    roleId: ids.role[staffRole],
    branchIds: [ids.branch['GUL-01']],
    ...overrides,
  });

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue({
        isConfigured: () => true,
        send: async (to: string, mail: RenderedMail) => {
          sentMail.push({ to, mail });
        },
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

    for (const [who, credentials] of Object.entries(ACCOUNTS) as [
      Who,
      { email: string; password: string },
    ][]) {
      const res = await http().post('/api/auth/login').send(credentials);
      expect(res.status).toBe(200);
      tokens[who] = data(res).accessToken;
    }
    for (const b of await prisma.branch.findMany()) ids.branch[b.code] = b.id;
    // No permissions, so anyone who manages employees may manage its holders.
    await prisma.role.create({ data: { name: staffRole } });
    for (const r of await prisma.role.findMany()) ids.role[r.name] = r.id;
    for (const s of await prisma.employeeStatus.findMany()) {
      ids.status[s.code] = s.id;
    }
  });

  afterAll(async () => {
    // Remove everything this run created (accounts cascade to profiles).
    await prisma.user.deleteMany({
      where: { email: { startsWith: `e2e-${tag}-` } },
    });
    await prisma.role.deleteMany({ where: { name: staffRole } });
    await prisma.department.deleteMany({
      where: { name: { startsWith: `E2E ${tag}` } },
    });
    await prisma.designation.deleteMany({
      where: { name: { startsWith: `E2E ${tag}` } },
    });
    await prisma.breakTime.deleteMany({
      where: { name: { startsWith: `E2E ${tag}` } },
    });
    await prisma.workShift.deleteMany({
      where: { name: { startsWith: `E2E ${tag}` } },
    });
    await prisma.employeeStatus.deleteMany({
      where: { code: { startsWith: `E2E_${tag.toUpperCase()}` } },
    });
    await app.close();
  });

  describe('departments and designations', () => {
    it('are created by the super admin', async () => {
      const dep = await http()
        .post('/api/departments')
        .set(auth('superAdmin'))
        .send({ name: `E2E ${tag} Dept`, description: 'Test' });
      expect(dep.status).toBe(201);
      expect(data(dep)).toMatchObject({ employeeCount: 0 });
      ids.department = data(dep).id;

      const des = await http()
        .post('/api/designations')
        .set(auth('superAdmin'))
        .send({ name: `E2E ${tag} Title` });
      expect(des.status).toBe(201);
      ids.designation = data(des).id;
    });

    it('can be read but not changed by the manager', async () => {
      const list = await http()
        .get(`/api/departments?search=${tag}`)
        .set(auth('manager'));
      expect(list.status).toBe(200);
      expect(data(list).items).toHaveLength(1);

      const create = await http()
        .post('/api/designations')
        .set(auth('manager'))
        .send({ name: `E2E ${tag} Nope` });
      expect(create.status).toBe(403);
    });

    it('include work shifts with their working hours', async () => {
      const res = await http()
        .post('/api/work-shifts')
        .set(auth('superAdmin'))
        .send({
          name: `E2E ${tag} Showroom`,
          startTime: '10:00',
          endTime: '21:00',
        });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        startTime: '10:00',
        endTime: '21:00',
        durationMinutes: 660,
        crossesMidnight: false,
      });
      ids.workShift = data(res).id;
    });

    it('allow overnight shifts and validate the times', async () => {
      const night = await http()
        .post('/api/work-shifts')
        .set(auth('superAdmin'))
        .send({
          name: `E2E ${tag} Night`,
          startTime: '22:00',
          endTime: '06:00',
        });
      expect(night.status).toBe(201);
      expect(data(night)).toMatchObject({
        durationMinutes: 480,
        crossesMidnight: true,
      });

      // Only the end moves; the stored start is kept.
      const edited = await http()
        .patch(`/api/work-shifts/${data(night).id}`)
        .set(auth('superAdmin'))
        .send({ endTime: '07:30' });
      expect(data(edited)).toMatchObject({
        startTime: '22:00',
        endTime: '07:30',
        durationMinutes: 570,
      });

      for (const body of [
        { name: `E2E ${tag} Bad1`, startTime: '09:00', endTime: '09:00' },
        { name: `E2E ${tag} Bad2`, startTime: '9:00', endTime: '17:00' },
        { name: `E2E ${tag} Bad3`, startTime: '09:00', endTime: '24:00' },
        { name: `E2E ${tag} Bad4`, startTime: '09:00' },
      ]) {
        const res = await http()
          .post('/api/work-shifts')
          .set(auth('superAdmin'))
          .send(body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
      const emptied = await http()
        .patch(`/api/work-shifts/${data(night).id}`)
        .set(auth('superAdmin'))
        .send({ startTime: '07:30' });
      expect(emptied.status).toBe(400);
    });

    it('have hours per weekday, weekend days, breaks and departments', async () => {
      const lunch = await http()
        .post('/api/break-times')
        .set(auth('superAdmin'))
        .send({ name: `E2E ${tag} Lunch`, durationMinutes: 30 });
      expect(lunch.status).toBe(201);
      expect(data(lunch)).toMatchObject({
        durationMinutes: 30,
        workShiftCount: 0,
      });

      const res = await http()
        .post('/api/work-shifts')
        .set(auth('superAdmin'))
        .send({
          name: `E2E ${tag} Weekly`,
          type: 'SCHEDULED',
          days: [
            { weekday: 'SATURDAY', startTime: '10:00', endTime: '20:00' },
            { weekday: 'SUNDAY', startTime: '10:00', endTime: '18:00' },
          ],
          weekendDays: ['FRIDAY'],
          breakTimeIds: [data(lunch).id],
          departmentIds: [ids.department],
        });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        type: 'SCHEDULED',
        startTime: null,
        endTime: null,
        weekendDays: ['FRIDAY'],
        weeklyMinutes: 10 * 60 + 8 * 60,
        breakTimes: [{ name: `E2E ${tag} Lunch`, durationMinutes: 30 }],
        departments: [{ id: ids.department }],
      });
      expect(data(res).days.map((d: { weekday: string }) => d.weekday)).toEqual(
        ['SUNDAY', 'SATURDAY'],
      );

      // Listed for its department; a REGULAR shift keeps the old shape.
      const forDept = await http()
        .get('/api/work-shifts')
        .query({ departmentId: ids.department })
        .set(auth('superAdmin'));
      expect(
        data(forDept).items.map((s: { name: string }) => s.name),
      ).toContain(`E2E ${tag} Weekly`);

      // Back to one set of hours: needs the times, drops the days.
      const regular = await http()
        .patch(`/api/work-shifts/${data(res).id}`)
        .set(auth('superAdmin'))
        .send({ type: 'REGULAR', startTime: '09:00', endTime: '17:00' });
      expect(data(regular)).toMatchObject({
        type: 'REGULAR',
        days: [],
        durationMinutes: 480,
        weeklyMinutes: 6 * 480,
      });

      // Deleting the break takes it off the shift.
      const removed = await http()
        .delete(`/api/break-times/${data(lunch).id}`)
        .set(auth('superAdmin'));
      expect(removed.status).toBe(204);
      const after = await http()
        .get(`/api/work-shifts/${data(res).id}`)
        .set(auth('superAdmin'));
      expect(data(after).breakTimes).toEqual([]);
    });

    it('have a code, day rules and a lunch at a fixed time', async () => {
      const send = (method: 'post' | 'patch', path: string, body: object) =>
        http()[method](`/api/${path}`).set(auth('superAdmin')).send(body);
      const lunch = await send('post', 'break-times', {
        name: `E2E ${tag} Fixed lunch`,
        startTime: '13:00',
        endTime: '14:00',
      });
      expect(lunch.status, JSON.stringify(lunch.body)).toBe(201);
      expect(data(lunch)).toMatchObject({
        startTime: '13:00',
        endTime: '14:00',
        durationMinutes: 60,
      });
      const shift = {
        name: `E2E ${tag} Rules`,
        code: `${tag}-R`,
        startTime: '09:00',
        endTime: '18:00',
        graceMinutes: 15,
        halfDayHours: 4.5,
        fullDayHours: 8.75,
        breakTimeIds: [data(lunch).id],
      };
      const made = await send('post', 'work-shifts', shift);
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const { breakTimeIds: _, ...shown } = shift;
      expect(data(made)).toMatchObject({
        ...shown,
        breakTimes: [{ startTime: '13:00', endTime: '14:00' }],
      });
      const found = await http()
        .get('/api/work-shifts')
        .query({ search: `${tag}-r` })
        .set(auth('superAdmin'));
      expect(data(found).items).toHaveLength(1);

      const again = await send('post', 'work-shifts', {
        ...shift,
        name: `E2E ${tag} Same code`,
      });
      expect(again.status).toBe(409);
      const path = `work-shifts/${data(made).id}`;
      for (const [on, body] of [
        [path, { halfDayHours: 9 }],
        [path, { graceMinutes: -1 }],
        [`break-times/${data(lunch).id}`, { endTime: null }],
        [`break-times/${data(lunch).id}`, { startTime: '25:00' }],
      ] as const) {
        const res = await send('patch', on, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
      const none = {
        code: null,
        graceMinutes: null,
        halfDayHours: null,
        fullDayHours: null,
      };
      expect(data(await send('patch', path, none))).toMatchObject(none);
      const free = await send('patch', `break-times/${data(lunch).id}`, {
        startTime: null,
        endTime: null,
      });
      expect(data(free)).toMatchObject({
        startTime: null,
        endTime: null,
        durationMinutes: 60,
      });
    });

    it('refuse hours that do not fit the shift type', async () => {
      for (const body of [
        { name: `E2E ${tag} S1`, type: 'SCHEDULED' },
        {
          name: `E2E ${tag} S2`,
          type: 'SCHEDULED',
          days: [{ weekday: 'FRIDAY', startTime: '10:00', endTime: '18:00' }],
          weekendDays: ['FRIDAY'],
        },
        {
          name: `E2E ${tag} S3`,
          type: 'SCHEDULED',
          days: [{ weekday: 'FUNDAY', startTime: '10:00', endTime: '18:00' }],
        },
        {
          name: `E2E ${tag} S4`,
          startTime: '09:00',
          endTime: '17:00',
          breakTimeIds: ['00000000-0000-4000-8000-000000000000'],
        },
      ]) {
        const res = await http()
          .post('/api/work-shifts')
          .set(auth('superAdmin'))
          .send(body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
      const manager = await http()
        .post('/api/break-times')
        .set(auth('manager'))
        .send({ name: `E2E ${tag} Tea`, durationMinutes: 10 });
      expect(manager.status).toBe(403);
    });

    it('reject duplicate names', async () => {
      const res = await http()
        .post('/api/departments')
        .set(auth('superAdmin'))
        .send({ name: `E2E ${tag} Dept` });
      expect(res.status).toBe(409);
    });
  });

  describe('lifecycle of an employee', () => {
    let employeeId: string;
    let employeeToken: string;

    it('is created and invited to set a password', async () => {
      const res = await http()
        .post('/api/employees')
        .set(auth('superAdmin'))
        .send(
          newEmployee('nadia', {
            email: emailFor('NADIA').toUpperCase(),
            salary: 21500.5,
          }),
        );
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        code: expect.stringMatching(/^EMP-\d{4,}$/),
        name: 'E2E nadia',
        email: emailFor('nadia'),
        gender: 'FEMALE',
        status: { label: 'Probation', code: 'PROBATION' },
        // The status started with the job, on the joining date.
        statusSince: '2026-10-01',
        workShift: null,
        joiningDate: '2026-10-01',
        salary: '21500.50',
        role: { name: staffRole },
        department: { id: ids.department },
        branches: [{ code: 'GUL-01' }],
        isActive: true,
      });
      employeeId = data(res).id;

      const invite = sentMail.find((m) => m.to === emailFor('nadia'));
      expect(invite?.mail.text).toContain('/set-password?token=');
    });

    it('cannot sign in until the password is set', async () => {
      const res = await http()
        .post('/api/auth/login')
        .send({ email: emailFor('nadia'), password: 'Anything@123' });
      expect(res.status).toBe(401);
    });

    it('sets the password from the link, once, and signs in', async () => {
      const invite = sentMail.find((m) => m.to === emailFor('nadia'))!;
      const token = /token=([0-9a-f-]+)/.exec(invite.mail.text)![1];

      const set = await http()
        .post('/api/auth/reset-password')
        .send({ token, newPassword: 'Nadia@Pass123' });
      expect(set.status).toBe(200);
      const reuse = await http()
        .post('/api/auth/reset-password')
        .send({ token, newPassword: 'Other@Pass123' });
      expect(reuse.status).toBe(400);

      const login = await http()
        .post('/api/auth/login')
        .send({ email: emailFor('nadia'), password: 'Nadia@Pass123' });
      expect(login.status).toBe(200);
      expect(data(login).user).toMatchObject({
        name: 'E2E nadia',
        role: { name: staffRole },
      });
      employeeToken = data(login).accessToken;
    });

    it('shows up in the list with filters', async () => {
      const res = await http()
        .get(
          `/api/employees?search=${tag}-nadia&statusId=${ids.status['PROBATION']}&isActive=true`,
        )
        .set(auth('superAdmin'));
      expect(res.status).toBe(200);
      expect(data(res).items.map((e: { id: string }) => e.id)).toEqual([
        employeeId,
      ]);

      const permanent = await http()
        .get(
          `/api/employees?search=${tag}-nadia&statusId=${ids.status['PERMANENT']}`,
        )
        .set(auth('superAdmin'));
      expect(data(permanent).items).toEqual([]);

      const code = (
        await http().get(`/api/employees/${employeeId}`).set(auth('superAdmin'))
      ).body.data.code as string;
      const byCode = await http()
        .get(`/api/employees?search=${code}`)
        .set(auth('superAdmin'));
      expect(data(byCode).items.map((e: { id: string }) => e.id)).toEqual([
        employeeId,
      ]);
    });

    it('is edited, and only the sent fields change', async () => {
      const res = await http()
        .patch(`/api/employees/${employeeId}`)
        .set(auth('manager'))
        .send({
          statusId: ids.status['PERMANENT'],
          workShiftId: ids.workShift,
        });
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        status: { code: 'PERMANENT' },
        workShift: {
          id: ids.workShift,
          startTime: '10:00',
          endTime: '21:00',
        },
        // The manager cannot see salaries.
        salary: null,
        joiningDate: '2026-10-01',
        name: 'E2E nadia',
      });
    });

    it('keeps salary to salaries:read and salaries:write', async () => {
      const denied = await http()
        .patch(`/api/employees/${employeeId}`)
        .set(auth('manager'))
        .send({ salary: '30000' });
      expect(denied.status).toBe(403);

      const raised = await http()
        .patch(`/api/employees/${employeeId}`)
        .set(auth('hr'))
        .send({ salary: '25000' });
      expect(raised.status).toBe(200);
      expect(data(raised).salary).toBe('25000.00');

      // The accountant can read salaries but not edit employees at all.
      const seen = await http()
        .get(`/api/employees/${employeeId}`)
        .set(auth('accountant'));
      expect(data(seen).salary).toBe('25000.00');
    });

    it('records every change in the history, salary only for salary readers', async () => {
      type Entry = {
        action: string;
        changes: {
          field: string;
          oldValue: string | null;
          newValue: string | null;
        }[];
        actor: { name: string } | null;
      };
      const hr = await http()
        .get(`/api/employees/${employeeId}/history?limit=100`)
        .set(auth('hr'));
      expect(hr.status).toBe(200);
      const entries = data(hr).items as Entry[];
      const changes = entries.flatMap((e) => e.changes);

      // The creation, by the super admin, lists the initial values.
      const superAdmin = data(
        await http().get('/api/auth/me').set(auth('superAdmin')),
      );
      const created = entries.filter((e) => e.action === 'CREATED');
      expect(created.map((e) => e.actor?.name)).toEqual([
        superAdmin.name,
        superAdmin.name,
      ]);
      expect(created.flatMap((e) => e.changes)).toEqual(
        expect.arrayContaining([
          { field: 'role', oldValue: null, newValue: staffRole },
          { field: 'salary', oldValue: null, newValue: '21500.50' },
        ]),
      );
      expect(entries.map((e) => e.action)).toContain('INVITE_SENT');
      expect(changes).toEqual(
        expect.arrayContaining([
          { field: 'salary', oldValue: '21500.50', newValue: '25000.00' },
          { field: 'status', oldValue: 'Probation', newValue: 'Permanent' },
          {
            field: 'workShift',
            oldValue: null,
            newValue: `E2E ${tag} Showroom (10:00-21:00)`,
          },
        ]),
      );

      const manager = await http()
        .get(`/api/employees/${employeeId}/history?limit=100`)
        .set(auth('manager'));
      const fields = (data(manager).items as Entry[]).flatMap((e) =>
        e.changes.map((c) => c.field),
      );
      expect(fields).toContain('status');
      expect(fields).not.toContain('salary');
    });

    it('shows the employee their own record, salary included', async () => {
      const own = await http()
        .get('/api/employees/me')
        .set('Authorization', `Bearer ${employeeToken}`);
      expect(own.status).toBe(200);
      expect(data(own)).toMatchObject({ id: employeeId, salary: '25000.00' });

      const superAdmin = await http()
        .get('/api/employees/me')
        .set(auth('superAdmin'));
      expect(superAdmin.status).toBe(404);
    });

    describe('profile photo', () => {
      // A real phone-like photo: 3000x2000 JPEG with camera and GPS metadata.
      let cameraPhoto: Buffer;
      const asEmployee = () => ({ Authorization: `Bearer ${employeeToken}` });
      const download = async (url: string) => {
        const res = await fetch(url);
        return {
          status: res.status,
          type: res.headers.get('content-type'),
          body: Buffer.from(await res.arrayBuffer()),
        };
      };

      beforeAll(async () => {
        cameraPhoto = await sharp({
          create: {
            width: 3000,
            height: 2000,
            channels: 3,
            background: '#3366cc',
          },
        })
          .withMetadata({
            exif: {
              IFD0: { Make: 'Phone', Model: 'Camera' },
              IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '23/1 48/1 0/1' },
            },
          })
          .jpeg()
          .toBuffer();
      });

      it('is uploaded by the employee, stored small, as WebP, without GPS', async () => {
        const res = await http()
          .put('/api/employees/me/photo')
          .set(asEmployee())
          .attach('photo', cameraPhoto, {
            filename: 'IMG_0001.jpg',
            contentType: 'image/jpeg',
          });
        expect(res.status).toBe(200);

        const photo = await download(data(res).photoUrl);
        const thumb = await download(data(res).photoThumbUrl);
        expect([photo.status, thumb.status]).toEqual([200, 200]);
        expect([photo.type, thumb.type]).toEqual(['image/webp', 'image/webp']);

        const photoMeta = await sharp(photo.body).metadata();
        const thumbMeta = await sharp(thumb.body).metadata();
        expect([photoMeta.width, photoMeta.height]).toEqual([512, 512]);
        expect([thumbMeta.width, thumbMeta.height]).toEqual([128, 128]);
        expect(photoMeta.exif).toBeUndefined();
        // Far smaller than the upload.
        expect(photo.body.length).toBeLessThan(cameraPhoto.length / 5);
      });

      it('is replaced through the edit route, and the old files are deleted', async () => {
        const before = data(
          await http().get(`/api/employees/${employeeId}`).set(auth('hr')),
        );

        // Same edit route, as multipart/form-data with the new photo.
        const res = await http()
          .patch(`/api/employees/${employeeId}`)
          .set(auth('hr'))
          .field('phone', '+8801799999999')
          .attach('photo', cameraPhoto, {
            filename: 'new.jpg',
            contentType: 'image/jpeg',
          });
        expect(res.status).toBe(200);
        expect(data(res).photoUrl).toMatch(/\.webp\?/);
        expect(data(res).phone).toBe('+8801799999999');
        expect((await download(before.photoUrl)).status).toBe(404);
        expect((await download(before.photoThumbUrl)).status).toBe(404);
      });

      it('rejects fakes, missing files and files over 10 MB', async () => {
        const fake = await http()
          .put('/api/employees/me/photo')
          .set(asEmployee())
          .attach('photo', Buffer.from('<svg onload="alert(1)"/>'), {
            filename: 'evil.png',
            contentType: 'image/png',
          });
        expect(fake.status).toBe(400);

        // A JPEG header followed by garbage: decoding fails.
        const corrupt = await http()
          .put('/api/employees/me/photo')
          .set(asEmployee())
          .attach(
            'photo',
            Buffer.concat([
              Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
              Buffer.alloc(64),
            ]),
            { filename: 'broken.jpg', contentType: 'image/jpeg' },
          );
        expect(corrupt.status).toBe(400);

        const missing = await http()
          .put('/api/employees/me/photo')
          .set(asEmployee())
          .field('nothing', 'here');
        expect(missing.status).toBe(400);

        const huge = await http()
          .put('/api/employees/me/photo')
          .set(asEmployee())
          .attach(
            'photo',
            Buffer.concat([cameraPhoto, Buffer.alloc(10 * 1024 * 1024)]),
            { filename: 'big.jpg', contentType: 'image/jpeg' },
          );
        expect(huge.status).toBe(413);
      });

      it('needs employees:write for someone else, and is audited', async () => {
        const accountant = await http()
          .patch(`/api/employees/${employeeId}`)
          .set(auth('accountant'))
          .attach('photo', cameraPhoto, {
            filename: 'x.jpg',
            contentType: 'image/jpeg',
          });
        expect(accountant.status).toBe(403);

        const history = data(
          await http()
            .get(`/api/employees/${employeeId}/history?limit=100`)
            .set(auth('hr')),
        ).items as { changes: { field: string }[] }[];
        const photoChanges = history.flatMap((e) =>
          e.changes.filter((c) => c.field === 'photo'),
        );
        expect(photoChanges.length).toBeGreaterThanOrEqual(2);
      });

      it('is removed, files included', async () => {
        const before = data(
          await http().get(`/api/employees/${employeeId}`).set(auth('hr')),
        );
        const res = await http()
          .delete('/api/employees/me/photo')
          .set(asEmployee());
        expect(res.status).toBe(200);
        expect(data(res)).toMatchObject({
          photoUrl: null,
          photoThumbUrl: null,
        });
        expect((await download(before.photoThumbUrl)).status).toBe(404);
      });
    });

    it('blocks the department from being deleted while in use', async () => {
      const res = await http()
        .delete(`/api/departments/${ids.department}`)
        .set(auth('superAdmin'));
      expect(res.status).toBe(409);
    });

    it('is deactivated: signed out at once, still listed, then reactivated', async () => {
      const off = await http()
        .patch(`/api/employees/${employeeId}`)
        .set(auth('manager'))
        .send({ isActive: false });
      expect(off.status).toBe(200);
      expect(data(off).isActive).toBe(false);

      const me = await http()
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${employeeToken}`);
      expect(me.status).toBe(401);
      expect(
        (
          await http()
            .post('/api/auth/login')
            .send({ email: emailFor('nadia'), password: 'Nadia@Pass123' })
        ).status,
      ).toBe(401);
      const inactive = await http()
        .get(`/api/employees?search=${tag}-nadia&isActive=false`)
        .set(auth('manager'));
      expect(data(inactive).items).toHaveLength(1);

      // No new set-password link while inactive.
      expect(
        (
          await http()
            .post(`/api/employees/${employeeId}/invite`)
            .set(auth('manager'))
        ).status,
      ).toBe(400);

      const on = await http()
        .patch(`/api/employees/${employeeId}`)
        .set(auth('manager'))
        .send({ isActive: true });
      expect(data(on).isActive).toBe(true);
      const login = await http()
        .post('/api/auth/login')
        .send({ email: emailFor('nadia'), password: 'Nadia@Pass123' });
      expect(login.status).toBe(200);
      employeeToken = data(login).accessToken;
    });

    it('can be sent a new set-password link', async () => {
      const before = sentMail.length;
      const res = await http()
        .post(`/api/employees/${employeeId}/invite`)
        .set(auth('manager'));
      expect(res.status).toBe(202);
      expect(sentMail.slice(before).map((m) => m.to)).toEqual([
        emailFor('nadia'),
      ]);
    });

    it('needs employees:delete, which the manager lacks', async () => {
      const res = await http()
        .delete(`/api/employees/${employeeId}`)
        .set(auth('manager'));
      expect(res.status).toBe(403);
    });

    it('is deleted, which signs them out at once', async () => {
      const res = await http()
        .delete(`/api/employees/${employeeId}`)
        .set(auth('superAdmin'));
      expect(res.status).toBe(204);

      expect(
        (
          await http()
            .get('/api/auth/me')
            .set('Authorization', `Bearer ${employeeToken}`)
        ).status,
      ).toBe(401);
      expect(
        (
          await http()
            .post('/api/auth/login')
            .send({ email: emailFor('nadia'), password: 'Nadia@Pass123' })
        ).status,
      ).toBe(401);
      expect(
        (
          await http()
            .get(`/api/employees/${employeeId}`)
            .set(auth('superAdmin'))
        ).status,
      ).toBe(404);
    });

    it('keeps the email of a deleted employee reserved', async () => {
      const res = await http()
        .post('/api/employees')
        .set(auth('superAdmin'))
        .send(newEmployee('nadia'));
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/deleted employee/);
    });

    it('lists deleted employees and restores them', async () => {
      const deleted = await http()
        .get(`/api/employees?deleted=true&search=${tag}-nadia`)
        .set(auth('hr'));
      expect(data(deleted).items.map((e: { id: string }) => e.id)).toEqual([
        employeeId,
      ]);

      const restored = await http()
        .post(`/api/employees/${employeeId}/restore`)
        .set(auth('hr'));
      expect(restored.status).toBe(200);
      expect(data(restored).isActive).toBe(true);

      // Same password as before deletion.
      const login = await http()
        .post('/api/auth/login')
        .send({ email: emailFor('nadia'), password: 'Nadia@Pass123' });
      expect(login.status).toBe(200);

      const again = await http()
        .post(`/api/employees/${employeeId}/restore`)
        .set(auth('hr'));
      expect(again.status).toBe(404);

      const history = await http()
        .get(`/api/employees/${employeeId}/history`)
        .set(auth('hr'));
      expect(
        data(history)
          .items.slice(0, 2)
          .map((e: { action: string }) => e.action),
      ).toEqual(['RESTORED', 'DELETED']);
    });
  });

  describe('branch scope and escalation', () => {
    let ctgEmployeeId: string;

    beforeAll(async () => {
      const res = await http()
        .post('/api/employees')
        .set(auth('superAdmin'))
        .send(newEmployee('ctg', { branchIds: [ids.branch['CTG-01']] }));
      ctgEmployeeId = data(res).id;
    });

    it('hides employees of other branches from the manager', async () => {
      const list = await http()
        .get(`/api/employees?search=e2e-${tag}&limit=100`)
        .set(auth('manager'));
      expect(
        data(list).items.find((e: { id: string }) => e.id === ctgEmployeeId),
      ).toBeUndefined();

      const one = await http()
        .get(`/api/employees/${ctgEmployeeId}`)
        .set(auth('manager'));
      expect(one.status).toBe(404);
    });

    it('lets branch-wide users see every branch', async () => {
      const res = await http()
        .get(`/api/employees/${ctgEmployeeId}`)
        .set(auth('accountant'));
      expect(res.status).toBe(200);
    });

    it('stops the manager from hiring into another branch', async () => {
      const res = await http()
        .post('/api/employees')
        .set(auth('manager'))
        .send(newEmployee('x1', { branchIds: [ids.branch['CTG-01']] }));
      expect(res.status).toBe(403);
    });

    it('stops the manager from giving a role above their own', async () => {
      const res = await http()
        .post('/api/employees')
        .set(auth('manager'))
        .send(newEmployee('x2', { roleId: ids.role['Accountant'] }));
      expect(res.status).toBe(403);
    });

    it('lets the manager hire a cashier into their branch', async () => {
      const res = await http()
        .post('/api/employees')
        .set(auth('manager'))
        .send(newEmployee('hire', { branchIds: [ids.branch['DHN-01']] }));
      expect(res.status).toBe(201);
    });

    it('stops the manager from editing someone above them', async () => {
      const accountant = await prisma.user.findUniqueOrThrow({
        where: { email: ACCOUNTS.accountant.email },
      });
      const edit = await http()
        .patch(`/api/employees/${accountant.id}`)
        .set(auth('manager'))
        .send({ name: 'Renamed' });
      expect(edit.status).toBe(403);
    });

    it('lets people edit only their own contact details', async () => {
      const hr = await prisma.user.findUniqueOrThrow({
        where: { email: ACCOUNTS.hr.email },
      });
      const raise = await http()
        .patch(`/api/employees/${hr.id}`)
        .set(auth('hr'))
        .send({ salary: '999999' });
      expect(raise.status).toBe(403);
      expect(raise.body.message).toMatch(/your own salary/);

      const phone = await http()
        .patch(`/api/employees/${hr.id}`)
        .set(auth('hr'))
        .send({ phone: '+8801700000004' });
      expect(phone.status).toBe(200);
    });

    it('stops anyone from deleting themselves', async () => {
      const me = data(await http().get('/api/auth/me').set(auth('superAdmin')));
      const res = await http()
        .delete(`/api/employees/${me.id}`)
        .set(auth('superAdmin'));
      expect(res.status).toBe(400);
    });
  });

  describe('employee statuses', () => {
    const code = `E2E_${tag.toUpperCase()}`;
    let statusId: string;

    it('are created with a label and a normalized code key', async () => {
      const res = await http()
        .post('/api/employee-statuses')
        .set(auth('superAdmin'))
        .send({
          label: `E2E ${tag} On Leave`,
          code: ` ${code.toLowerCase()} on-leave `,
        });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        label: `E2E ${tag} On Leave`,
        code: `${code}_ON_LEAVE`,
        employeeCount: 0,
      });
      statusId = data(res).id;
    });

    it('reject a duplicate code or label and a malformed code', async () => {
      const dupCode = await http()
        .post('/api/employee-statuses')
        .set(auth('superAdmin'))
        .send({ label: `E2E ${tag} other`, code: `${code}_ON_LEAVE` });
      expect(dupCode.status).toBe(409);

      const dupLabel = await http()
        .post('/api/employee-statuses')
        .set(auth('superAdmin'))
        .send({ label: `E2E ${tag} On Leave`, code: `${code}_X` });
      expect(dupLabel.status).toBe(409);

      const bad = await http()
        .post('/api/employee-statuses')
        .set(auth('superAdmin'))
        .send({ label: `E2E ${tag} bad`, code: '1st!' });
      expect(bad.status).toBe(400);
    });

    it('are listed for the form, and can be renamed', async () => {
      const list = await http()
        .get('/api/employee-statuses?limit=100')
        .set(auth('manager'));
      expect(list.status).toBe(200);
      expect(data(list).items.map((s: { code: string }) => s.code)).toEqual(
        expect.arrayContaining(['PERMANENT', 'PROBATION']),
      );

      const res = await http()
        .patch(`/api/employee-statuses/${statusId}`)
        .set(auth('superAdmin'))
        .send({ label: `E2E ${tag} Leave` });
      expect(data(res).label).toBe(`E2E ${tag} Leave`);

      const denied = await http()
        .post('/api/employee-statuses')
        .set(auth('manager'))
        .send({ label: 'Nope', code: 'NOPE' });
      expect(denied.status).toBe(403);
    });

    it('cannot be deleted while in use', async () => {
      const probation = await http()
        .delete(`/api/employee-statuses/${ids.status['PROBATION']}`)
        .set(auth('superAdmin'));
      expect(probation.status).toBe(409);

      const unused = await http()
        .delete(`/api/employee-statuses/${statusId}`)
        .set(auth('superAdmin'));
      expect(unused.status).toBe(204);
    });
  });

  it('accepts the Others gender and no shops from the super admin', async () => {
    const res = await http()
      .post('/api/employees')
      .set(auth('superAdmin'))
      .send(newEmployee('other', { gender: 'OTHER', branchIds: undefined }));
    expect(res.status).toBe(201);
    expect(data(res)).toMatchObject({ gender: 'OTHER', branches: [] });

    // A branch manager must put new staff in one of their own branches.
    const scoped = await http()
      .post('/api/employees')
      .set(auth('manager'))
      .send(newEmployee('noshop', { branchIds: [] }));
    expect(scoped.status).toBe(400);
  });

  it('rejects null for fields that cannot be cleared, and clears those that can', async () => {
    const created = await http()
      .post('/api/employees')
      .set(auth('superAdmin'))
      .send(newEmployee('nulls', { workShiftId: ids.workShift }));
    expect(created.status).toBe(201);
    const id = data(created).id;

    for (const field of [
      'roleId',
      'name',
      'email',
      'statusId',
      'departmentId',
      'isActive',
      'branchIds',
    ]) {
      const res = await http()
        .patch(`/api/employees/${id}`)
        .set(auth('superAdmin'))
        .send({ [field]: null });
      expect(res.status, field).toBe(400);
      expect(JSON.stringify(res.body.message), field).toContain(field);
    }

    const cleared = await http()
      .patch(`/api/employees/${id}`)
      .set(auth('superAdmin'))
      .send({ phone: null, workShiftId: null, salary: null });
    expect(cleared.status).toBe(200);
    expect(data(cleared)).toMatchObject({
      phone: null,
      workShift: null,
      salary: null,
    });
  });

  it('keeps weekly days off of their own, over time', async () => {
    const created = await http()
      .post('/api/employees')
      .set(auth('superAdmin'))
      .send(newEmployee('daysoff', { weekendDays: ['MONDAY', 'SUNDAY'] }));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(data(created)).toMatchObject({
      weekendDays: ['SUNDAY', 'MONDAY'],
      weekendDaysSince: '2026-10-01',
    });
    const { id } = data(created);
    const patch = (body: object, who: Who = 'superAdmin') =>
      http().patch(`/api/employees/${id}`).set(auth(who)).send(body);
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
    }).format(new Date());

    const none = await patch({ weekendDays: [] });
    expect(data(none)).toMatchObject({
      weekendDays: [],
      weekendDaysSince: today,
    });
    const dated = await patch({
      weekendDays: ['FRIDAY'],
      weekendDaysFrom: '2026-11-01',
    });
    expect(data(dated)).toMatchObject({
      weekendDays: ['FRIDAY'],
      weekendDaysSince: '2026-11-01',
    });
    // What comes after the first change was replaced, what was before stays.
    const rows = () =>
      prisma.employeeDaysOff.count({ where: { employeeId: id } });
    expect(await rows()).toBe(2);
    // The whole form again, and other fields alone, change nothing.
    await patch({ weekendDays: ['FRIDAY'], name: 'E2E days off' });
    await patch({ phone: '+8801722222222' });
    expect(await rows()).toBe(2);

    const shift = await patch({ weekendDays: null });
    expect(data(shift)).toMatchObject({
      weekendDays: null,
      weekendDaysSince: today,
    });
    const list = await http()
      .get(`/api/employees?search=${emailFor('daysoff')}`)
      .set(auth('superAdmin'));
    expect(data(list).items[0]).toHaveProperty('weekendDays', null);

    for (const body of [
      { weekendDays: ['FUNDAY'] },
      { weekendDays: ['FRIDAY', 'FRIDAY'] },
      { weekendDays: 'x' },
      { weekendDays: ['FRIDAY'], weekendDaysFrom: '2026-09-30' },
      { weekendDays: ['FRIDAY'], weekendDaysFrom: '2999-01-01' },
      { weekendDays: ['FRIDAY'], weekendDaysFrom: '2026-13-01' },
      { weekendDaysFrom: '2026-11-01' },
    ]) {
      const res = await patch(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const history = await http()
      .get(`/api/employees/${id}/history`)
      .set(auth('superAdmin'));
    expect(JSON.stringify(data(history))).toContain('FRIDAY (from 2026-11-01)');

    // An earlier joining date takes the first days off with it.
    expect((await patch({ joiningDate: '2026-09-01' })).status).toBe(200);
    expect(
      await prisma.employeeDaysOff.findFirst({
        where: { employeeId: id },
        orderBy: { startDate: 'asc' },
      }),
    ).toMatchObject({ startDate: new Date('2026-09-01') });

    // As a form: empty is the shift's, [] is none.
    const form = (value: string) =>
      http()
        .patch(`/api/employees/${id}`)
        .set(auth('superAdmin'))
        .field('weekendDays', value);
    expect(data(await form('["SUNDAY"]')).weekendDays).toEqual(['SUNDAY']);
    expect(data(await form('')).weekendDays).toBeNull();
    expect(data(await form('[]')).weekendDays).toEqual([]);
    expect(data(await form('MONDAY')).weekendDays).toEqual(['MONDAY']);
  });

  it('creates an employee from multipart/form-data with a photo, in one request', async () => {
    const PNG = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    // Everything a browser FormData sends is text.
    const res = await http()
      .post('/api/employees')
      .set(auth('superAdmin'))
      .field('name', 'E2E form')
      .field('email', emailFor('form'))
      .field('phone', '')
      .field('gender', 'MALE')
      .field('designationId', ids.designation)
      .field('departmentId', ids.department)
      .field('statusId', ids.status['PERMANENT'])
      .field('workShiftId', ids.workShift)
      .field('joiningDate', '2026-11-15')
      .field('salary', '30000.50')
      .field('isActive', 'false')
      .field('roleId', ids.role[staffRole])
      .field('branchIds', ids.branch['GUL-01'])
      .field('branchIds', ids.branch['DHN-01'])
      .attach('photo', PNG, { filename: 'form.png', contentType: 'image/png' });
    expect(res.status).toBe(201);
    expect(data(res)).toMatchObject({
      name: 'E2E form',
      phone: null,
      isActive: false,
      salary: '30000.50',
      workShift: { id: ids.workShift },
      branches: [{ code: 'DHN-01' }, { code: 'GUL-01' }],
    });
    expect((await fetch(data(res).photoUrl)).status).toBe(200);
    const id = data(res).id as string;

    // branchIds[] and a JSON array work too; an empty workShiftId clears it;
    // removePhoto=true removes the photo.
    const edited = await http()
      .patch(`/api/employees/${id}`)
      .set(auth('superAdmin'))
      .field('branchIds[]', ids.branch['CTG-01'])
      .field('workShiftId', '')
      .field('removePhoto', 'true');
    expect(edited.status).toBe(200);
    expect(data(edited)).toMatchObject({
      branches: [{ code: 'CTG-01' }],
      workShift: null,
      photoUrl: null,
    });

    const json = await http()
      .patch(`/api/employees/${id}`)
      .set(auth('superAdmin'))
      .field('branchIds', JSON.stringify([ids.branch['GUL-01']]));
    expect(data(json).branches).toEqual([
      expect.objectContaining({ code: 'GUL-01' }),
    ]);

    // An empty salary field is ignored: it does not clear the salary, and a
    // user without salaries:write is not refused for it.
    const manager = await http()
      .patch(`/api/employees/${id}`)
      .set(auth('manager'))
      .field('salary', '')
      .field('name', 'E2E form 2');
    expect(manager.status).toBe(200);
    const after = data(
      await http().get(`/api/employees/${id}`).set(auth('hr')),
    );
    expect(after).toMatchObject({ name: 'E2E form 2', salary: '30000.50' });

    const both = await http()
      .patch(`/api/employees/${id}`)
      .set(auth('superAdmin'))
      .field('removePhoto', 'true')
      .attach('photo', PNG, { filename: 'x.png', contentType: 'image/png' });
    expect(both.status).toBe(400);
  });

  it('validates the form', async () => {
    const cases = [
      { salary: '12.345' },
      { salary: -5 },
      { joiningDate: '2026-02-30' },
      { joiningDate: '01/10/2026' },
      { gender: 'UNKNOWN' },
      { statusId: 'PROBATION' },
      { statusId: '00000000-0000-4000-8000-000000000000' },
      { workShiftId: '00000000-0000-4000-8000-000000000000' },
      { isActive: 'yes' },
      { email: 'not-an-email' },
    ];
    for (const override of cases) {
      const res = await http()
        .post('/api/employees')
        .set(auth('superAdmin'))
        .send(newEmployee('invalid', override));
      expect(res.status, JSON.stringify(override)).toBe(400);
    }
  });
});
