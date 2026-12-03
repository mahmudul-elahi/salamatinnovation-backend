import {
  BadRequestException,
  ForbiddenException,
  HttpException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { z } from 'zod';
import {
  type FakeRealtime,
  fakeRealtime,
} from '../../../helpers/email-templates.js';
import { BranchScope } from '../../../../src/modules/branches/branch-scope.js';
import { DocumentJobsService } from '../../../../src/modules/documents/document-jobs.service.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type GeneratedDocument,
} from '../../../../src/modules/documents/document-kind.js';

type Row = Record<string, any> & { id: string };

function fakePrisma() {
  const rows = new Map<string, Row>();
  let next = 0;
  const matches = (row: Row, where: Record<string, any>) =>
    Object.entries(where).every(([key, value]) =>
      value && typeof value === 'object' && 'in' in value
        ? value.in.includes(row[key])
        : row[key] === value,
    );
  const documentJob = {
    count: vi.fn(async () => 0),
    create: vi.fn(async ({ data }: { data: Record<string, any> }) => {
      const row = {
        id: `job-${++next}`,
        status: 'QUEUED',
        progress: 0,
        error: null,
        fileId: null,
        file: null,
        finishedAt: null,
        createdAt: new Date(),
        ...data,
      };
      rows.set(row.id, row);
      return row;
    }),
    updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
      const row = rows.get(where.id);
      if (!row || !matches(row, where)) return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    }),
    findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) =>
      rows.get(where.id),
    ),
  };
  return { rows, prisma: { documentJob } };
}

const user = (permissions: string[]) => ({
  id: 'u1',
  email: 'u1@x',
  name: 'U',
  isSuperAdmin: false,
  role: null,
  permissions,
  branches: [],
});

