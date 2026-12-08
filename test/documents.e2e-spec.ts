import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { DocumentJobsService } from '../src/modules/documents/document-jobs.service.js';

// Requires the services from docker-compose.yml (Redis and MinIO) and a
// seeded database (`npm run db:seed`). The queue worker runs in this
// process: APP_ROLE defaults to running both.

const ACCOUNTS = {
  // Super admin: every permission.
  admin: { email: 'admin@salamatinnovation.com', password: 'Admin@123456' },
  // Store Manager: employees:read, not salaries:read.
  manager: {
    email: 'manager@salamatinnovation.com',
    password: 'Manager@123456',
  },
  // Neither.
  cashier: {
    email: 'cashier@salamatinnovation.com',
    password: 'Cashier@123456',
  },
};

describe('Documents (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tokens = {} as Record<keyof typeof ACCOUNTS, string>;
  const jobIds: string[] = [];

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const auth = (who: keyof typeof ACCOUNTS) => ({
    Authorization: `Bearer ${tokens[who]}`,
  });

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

    for (const [who, credentials] of Object.entries(ACCOUNTS)) {
      const res = await http().post('/api/auth/login').send(credentials);
      expect(res.status).toBe(200);
      tokens[who as keyof typeof ACCOUNTS] = data(res).accessToken;
    }
  });

  afterAll(async () => {
    const jobs = app.get(DocumentJobsService);
    for (const id of jobIds) {
      const row = await prisma.documentJob.findUnique({ where: { id } });
      if (row) await jobs.remove({ id: row.requestedById } as never, id);
    }
    await app.close();
  });

  /** Requests a document and waits for the worker to finish it. */
  async function make(
    who: keyof typeof ACCOUNTS,
    body: Record<string, unknown>,
  ) {
    const res = await http().post('/api/documents').set(auth(who)).send(body);
    expect(res.status).toBe(201);
    const id = data(res).id as string;
    jobIds.push(id);
    for (let i = 0; i < 100; i++) {
      const job = data(await http().get(`/api/documents/${id}`).set(auth(who)));
      if (job.status === 'DONE' || job.status === 'FAILED') return job;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`document ${id} did not finish`);
  }

  const download = (who: keyof typeof ACCOUNTS, id: string) =>
    http()
      .get(`/api/documents/${id}/download`)
      .set(auth(who))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

  async function headings(buffer: Buffer) {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer as never);
    const sheet = book.worksheets[0];
    return {
      sheet,
      headings: (sheet.getRow(1).values as unknown[]).slice(1),
    };
  }

  it('lists the kinds each person may request', async () => {
    const admin = data(
      await http().get('/api/documents/kinds').set(auth('admin')),
    );
    expect(admin.items).toContainEqual(
      expect.objectContaining({
        kind: 'employees.list',
        formats: ['pdf', 'xlsx', 'csv'],
        params: expect.objectContaining({ type: 'object' }),
      }),
    );
    const cashier = data(
      await http().get('/api/documents/kinds').set(auth('cashier')),
    );
    // Which kinds depends on the demo role; cashiers never see employees.
    expect(
      cashier.items.map((item: { kind: string }) => item.kind),
    ).not.toContain('employees.list');
  });

  it('makes the employees list as Excel in the background', async () => {
    const job = await make('admin', { kind: 'employees.list', format: 'xlsx' });
    expect(job).toMatchObject({
      status: 'DONE',
      progress: 100,
      error: null,
      fileName: expect.stringMatching(/^employees-\d{4}-\d{2}-\d{2}\.xlsx$/),
    });
    expect(job.size).toBeGreaterThan(0);

    const res = await download('admin', job.id);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toMatch(/^attachment;/);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const { sheet, headings: names } = await headings(res.body as Buffer);
    expect(names).toEqual(expect.arrayContaining(['Code', 'Name', 'Salary']));
    const employees = await prisma.employee.count({
      where: { user: { deletedAt: null } },
    });
    expect(sheet.rowCount - 1).toBe(employees);

    // The signed link works too.
    const signed = await fetch(job.url as string);
    expect(signed.status).toBe(200);

    // It is listed for the one who asked, nobody else.
    const mine = data(await http().get('/api/documents').set(auth('admin')));
    expect(mine.items.map((j: { id: string }) => j.id)).toContain(job.id);
    const theirs = data(
      await http().get('/api/documents').set(auth('manager')),
    );
    expect(theirs.items.map((j: { id: string }) => j.id)).not.toContain(job.id);
    for (const path of [`/${job.id}`, `/${job.id}/download`]) {
      const other = await http()
        .get(`/api/documents${path}`)
        .set(auth('manager'));
      expect(other.status).toBe(404);
    }
  });

  it('makes CSV and PDF too', async () => {
    const csv = await make('admin', {
      kind: 'employees.list',
      format: 'csv',
      params: { isActive: true },
    });
    expect(csv.status).toBe('DONE');
    const text = (await download('admin', csv.id)).body.toString('utf8');
    expect(text.startsWith('﻿Code,Name,')).toBe(true);

    const pdf = await make('admin', { kind: 'employees.list', format: 'pdf' });
    expect(pdf.status).toBe('DONE');
    const body = (await download('admin', pdf.id)).body as Buffer;
    expect(body.subarray(0, 4).toString()).toBe('%PDF');
  });

  it('leaves salaries out for those without salaries:read', async () => {
    const job = await make('manager', {
      kind: 'employees.list',
      format: 'xlsx',
    });
    expect(job.status).toBe('DONE');
    const { headings: names } = await headings(
      (await download('manager', job.id)).body as Buffer,
    );
    expect(names).toContain('Name');
    expect(names).not.toContain('Salary');
  });

  it.each([
    ['an unknown kind', 'admin', { kind: 'nope', format: 'csv' }, 400],
    [
      'a format the kind does not make',
      'admin',
      { kind: 'employees.list', format: 'docx' },
      400,
    ],
    [
      'bad params',
      'admin',
      {
        kind: 'employees.list',
        format: 'csv',
        params: { departmentId: 'x' },
      },
      400,
    ],
    [
      'a kind you lack the permission for',
      'cashier',
      { kind: 'employees.list', format: 'csv' },
      403,
    ],
  ] as const)('refuses %s', async (_, who, body, status) => {
    const res = await http().post('/api/documents').set(auth(who)).send(body);
    expect(res.status).toBe(status);
  });

  it('deletes a job with its file', async () => {
    const job = await make('admin', { kind: 'employees.list', format: 'csv' });
    const { fileId } = await prisma.documentJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    const res = await http()
      .delete(`/api/documents/${job.id}`)
      .set(auth('admin'));
    expect(res.status).toBe(204);
    expect(
      await prisma.documentJob.findUnique({ where: { id: job.id } }),
    ).toBeNull();
    expect(await prisma.file.findUnique({ where: { id: fileId! } })).toBeNull();
    expect(
      (await http().get(`/api/documents/${job.id}`).set(auth('admin'))).status,
    ).toBe(404);
  });

  it('cleans up expired documents and their files', async () => {
    const job = await make('admin', { kind: 'employees.list', format: 'csv' });
    const { fileId } = await prisma.documentJob.update({
      where: { id: job.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await app.get(DocumentJobsService).cleanUp();
    expect(
      await prisma.documentJob.findUnique({ where: { id: job.id } }),
    ).toBeNull();
    expect(await prisma.file.findUnique({ where: { id: fileId! } })).toBeNull();
  });
});
