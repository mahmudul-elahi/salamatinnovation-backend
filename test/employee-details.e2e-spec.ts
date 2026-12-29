import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { hash } from '@node-rs/bcrypt';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import {
  previousDay,
  toCalendarDate,
  todayIn,
} from '../src/common/time/calendar-date.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { MailService } from '../src/infrastructure/mail/mail.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). The Store Manager (manager@) has employees:read and
// employees:write but no salary, sensitive-data or document permissions.

const ACCOUNTS = {
  superAdmin: {
    email: 'admin@salamatinnovation.com',
    password: 'Admin@123456',
  },
  manager: {
    email: 'manager@salamatinnovation.com',
    password: 'Manager@123456',
  },
};
type Who = keyof typeof ACCOUNTS;

/** Today as the API sees it (APP_TIMEZONE defaults to Asia/Dhaka). */
const today = todayIn(process.env.APP_TIMEZONE ?? 'Asia/Dhaka');
const TODAY = toCalendarDate(today);
const YESTERDAY = toCalendarDate(previousDay(today));

// A minimal PDF and PNG: enough for the type check, which reads the bytes.
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('Employee details (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens = {} as Record<Who, string>;
  const ids = {
    branch: {} as Record<string, string>,
    role: {} as Record<string, string>,
    departments: [] as string[],
    designations: [] as string[],
    status: {} as Record<string, string>,
  };
  const tag = randomBytes(3).toString('hex');
  const emailFor = (who: string) => `e2e-${tag}-${who}@example.com`;
  let employeeId = '';

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const as = (who: Who) => ({ Authorization: `Bearer ${tokens[who]}` });
  const jobHistory = async (who: Who = 'superAdmin') =>
    data(
      await http().get(`/api/employees/${employeeId}/job-history`).set(as(who)),
    );
  const changeJob = (body: Record<string, unknown>, who: Who = 'superAdmin') =>
    http()
      .post(`/api/employees/${employeeId}/job-history`)
      .set(as(who))
      .send(body);
  const dates = (rows: { startDate: string; endDate: string | null }[]) =>
    rows.map((r) => [r.startDate, r.endDate]);

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue({ isConfigured: () => true, send: async () => undefined })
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
    for (const r of await prisma.role.findMany()) ids.role[r.name] = r.id;
    for (const s of await prisma.employeeStatus.findMany()) {
      ids.status[s.code] = s.id;
    }
    // Lookups of our own, so other suites' renames cannot interfere.
    for (const n of [1, 2, 3]) {
      const dep = await prisma.department.create({
        data: { name: `E2E ${tag} Dept ${n}` },
      });
      const des = await prisma.designation.create({
        data: { name: `E2E ${tag} Title ${n}` },
      });
      ids.departments.push(dep.id);
      ids.designations.push(des.id);
    }

    const res = await http()
      .post('/api/employees')
      .set(as('superAdmin'))
      .send({
        name: 'E2E Details',
        email: emailFor('details'),
        gender: 'FEMALE',
        designationId: ids.designations[0],
        departmentId: ids.departments[0],
        statusId: ids.status['PROBATION'],
        joiningDate: '2026-01-15',
        salary: '20000',
        roleId: ids.role['Cashier'],
        branchIds: [ids.branch['GUL-01']],
      });
    expect(res.status).toBe(201);
    employeeId = data(res).id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { startsWith: `e2e-${tag}-` } },
    });
    await prisma.department.deleteMany({
      where: { name: { startsWith: `E2E ${tag}` } },
    });
    await prisma.designation.deleteMany({
      where: { name: { startsWith: `E2E ${tag}` } },
    });
    await app.close();
  });

  describe('job history', () => {
    it('starts on the joining date with every current value', async () => {
      const history = await jobHistory();
      expect(history.departments).toEqual([
        expect.objectContaining({
          refId: ids.departments[0],
          name: `E2E ${tag} Dept 1`,
          startDate: '2026-01-15',
          endDate: null,
          isCurrent: true,
        }),
      ]);
      expect(history.designations).toHaveLength(1);
      expect(history.statuses).toHaveLength(1);
      expect(history.salaries).toEqual([
        expect.objectContaining({ amount: '20000.00', isCurrent: true }),
      ]);
    });

    it('hides salaries without salaries:read', async () => {
      const history = await jobHistory('manager');
      expect(history.salaries).toBeNull();
      expect(history.departments).toHaveLength(1);
    });

    it('takes a back-dated change: the old row ends the day before', async () => {
      const res = await changeJob({
        type: 'DESIGNATION',
        refId: ids.designations[1],
        startDate: '2026-06-01',
        remarks: 'Promoted after review',
      });
      expect(res.status).toBe(200);
      expect(dates(data(res).designations)).toEqual([
        ['2026-06-01', null],
        ['2026-01-15', '2026-05-31'],
      ]);
      expect(data(res).designations).toMatchObject([
        { remarks: 'Promoted after review' },
        { remarks: null },
      ]);
      // The employee's current designation follows.
      const employee = await http()
        .get(`/api/employees/${employeeId}`)
        .set(as('superAdmin'));
      expect(data(employee).designation.id).toBe(ids.designations[1]);
    });

    it('refuses dates before the current value, before joining or in the future', async () => {
      const before = await changeJob({
        type: 'DESIGNATION',
        refId: ids.designations[2],
        startDate: '2026-05-01',
      });
      expect(before.status).toBe(400);
      expect(before.body.message).toMatch(/started on 2026-06-01/);

      const beforeJoining = await changeJob({
        type: 'DEPARTMENT',
        refId: ids.departments[1],
        startDate: '2026-01-01',
      });
      expect(beforeJoining.status).toBe(400);
      expect(beforeJoining.body.message).toMatch(/joining date/);

      const future = await changeJob({
        type: 'DEPARTMENT',
        refId: ids.departments[1],
        startDate: '2099-01-01',
      });
      expect(future.status).toBe(400);
      expect(future.body.message).toMatch(/future/);
    });

    it('refuses the value it already has', async () => {
      const res = await changeJob({
        type: 'DESIGNATION',
        refId: ids.designations[1],
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/already/);
    });

    it('corrects the current value on its own start day', async () => {
      const res = await changeJob({
        type: 'DESIGNATION',
        refId: ids.designations[2],
        startDate: '2026-06-01',
      });
      expect(res.status).toBe(200);
      expect(
        data(res).designations.map((r: { refId: string }) => r.refId),
      ).toEqual([ids.designations[2], ids.designations[0]]);
    });

    it('undoes a change by going back to the previous value on that day', async () => {
      const res = await changeJob({
        type: 'DESIGNATION',
        refId: ids.designations[0],
        startDate: '2026-06-01',
      });
      expect(res.status).toBe(200);
      expect(data(res).designations).toEqual([
        expect.objectContaining({
          refId: ids.designations[0],
          startDate: '2026-01-15',
          endDate: null,
          isCurrent: true,
        }),
      ]);
    });

    it('needs salaries:write for a salary change', async () => {
      const denied = await changeJob(
        { type: 'SALARY', amount: '25000' },
        'manager',
      );
      expect(denied.status).toBe(403);

      const res = await changeJob({
        type: 'SALARY',
        amount: '25000.50',
        startDate: '2026-07-01',
      });
      expect(res.status).toBe(200);
      expect(
        data(res).salaries.map((r: { amount: string }) => r.amount),
      ).toEqual(['25000.50', '20000.00']);
      const employee = await http()
        .get(`/api/employees/${employeeId}`)
        .set(as('superAdmin'));
      expect(data(employee).salary).toBe('25000.50');
    });

    it('records an edit through PATCH /employees as a change starting today', async () => {
      const res = await http()
        .patch(`/api/employees/${employeeId}`)
        .set(as('superAdmin'))
        .send({ departmentId: ids.departments[1] });
      expect(res.status).toBe(200);
      const history = await jobHistory();
      expect(dates(history.departments)).toEqual([
        [TODAY, null],
        ['2026-01-15', YESTERDAY],
      ]);
      expect(history.departments[0]).toMatchObject({
        refId: ids.departments[1],
        recordedBy: { name: expect.any(String) },
      });
    });

    it('moves the first rows with the joining date, but not past a change', async () => {
      const moved = await http()
        .patch(`/api/employees/${employeeId}`)
        .set(as('superAdmin'))
        .send({ joiningDate: '2026-01-10' });
      expect(moved.status).toBe(200);
      const history = await jobHistory();
      expect(history.departments.at(-1).startDate).toBe('2026-01-10');
      expect(history.statuses[0].startDate).toBe('2026-01-10');

      const tooLate = await http()
        .patch(`/api/employees/${employeeId}`)
        .set(as('superAdmin'))
        .send({ joiningDate: TODAY });
      expect(tooLate.status).toBe(400);
      expect(tooLate.body.message).toMatch(/first change of department/);
    });

    it('is not editable on your own record', async () => {
      const manager = await prisma.user.findUniqueOrThrow({
        where: { email: ACCOUNTS.manager.email },
      });
      const res = await http()
        .post(`/api/employees/${manager.id}/job-history`)
        .set(as('manager'))
        .send({ type: 'DEPARTMENT', refId: ids.departments[2] });
      expect(res.status).toBe(403);
    });
  });

  describe('personal details', () => {
    it('start empty', async () => {
      const res = await http()
        .get(`/api/employees/${employeeId}/personal`)
        .set(as('superAdmin'));
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        dateOfBirth: null,
        nidNo: null,
        sensitiveHidden: false,
      });
    });

    it('are saved, NID and TIN included, by someone allowed to see them', async () => {
      const res = await http()
        .patch(`/api/employees/${employeeId}/personal`)
        .set(as('superAdmin'))
        .send({
          dateOfBirth: '1995-04-20',
          bloodGroup: 'b+',
          maritalStatus: 'Single',
          nidNo: '1995123456789',
          tinNo: '123456789012',
          phoneCountry: 'bd',
        });
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        dateOfBirth: '1995-04-20',
        bloodGroup: 'B+',
        nidNo: '1995123456789',
        phoneCountry: 'BD',
      });
    });

    it('hide NID and TIN without employees:read_sensitive', async () => {
      const res = await http()
        .get(`/api/employees/${employeeId}/personal`)
        .set(as('manager'));
      expect(data(res)).toMatchObject({
        dateOfBirth: '1995-04-20',
        nidNo: null,
        tinNo: null,
        sensitiveHidden: true,
      });
      const set = await http()
        .patch(`/api/employees/${employeeId}/personal`)
        .set(as('manager'))
        .send({ nidNo: '999' });
      expect(set.status).toBe(403);
      // Other fields are fine, and leave NID alone.
      const other = await http()
        .patch(`/api/employees/${employeeId}/personal`)
        .set(as('manager'))
        .send({ religion: 'Islam', maritalStatus: '' });
      expect(other.status).toBe(200);
      expect(data(other).maritalStatus).toBeNull();
      const row = await prisma.employeePersonal.findUniqueOrThrow({
        where: { employeeId },
      });
      // Stored encrypted, never as typed.
      expect(row.nidNo).toMatch(/^v1\./);
      expect(row.nidNo).not.toContain('1995123456789');
    });

    it('keep NID changes out of the history for those who cannot see them', async () => {
      const fieldsFor = async (who: Who) => {
        const res = await http()
          .get(`/api/employees/${employeeId}/history`)
          .query({ limit: 100 })
          .set(as(who));
        return data(res).items.flatMap((e: { changes: { field: string }[] }) =>
          e.changes.map((c) => c.field),
        );
      };
      expect(await fieldsFor('superAdmin')).toContain('nidNo');
      const managerFields = await fieldsFor('manager');
      expect(managerFields).toContain('religion');
      expect(managerFields).not.toContain('nidNo');
    });

    it('keep only the last four digits of NID and TIN in the history', async () => {
      const res = await http()
        .get(`/api/employees/${employeeId}/history`)
        .query({ limit: 100 })
        .set(as('superAdmin'));
      const changes = data(res).items.flatMap(
        (e: { changes: { field: string; newValue: string | null }[] }) =>
          e.changes,
      );
      expect(changes).toContainEqual(
        expect.objectContaining({ field: 'nidNo', newValue: '••••6789' }),
      );
      expect(JSON.stringify(changes)).not.toContain('1995123456789');

      // A new number with the same last four digits is still recorded.
      await http()
        .patch(`/api/employees/${employeeId}/personal`)
        .set(as('superAdmin'))
        .send({ nidNo: '2000000006789' });
      const after = await http()
        .get(`/api/employees/${employeeId}/history`)
        .query({ limit: 5 })
        .set(as('superAdmin'));
      expect(data(after).items[0].changes).toContainEqual({
        field: 'nidNo',
        oldValue: '••••6789',
        newValue: '••••6789 (changed)',
      });
      const personal = await http()
        .get(`/api/employees/${employeeId}/personal`)
        .set(as('superAdmin'));
      expect(data(personal).nidNo).toBe('2000000006789');
    });

    it('validate their fields', async () => {
      const res = await http()
        .patch(`/api/employees/${employeeId}/personal`)
        .set(as('superAdmin'))
        .send({ bloodGroup: 'C+', dateOfBirth: '1995-02-30' });
      expect(res.status).toBe(400);
    });
  });

  describe('addresses', () => {
    it('are set, replaced and removed one at a time', async () => {
      const set = await http()
        .put(`/api/employees/${employeeId}/addresses`)
        .set(as('manager'))
        .send({
          present: {
            address: 'House 12, Road 5',
            area: 'Gulshan',
            thana: 'Badda',
            district: 'Dhaka',
          },
          permanent: { address: 'Village Char', district: 'Barishal' },
        });
      expect(set.status).toBe(200);
      expect(data(set)).toMatchObject({
        present: {
          address: 'House 12, Road 5',
          area: 'Gulshan',
          thana: 'Badda',
          country: null,
        },
        permanent: {
          address: 'Village Char',
          thana: null,
          district: 'Barishal',
        },
      });

      const removed = await http()
        .put(`/api/employees/${employeeId}/addresses`)
        .set(as('manager'))
        .send({ present: null });
      expect(data(removed)).toMatchObject({
        present: null,
        permanent: { address: 'Village Char' },
      });

      const bad = await http()
        .put(`/api/employees/${employeeId}/addresses`)
        .set(as('manager'))
        .send({ present: { area: 'No address line' } });
      expect(bad.status).toBe(400);
    });
  });

  describe('emergency contacts', () => {
    let contactId = '';

    it('are added, edited, listed and removed', async () => {
      const add = await http()
        .post(`/api/employees/${employeeId}/emergency-contacts`)
        .set(as('manager'))
        .send({
          name: 'Karim Uddin',
          relation: 'Brother',
          phone: '+8801812345678',
        });
      expect(add.status).toBe(201);
      contactId = data(add).id;
      await http()
        .post(`/api/employees/${employeeId}/emergency-contacts`)
        .set(as('manager'))
        .send({ name: 'Rina Akter', relation: 'Mother' });

      const edit = await http()
        .patch(`/api/employees/${employeeId}/emergency-contacts/${contactId}`)
        .set(as('manager'))
        .send({ email: 'KARIM@example.com', phone: null });
      expect(data(edit)).toMatchObject({
        name: 'Karim Uddin',
        email: 'karim@example.com',
        phone: null,
      });

      const list = await http()
        .get(`/api/employees/${employeeId}/emergency-contacts`)
        .set(as('manager'));
      expect(data(list).map((c: { name: string }) => c.name)).toEqual([
        'Karim Uddin',
        'Rina Akter',
      ]);

      const remove = await http()
        .delete(`/api/employees/${employeeId}/emergency-contacts/${contactId}`)
        .set(as('manager'));
      expect(remove.status).toBe(204);
      const again = await http()
        .delete(`/api/employees/${employeeId}/emergency-contacts/${contactId}`)
        .set(as('manager'));
      expect(again.status).toBe(404);
    });

    it('cannot be reached through another employee', async () => {
      const [contact] = await prisma.employeeContact.findMany({
        where: { employeeId },
      });
      const manager = await prisma.user.findUniqueOrThrow({
        where: { email: ACCOUNTS.manager.email },
      });
      const res = await http()
        .patch(`/api/employees/${manager.id}/emergency-contacts/${contact.id}`)
        .set(as('superAdmin'))
        .send({ name: 'Hijack' });
      expect(res.status).toBe(404);
    });
  });

  describe('documents', () => {
    let documents: { id: string; url: string; fileName: string }[] = [];

    it('are uploaded several at once, checked by content', async () => {
      const res = await http()
        .post(`/api/employees/${employeeId}/documents`)
        .set(as('superAdmin'))
        .field('name', 'NID copy')
        .attach('files', PDF, {
          filename: 'nid front.pdf',
          contentType: 'application/pdf',
        })
        .attach('files', PNG, {
          filename: 'nid-back.png',
          contentType: 'image/png',
        });
      expect(res.status).toBe(201);
      documents = data(res);
      expect(documents).toEqual([
        expect.objectContaining({
          name: 'NID copy',
          fileName: 'nid front.pdf',
          mimeType: 'application/pdf',
          size: PDF.length,
          addedBy: expect.objectContaining({ name: expect.any(String) }),
        }),
        expect.objectContaining({
          fileName: 'nid-back.png',
          mimeType: 'image/png',
        }),
      ]);
    });

    it('download under their own name, as attachments', async () => {
      const res = await fetch(documents[0].url);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('application/pdf');
      expect(res.headers.get('content-disposition')).toMatch(
        /^attachment; filename="nid front\.pdf"/,
      );
      expect(Buffer.from(await res.arrayBuffer())).toEqual(PDF);
    });

    it('refuse files that are not what they claim, saving nothing', async () => {
      const before = await prisma.employeeDocument.count({
        where: { employeeId },
      });
      const res = await http()
        .post(`/api/employees/${employeeId}/documents`)
        .set(as('superAdmin'))
        .field('name', 'Contract')
        .attach('files', PDF, {
          filename: 'ok.pdf',
          contentType: 'application/pdf',
        })
        .attach('files', Buffer.from('<html><script>alert(1)</script>'), {
          filename: 'contract.pdf',
          contentType: 'application/pdf',
        });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/contract\.pdf/);
      expect(
        await prisma.employeeDocument.count({ where: { employeeId } }),
      ).toBe(before);

      const none = await http()
        .post(`/api/employees/${employeeId}/documents`)
        .set(as('superAdmin'))
        .field('name', 'Nothing');
      expect(none.status).toBe(400);
    });

    it('need the document permissions, which the manager lacks', async () => {
      const list = await http()
        .get(`/api/employees/${employeeId}/documents`)
        .set(as('manager'));
      expect(list.status).toBe(403);
      const upload = await http()
        .post(`/api/employees/${employeeId}/documents`)
        .set(as('manager'))
        .field('name', 'X')
        .attach('files', PDF, { filename: 'x.pdf' });
      expect(upload.status).toBe(403);
    });

    it('are listed newest first and deleted with their file', async () => {
      const list = await http()
        .get(`/api/employees/${employeeId}/documents`)
        .set(as('superAdmin'));
      expect(data(list)).toHaveLength(2);

      const res = await http()
        .delete(`/api/employees/${employeeId}/documents/${documents[0].id}`)
        .set(as('superAdmin'));
      expect(res.status).toBe(204);
      expect((await fetch(documents[0].url)).status).toBe(404);
      const after = await http()
        .get(`/api/employees/${employeeId}/documents`)
        .set(as('superAdmin'));
      expect(data(after).map((d: { id: string }) => d.id)).toEqual([
        documents[1].id,
      ]);
    });

    it('are in the history only for document readers', async () => {
      const fieldsFor = async (who: Who) => {
        const res = await http()
          .get(`/api/employees/${employeeId}/history`)
          .query({ limit: 100 })
          .set(as(who));
        return data(res).items.flatMap((e: { changes: { field: string }[] }) =>
          e.changes.map((c) => c.field),
        );
      };
      expect(await fieldsFor('superAdmin')).toContain('document');
      expect(await fieldsFor('manager')).not.toContain('document');
    });
  });

  describe('your own record', () => {
    let ownToken = '';

    beforeAll(async () => {
      // The test employee signs in (a password set directly, no email).
      await prisma.user.update({
        where: { id: employeeId },
        data: { password: await hash('Own@123456') },
      });
      const login = await http()
        .post('/api/auth/login')
        .send({ email: emailFor('details'), password: 'Own@123456' });
      expect(login.status).toBe(200);
      ownToken = data(login).accessToken;
    });

    const own = (path: string) =>
      http()
        .get(`/api/employees/me/${path}`)
        .set({ Authorization: `Bearer ${ownToken}` });

    it('can be read without any permission, NID and salary included', async () => {
      const personal = await own('personal');
      expect(personal.status).toBe(200);
      expect(data(personal)).toMatchObject({
        nidNo: '2000000006789',
        sensitiveHidden: false,
      });

      const history = await own('job-history');
      expect(history.status).toBe(200);
      expect(data(history).salaries.length).toBeGreaterThan(0);

      for (const path of ['addresses', 'emergency-contacts', 'documents']) {
        expect((await own(path)).status, path).toBe(200);
      }
      expect(data(await own('emergency-contacts')).length).toBeGreaterThan(0);
    });

    it("is not another employee's: the routes take no ID, and others still need permissions", async () => {
      const other = await http()
        .get(`/api/employees/${employeeId}/personal`)
        .set({ Authorization: `Bearer ${ownToken}` });
      expect(other.status).toBe(403);
    });

    it('is 404 for the super admin, who has no employee profile', async () => {
      const res = await http()
        .get('/api/employees/me/personal')
        .set(as('superAdmin'));
      expect(res.status).toBe(404);
    });
  });
});