describe('DocumentJobsService', () => {
  let db: ReturnType<typeof fakePrisma>;
  let registry: DocumentKindRegistry;
  let files: Record<string, ReturnType<typeof vi.fn>>;
  let events: { emit: ReturnType<typeof vi.fn> };
  let queue: {
    add: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  let service: DocumentJobsService;
  let realtime: FakeRealtime;
  let generate: Mock<
    (context: DocumentContext<unknown>) => Promise<GeneratedDocument>
  >;

  beforeEach(() => {
    db = fakePrisma();
    registry = new DocumentKindRegistry();
    generate = vi.fn(async ({ progress }: DocumentContext<unknown>) => {
      await progress(50);
      return { buffer: Buffer.from('a,b'), fileName: 'things' };
    });
    registry.register({
      kind: 'things.list',
      description: 'Things',
      formats: ['csv', 'xlsx'],
      permission: 'employees:read',
      params: z.object({ search: z.string().max(5).optional() }).strict(),
      prepare: ({ params, scope }) => ({ ...params, branchId: scope.branchId }),
      generate,
    } satisfies DocumentKind);
    files = {
      storeGenerated: vi.fn(async () => ({ id: 'file-1' })),
      remove: vi.fn(),
      url: vi.fn(),
    };
    events = { emit: vi.fn() };
    queue = { add: vi.fn(), remove: vi.fn(async () => undefined) };
    realtime = fakeRealtime();
    service = new DocumentJobsService(
      db.prisma as never,
      registry,
      files as never,
      events as never,
      {} as never,
      queue as never,
      realtime as never,
    );
  });

  describe('request', () => {
    const scope = new BranchScope('b1', ['b1']);

    it('prepares the parameters in the request and queues the job under its id', async () => {
      const dto = await service.request(user(['employees:read']), scope, {
        kind: 'things.list',
        format: 'csv',
        params: { search: 'ab' },
      });
      expect(dto).toMatchObject({
        kind: 'things.list',
        format: 'csv',
        status: 'QUEUED',
      });
      const { data } = db.prisma.documentJob.create.mock.calls[0][0];
      expect(data).toMatchObject({
        format: 'CSV',
        params: { search: 'ab', branchId: 'b1' },
        requestedById: 'u1',
      });
      // Kept a day.
      expect(data.expiresAt.getTime() - Date.now()).toBeGreaterThan(
        23 * 3_600_000,
      );
      expect(queue.add).toHaveBeenCalledWith(
        'generate',
        { documentJobId: dto.id },
        expect.objectContaining({ jobId: dto.id }),
      );
    });

    it.each([
      [
        { kind: 'nope', format: 'csv' },
        BadRequestException,
        /Unknown document kind/,
      ],
      [
        { kind: 'things.list', format: 'pdf' },
        BadRequestException,
        /comes as csv, xlsx/,
      ],
      [
        { kind: 'things.list', format: 'csv', params: { search: 'toolong' } },
        BadRequestException,
        /params.search/,
      ],
      [
        { kind: 'things.list', format: 'csv', params: { other: 1 } },
        BadRequestException,
        /params/,
      ],
    ] as const)('refuses %j', async (dto, type, message) => {
      const error = await service
        .request(user(['employees:read']), scope, dto as never)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(type);
      // Param errors come as a list, like the ValidationPipe's.
      const body = (error as HttpException).getResponse() as {
        message: unknown;
      };
      expect(String(body.message)).toMatch(message);
      expect(queue.add).not.toHaveBeenCalled();
    });

    it("needs the kind's permission", async () => {
      await expect(
        service.request(user([]), scope, {
          kind: 'things.list',
          format: 'csv',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('limits how many one person has waiting (429)', async () => {
      db.prisma.documentJob.count.mockResolvedValueOnce(5);
      await expect(
        service.request(user(['employees:read']), scope, {
          kind: 'things.list',
          format: 'csv',
        }),
      ).rejects.toMatchObject({ status: 429 });
    });

    it('lists only the kinds you may request, with a JSON Schema of the params', () => {
      expect(service.kinds(user([]))).toEqual([]);
      expect(service.kinds(user(['employees:read']))).toMatchObject([
        {
          kind: 'things.list',
          formats: ['csv', 'xlsx'],
          params: {
            type: 'object',
            properties: { search: { type: 'string', maxLength: 5 } },
          },
        },
      ]);
    });
  });

  describe('run', () => {
    const queued = async () =>
      (
        await service.request(
          user(['employees:read']),
          new BranchScope(null, 'all'),
          {
            kind: 'things.list',
            format: 'csv',
          },
        )
      ).id;

    it('makes the file, stores it, marks the job DONE and says so', async () => {
      const id = await queued();
      expect(await service.run(id)).toBe('DONE');
      expect(files.storeGenerated).toHaveBeenCalledWith(
        expect.objectContaining({
          purpose: 'EXPORT',
          kind: 'SPREADSHEET',
          mimeType: 'text/csv',
          originalName: 'things.csv',
          uploadedById: 'u1',
        }),
      );
      expect(db.rows.get(id)).toMatchObject({
        status: 'DONE',
        progress: 100,
        fileId: 'file-1',
      });
      // The requester's tabs follow along: started, halfway, done.
      expect(
        realtime.toUsers.mock.calls.map(
          ([, , data]) => `${data.status} ${data.progress}`,
        ),
      ).toEqual(['RUNNING 0', 'RUNNING 50', 'DONE 100']);
      expect(realtime.toUsers).toHaveBeenLastCalledWith(
        ['u1'],
        'document.updated',
        { id, kind: 'things.list', status: 'DONE', progress: 100, error: null },
      );
      expect(events.emit).toHaveBeenCalledWith('document.ready', {
        documentJobId: id,
        kind: 'things.list',
        requestedById: 'u1',
      });
      // Only once: a second delivery of the queue job does nothing.
      expect(await service.run(id)).toBeNull();
      expect(generate).toHaveBeenCalledTimes(1);
    });

    it('records why it failed: HTTP messages as they are, anything else hidden', async () => {
      const first = await queued();
      generate.mockRejectedValueOnce(
        new BadRequestException('Too many rows; narrow the filters.'),
      );
      expect(await service.run(first)).toBe('FAILED');
      expect(db.rows.get(first)).toMatchObject({
        status: 'FAILED',
        error: 'Too many rows; narrow the filters.',
      });

      const second = await queued();
      generate.mockRejectedValueOnce(
        new TypeError('cannot read x of undefined'),
      );
      await service.run(second);
      expect(db.rows.get(second)?.error).toMatch(/could not be made/);
      expect(events.emit).toHaveBeenCalledWith(
        'document.failed',
        expect.objectContaining({ documentJobId: second }),
      );
    });

    it('fails the job when the file cannot be stored', async () => {
      const id = await queued();
      files.storeGenerated.mockRejectedValueOnce(
        new HttpException('too large', 400),
      );
      expect(await service.run(id)).toBe('FAILED');
    });

    it('drops the file of a job deleted while it was made', async () => {
      const id = await queued();
      generate.mockImplementationOnce(async () => {
        db.rows.delete(id);
        return { buffer: Buffer.from('x'), fileName: 'x' };
      });
      expect(await service.run(id)).toBeNull();
      expect(files.remove).toHaveBeenCalledWith(['file-1']);
    });
  });
});
