import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { getDiskToken, type StorageDisk } from '@nestjs/storage';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { FILES_DISK } from '../src/infrastructure/storage/storage.constants.js';
import { FilesCleanupJob } from '../src/modules/files/files-cleanup.job.js';
import { FilesService } from '../src/modules/files/files.service.js';
import { UsersService } from '../src/modules/users/users.service.js';

// Requires the services from docker-compose.yml (MinIO included) and a
// seeded database (`npm run db:seed`). ClamAV is not needed: without
// CLAMAV_HOST, files are stored unscanned.

const ACCOUNTS = {
  // Super admin: every permission, files:locked included.
  admin: { email: 'admin@salamatinnovation.com', password: 'Admin@123456' },
  // Store Manager: files:read and files:write, not files:locked.
  manager: {
    email: 'manager@salamatinnovation.com',
    password: 'Manager@123456',
  },
  // No file permissions.
  cashier: {
    email: 'cashier@salamatinnovation.com',
    password: 'Cashier@123456',
  },
};

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n');

describe('Files (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let disk: StorageDisk;
  const tokens = {} as Record<keyof typeof ACCOUNTS, string>;
  const fileIds: string[] = [];
  const folderIds: string[] = [];
  let jpeg: Buffer;
  /** Permissions this file gave the Store Manager role (taken back after). */
  let granted: { roleId: string; permissionId: string }[] = [];

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const auth = (who: keyof typeof ACCOUNTS) => ({
    Authorization: `Bearer ${tokens[who]}`,
  });
  /** A public link's path, served by this app. */
  const pathOf = (url: string) => url.slice(url.indexOf('/api/'));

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
    disk = app.get(getDiskToken(FILES_DISK));

    // A fresh seed gives Store Manager these; an older database may not.
    const role = await prisma.role.findUniqueOrThrow({
      where: { name: 'Store Manager' },
      include: { permissions: true },
    });
    const wanted = await prisma.permission.findMany({
      where: { name: { in: ['files:read', 'files:write'] } },
    });
    granted = wanted
      .filter((p) => !role.permissions.some((rp) => rp.permissionId === p.id))
      .map((p) => ({ roleId: role.id, permissionId: p.id }));
    await prisma.rolePermission.createMany({ data: granted });
    await refreshManager();

    for (const [who, credentials] of Object.entries(ACCOUNTS)) {
      const res = await http().post('/api/auth/login').send(credentials);
      expect(res.status).toBe(200);
      tokens[who as keyof typeof ACCOUNTS] = data(res).accessToken;
    }
    jpeg = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: '#2b8768' },
    })
      .jpeg()
      .toBuffer();
  });

  /** Signed-in accounts keep their permissions cached; drop the manager's. */
  async function refreshManager() {
    const manager = await prisma.user.findUniqueOrThrow({
      where: { email: ACCOUNTS.manager.email },
    });
    await app.get(UsersService).invalidateAuthCache(manager.id);
  }

  afterAll(async () => {
    for (const row of granted) {
      await prisma.rolePermission.delete({
        where: { roleId_permissionId: row },
      });
    }
    await refreshManager();
    await app.get(FilesService).remove(fileIds);
    // Deepest first.
    for (const id of folderIds.reverse()) {
      await prisma.fileFolder.deleteMany({ where: { id } });
    }
    await app.close();
  });

  it('needs files:read', async () => {
    expect((await http().get('/api/files').set(auth('cashier'))).status).toBe(
      403,
    );
    expect((await http().get('/api/files').set(auth('manager'))).status).toBe(
      200,
    );
  });

  describe('direct upload', () => {
    let fileId: string;

    it('signs an upload, takes the bytes straight to storage, and confirms', async () => {
      const created = await http()
        .post('/api/files/uploads')
        .set(auth('manager'))
        .send({
          name: 'banner.jpg',
          contentType: 'image/jpeg',
          size: jpeg.length,
        });
      expect(created.status).toBe(201);
      const { file, upload } = data(created);
      fileId = file.id;
      fileIds.push(fileId);
      expect(file).toMatchObject({ status: 'PENDING', url: null });

      const put = await fetch(upload.url, {
        method: upload.method,
        headers: upload.headers,
        body: new Uint8Array(jpeg),
      });
      expect(put.status).toBe(200);

      const confirmed = await http()
        .post(`/api/files/${fileId}/confirm`)
        .set(auth('manager'));
      expect(confirmed.status).toBe(200);
      expect(data(confirmed)).toMatchObject({
        status: 'READY',
        kind: 'IMAGE',
        mimeType: 'image/jpeg',
        width: 1200,
        height: 800,
        isPublic: true,
      });
      expect(
        data(confirmed).variants.map((v: { width: number }) => v.width),
      ).toEqual([320, 960]);
    });

    it('serves the file publicly, with ranges, a long cache and CORP for other origins', async () => {
      const file = data(
        await http().get(`/api/files/${fileId}`).set(auth('manager')),
      );
      expect(file.url).toMatch(
        new RegExp(`/api/public/files/${fileId}\\.jpg$`),
      );

      const res = await http().get(pathOf(file.url)).buffer(true);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('image/jpeg');
      expect(res.headers['cache-control']).toContain('immutable');
      expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.from(res.body as Buffer)).toEqual(jpeg);

      const part = await http()
        .get(pathOf(file.url))
        .set('Range', 'bytes=0-99')
        .buffer(true);
      expect(part.status).toBe(206);
      expect(part.headers['content-range']).toBe(`bytes 0-99/${jpeg.length}`);

      const thumb = await http().get(pathOf(file.thumbnailUrl)).buffer(true);
      expect(thumb.status).toBe(200);
      expect(thumb.headers['content-type']).toBe('image/webp');
      expect((await sharp(thumb.body as Buffer).metadata()).width).toBe(320);
    });

    it('refuses files whose bytes are not what was announced, and deletes them', async () => {
      const html = Buffer.from('<html><script>alert(1)</script></html>');
      const created = await http()
        .post('/api/files/uploads')
        .set(auth('manager'))
        .send({ name: 'cat.png', contentType: 'image/png', size: html.length });
      expect(created.status).toBe(201);
      const { file, upload } = data(created);
      await fetch(upload.url, {
        method: upload.method,
        headers: upload.headers,
        body: new Uint8Array(html),
      });

      const confirmed = await http()
        .post(`/api/files/${file.id}/confirm`)
        .set(auth('manager'));
      expect(confirmed.status).toBe(400);
      expect(
        await prisma.file.findUnique({ where: { id: file.id } }),
      ).toBeNull();
    });

    it('refuses types and sizes the library does not take, before any upload', async () => {
      const svg = await http()
        .post('/api/files/uploads')
        .set(auth('manager'))
        .send({ name: 'x.svg', contentType: 'image/svg+xml', size: 100 });
      expect(svg.status).toBe(400);
      const huge = await http()
        .post('/api/files/uploads')
        .set(auth('manager'))
        .send({
          name: 'x.jpg',
          contentType: 'image/jpeg',
          size: 50 * 1024 * 1024,
        });
      expect(huge.status).toBe(400);
    });

    it('cannot confirm before the bytes are there', async () => {
      const created = await http()
        .post('/api/files/uploads')
        .set(auth('manager'))
        .send({
          name: 'later.pdf',
          contentType: 'application/pdf',
          size: PDF.length,
        });
      const { file } = data(created);
      fileIds.push(file.id);
      const confirmed = await http()
        .post(`/api/files/${file.id}/confirm`)
        .set(auth('manager'));
      expect(confirmed.status).toBe(409);
    });
  });

  describe('upload through the API', () => {
    it('stores several files at once, checked from their bytes', async () => {
      const res = await http()
        .post('/api/files')
        .set(auth('manager'))
        .attach('files', PDF, 'price list.pdf')
        .attach('files', jpeg, 'photo.jpeg');
      expect(res.status).toBe(201);
      fileIds.push(...data(res).map((f: { id: string }) => f.id));
      expect(data(res)).toMatchObject([
        { name: 'price list.pdf', kind: 'PDF', status: 'READY' },
        { name: 'photo.jpeg', kind: 'IMAGE', status: 'READY' },
      ]);
    });

    it('keeps none if any file is refused', async () => {
      const before = await prisma.file.count();
      const res = await http()
        .post('/api/files')
        .set(auth('manager'))
        .attach('files', PDF, 'ok.pdf')
        .attach('files', Buffer.from('MZ\x90\x00\x03\x00'), 'setup.pdf');
      expect(res.status).toBe(400);
      expect(await prisma.file.count()).toBe(before);
    });
  });

  describe('folders and locks', () => {
    let hr: string;
    let contracts: string;
    let fileInside: string;

    it('nests folders and keeps sibling names unique', async () => {
      const top = await http()
        .post('/api/file-folders')
        .set(auth('admin'))
        .send({ name: 'E2E HR' });
      expect(top.status).toBe(201);
      hr = data(top).id;
      folderIds.push(hr);
      const child = await http()
        .post('/api/file-folders')
        .set(auth('admin'))
        .send({ name: 'Contracts', parentId: hr });
      contracts = data(child).id;
      folderIds.push(contracts);

      const twin = await http()
        .post('/api/file-folders')
        .set(auth('admin'))
        .send({ name: 'contracts', parentId: hr });
      expect(twin.status).toBe(409);

      const upload = await http()
        .post(`/api/files?folderId=${contracts}`)
        .set(auth('admin'))
        .attach('files', PDF, 'contract.pdf');
      fileInside = data(upload)[0].id;
      fileIds.push(fileInside);

      const listed = await http()
        .get(`/api/files?folderId=${contracts}`)
        .set(auth('manager'));
      expect(data(listed).items.map((f: { id: string }) => f.id)).toEqual([
        fileInside,
      ]);
    });

    it('lets only holders of files:locked lock a folder', async () => {
      const denied = await http()
        .patch(`/api/file-folders/${hr}`)
        .set(auth('manager'))
        .send({ isLocked: true });
      expect(denied.status).toBe(403);
      const locked = await http()
        .patch(`/api/file-folders/${hr}`)
        .set(auth('admin'))
        .send({ isLocked: true });
      expect(locked.status).toBe(200);
    });

    it('hides a locked folder’s contents, below it too, from others', async () => {
      const folders = await http()
        .get(`/api/file-folders?parentId=${hr}`)
        .set(auth('manager'));
      expect(data(folders).items).toMatchObject([
        { id: contracts, locked: true, canOpen: false },
      ]);

      const list = await http()
        .get(`/api/files?folderId=${contracts}`)
        .set(auth('manager'));
      expect(list.status).toBe(403);
      expect(list.body.code ?? list.body.error?.code).toBe('FOLDER_LOCKED');

      const all = await http().get('/api/files?limit=100').set(auth('manager'));
      expect(
        data(all).items.some((f: { id: string }) => f.id === fileInside),
      ).toBe(false);
      expect(
        (await http().get(`/api/files/${fileInside}`).set(auth('manager')))
          .status,
      ).toBe(404);

      const admin = await http()
        .get(`/api/files?folderId=${contracts}`)
        .set(auth('admin'));
      expect(data(admin).items).toHaveLength(1);
    });

    it('opens with its PIN, for that session, until the PIN changes', async () => {
      const pin = (method: 'put' | 'delete', who: 'admin' | 'manager') =>
        http()[method](`/api/file-folders/${hr}/pin`).set(auth(who));
      const unlock = (value: string) =>
        http()
          .post(`/api/file-folders/${hr}/unlock`)
          .set(auth('manager'))
          .send({ pin: value });
      const list = () =>
        http().get(`/api/files?folderId=${contracts}`).set(auth('manager'));

      expect((await unlock('1234')).status).toBe(409);
      expect((await pin('put', 'manager').send({ pin: '1234' })).status).toBe(
        403,
      );
      expect((await pin('put', 'admin').send({ pin: '12' })).status).toBe(400);
      const set = await pin('put', 'admin').send({ pin: '1234' });
      expect(set.status).toBe(200);
      expect(data(set)).toMatchObject({ hasPin: true });
      expect(JSON.stringify(set.body)).not.toContain('pinHash');

      const wrong = await unlock('9999');
      expect(wrong.status).toBe(403);
      expect(wrong.body).toMatchObject({ code: 'WRONG_PIN', attemptsLeft: 4 });
      expect((await list()).status).toBe(403);
      expect((await unlock('1234')).status).toBe(200);
      expect((await list()).status).toBe(200);
      expect(
        (await http().get(`/api/files/${fileInside}`).set(auth('manager')))
          .status,
      ).toBe(200);

      // A new PIN closes it for those who entered the old one.
      await pin('put', 'admin').send({ pin: '5678' });
      expect((await list()).status).toBe(403);

      const tries: number[] = [];
      for (let i = 0; i < 6; i++) tries.push((await unlock('0000')).status);
      expect(tries.at(-1)).toBe(429);
      expect((await unlock('5678')).status).toBe(429);

      const removed = await pin('delete', 'admin');
      expect(removed.status).toBeLessThan(300);
      expect((await unlock('5678')).status).toBe(409);
    });

    it('refuses to move a folder into itself', async () => {
      const res = await http()
        .patch(`/api/file-folders/${hr}`)
        .set(auth('admin'))
        .send({ parentId: contracts });
      expect(res.status).toBe(409);
    });

    it('deletes a folder with its contents only when asked to', async () => {
      const refused = await http()
        .delete(`/api/file-folders/${hr}`)
        .set(auth('admin'));
      expect(refused.status).toBe(409);

      const { key } = (await prisma.file.findUnique({
        where: { id: fileInside },
      }))!;
      const deleted = await http()
        .delete(`/api/file-folders/${hr}?recursive=true`)
        .set(auth('admin'));
      expect(deleted.status).toBe(204);
      expect(await prisma.fileFolder.count({ where: { id: hr } })).toBe(0);
      expect(await prisma.file.count({ where: { id: fileInside } })).toBe(0);
      expect(await disk.exists(key)).toBe(false);
    });
  });

  describe('deleting', () => {
    it('removes files and their objects; public links stop working', async () => {
      const upload = await http()
        .post('/api/files')
        .set(auth('manager'))
        .attach('files', jpeg, 'a.jpg')
        .attach('files', PDF, 'b.pdf');
      const [a, b] = data(upload) as { id: string; url: string }[];
      const keys = (
        await prisma.file.findMany({ where: { id: { in: [a.id, b.id] } } })
      ).flatMap((f) => [f.key, ...Object.values(f.variants as object)]);
      expect(keys.length).toBeGreaterThan(2);

      const res = await http()
        .post('/api/files/bulk-delete')
        .set(auth('admin'))
        .send({ ids: [a.id, b.id] });
      expect(res.status).toBe(200);
      expect(data(res)).toEqual({ deleted: 2 });
      for (const key of keys) expect(await disk.exists(key)).toBe(false);
      expect((await http().get(pathOf(a.url))).status).toBe(404);
    });

    it('needs files:delete', async () => {
      const res = await http()
        .post('/api/files/bulk-delete')
        .set(auth('manager'))
        .send({ ids: fileIds.slice(0, 1) });
      expect(res.status).toBe(403);
    });
  });

  it('never serves private files through public links', async () => {
    const files = app.get(FilesService);
    const doc = await files.store({
      buffer: PDF,
      originalName: 'payslip.pdf',
      purpose: 'EMPLOYEE_DOCUMENT',
      uploadedById: null,
    });
    fileIds.push(doc.id);
    expect(doc.status).toBe('READY');
    expect((await http().get(`/api/public/files/${doc.id}.pdf`)).status).toBe(
      404,
    );
    // Its link is signed, short-lived, and downloads as an attachment.
    const url = (await files.url(doc))!;
    expect(url).toContain('X-Amz-Signature=');
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/^attachment;/);
  });

  it('finds unused files for the nightly cleanup, after a day', async () => {
    const files = app.get(FilesService);
    const store = (purpose: 'EMPLOYEE_DOCUMENT' | 'MEDIA') =>
      files.store({
        buffer: PDF,
        originalName: 'x.pdf',
        purpose,
        uploadedById: null,
      });
    const orphan = await store('EMPLOYEE_DOCUMENT');
    const media = await store('MEDIA');
    const fresh = await store('EMPLOYEE_DOCUMENT');
    const pending = await files.createUpload(
      (await prisma.user.findFirstOrThrow()).id,
      {
        purpose: 'MEDIA',
        name: 'never.pdf',
        contentType: 'application/pdf',
        size: 10,
      },
    );
    const ids = [orphan.id, media.id, fresh.id, pending.file.id];
    fileIds.push(...ids);
    const yesterday = new Date(Date.now() - 25 * 3_600_000);
    await prisma.file.updateMany({
      where: { id: { in: [orphan.id, media.id, pending.file.id] } },
      data: { createdAt: yesterday },
    });

    const unused = await app.get(FilesCleanupJob).unusedFileIds();
    // Not the media file (kept until deleted), nor the one from today.
    expect(ids.filter((id) => unused.includes(id)).sort()).toEqual(
      [orphan.id, pending.file.id].sort(),
    );
  });
});
