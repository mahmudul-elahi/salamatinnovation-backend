import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDisk, serveFile, type StorageDisk } from '@nestjs/storage';
import {
  DocumentFormat,
  type DocumentJob,
  DocumentJobStatus,
  type File,
  FileKind,
  FilePurpose,
  type Prisma,
} from '@prisma/client';
import type { Queue } from 'bullmq';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { hasPermission } from '../../common/authorization/can-grant.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { RealtimeEvent } from '../../infrastructure/realtime/realtime.constants.js';
import { RealtimeService } from '../../infrastructure/realtime/realtime.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { FILES_DISK } from '../../infrastructure/storage/storage.constants.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { FilesService } from '../files/files.service.js';
import {
  type DocumentFormatName,
  type DocumentKind,
  DocumentKindRegistry,
  type GeneratedDocument,
  MIME_TYPES,
} from './document-kind.js';
import {
  DOCUMENT_FAILED_EVENT,
  DOCUMENT_GENERATE_JOB,
  DOCUMENT_READY_EVENT,
  DOCUMENT_TTL_HOURS,
  type DocumentFinishedEvent,
  type DocumentJobData,
  DOCUMENTS_QUEUE,
  MAX_ACTIVE_PER_USER,
  STALE_RUNNING_MINUTES,
} from './documents.constants.js';
import type {
  CreateDocumentDto,
  DocumentJobDto,
  DocumentKindDto,
} from './dto/document.dto.js';

const FORMAT: Record<DocumentFormatName, DocumentFormat> = {
  pdf: DocumentFormat.PDF,
  xlsx: DocumentFormat.XLSX,
  csv: DocumentFormat.CSV,
};
const FORMAT_NAME = Object.fromEntries(
  Object.entries(FORMAT).map(([name, value]) => [value, name]),
) as Record<DocumentFormat, DocumentFormatName>;

const FILE_KIND: Record<DocumentFormatName, FileKind> = {
  pdf: FileKind.PDF,
  xlsx: FileKind.SPREADSHEET,
  csv: FileKind.SPREADSHEET,
};

/** Write progress at most this often (it costs a database write). */
const PROGRESS_EVERY_MS = 1_000;

type JobRow = DocumentJob & { file: File | null };

/**
 * Documents made in the background (Laravel's queued PDF jobs with their
 * token, status and cleanup routes, for every report at once):
 * `request()` checks and queues, the `documents` worker calls `run()`,
 * the requester polls and downloads, and the nightly clean-up deletes
 * expired ones. `renderNow()` makes a small document inside the request.
 */
@Injectable()
export class DocumentJobsService {
  private readonly logger = new Logger(DocumentJobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: DocumentKindRegistry,
    private readonly files: FilesService,
    private readonly events: EventEmitter2,
    @InjectDisk(FILES_DISK) private readonly disk: StorageDisk,
    @InjectQueue(DOCUMENTS_QUEUE)
    private readonly queue: Queue<DocumentJobData>,
    private readonly realtime: RealtimeService,
  ) {}

  /** Kinds the user may request, with their parameters as JSON Schema. */
  kinds(user: AuthenticatedUser): DocumentKindDto[] {
    return this.registry
      .all()
      .filter((kind) => hasPermission(user, kind.permission))
      .map((kind) => ({
        kind: kind.kind,
        description: kind.description,
        permission: kind.permission,
        formats: [...kind.formats],
        params: z.toJSONSchema(kind.params, {
          io: 'input',
          unrepresentable: 'any',
        }) as Record<string, unknown>,
      }));
  }

  async request(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateDocumentDto,
  ): Promise<DocumentJobDto> {
    const kind = this.kindFor(user, dto.kind, dto.format);
    const active = await this.prisma.documentJob.count({
      where: {
        requestedById: user.id,
        status: { in: [DocumentJobStatus.QUEUED, DocumentJobStatus.RUNNING] },
      },
    });
    if (active >= MAX_ACTIVE_PER_USER) {
      throw new HttpException(
        `You already have ${active} documents being made; wait for one to finish.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const params = parseParams(kind, dto.params);
    const prepared = await kind.prepare({
      params,
      format: dto.format,
      user,
      scope,
    });
    const row = await this.prisma.documentJob.create({
      data: {
        kind: kind.kind,
        format: FORMAT[dto.format],
        params: (prepared ?? {}) as Prisma.InputJsonValue,
        requestedById: user.id,
        expiresAt: new Date(Date.now() + DOCUMENT_TTL_HOURS * 3_600_000),
      },
      include: { file: true },
    });
    await this.queue.add(
      DOCUMENT_GENERATE_JOB,
      { documentJobId: row.id },
      {
        jobId: row.id,
        removeOnComplete: true,
        removeOnFail: { age: 7 * 24 * 3_600 },
      },
    );
    return this.toDto(row);
  }

  /**
   * Makes a small document at once (one invoice, one voucher), with the
   * same checks as `request()`; nothing is stored.
   */
  async renderNow(
    user: AuthenticatedUser,
    scope: BranchScope,
    kindName: string,
    format: DocumentFormatName,
    rawParams: unknown,
  ): Promise<StreamableFile> {
    const kind = this.kindFor(user, kindName, format);
    const params = parseParams(kind, rawParams);
    const prepared = await kind.prepare({ params, format, user, scope });
    const doc = await kind.generate({
      params: prepared,
      format,
      requestedById: user.id,
      progress: async () => undefined,
    });
    return documentFile(doc, format);
  }

  /** Called by the worker. Never throws: failures are recorded on the job. */
  async run(id: string): Promise<DocumentJobStatus | null> {
    const claimed = await this.prisma.documentJob.updateMany({
      where: { id, status: DocumentJobStatus.QUEUED },
      data: { status: DocumentJobStatus.RUNNING, startedAt: new Date() },
    });
    if (claimed.count === 0) return null;
    const job = await this.prisma.documentJob.findUniqueOrThrow({
      where: { id },
    });
    const format = FORMAT_NAME[job.format];
    this.push(job, DocumentJobStatus.RUNNING, 0);

    let file: File;
    try {
      const kind = this.registry.get(job.kind);
      if (!kind) throw new Error(`Unknown document kind ${job.kind}`);
      const doc = await kind.generate({
        params: job.params,
        format,
        requestedById: job.requestedById,
        progress: this.progressReporter(job),
      });
      file = await this.files.storeGenerated({
        purpose: FilePurpose.EXPORT,
        buffer: doc.buffer,
        kind: FILE_KIND[format],
        mimeType: MIME_TYPES[format],
        originalName: `${doc.fileName}.${format}`,
        uploadedById: job.requestedById,
      });
    } catch (err) {
      return this.fail(job, err);
    }
    const done = await this.prisma.documentJob.updateMany({
      where: { id, status: DocumentJobStatus.RUNNING },
      data: {
        status: DocumentJobStatus.DONE,
        progress: 100,
        fileId: file.id,
        finishedAt: new Date(),
      },
    });
    if (done.count === 0) {
      // Deleted while it was being made.
      await this.files.remove([file.id]);
      return null;
    }
    this.push(job, DocumentJobStatus.DONE, 100);
    this.events.emit(DOCUMENT_READY_EVENT, {
      documentJobId: id,
      kind: job.kind,
      requestedById: job.requestedById,
    } satisfies DocumentFinishedEvent);
    return DocumentJobStatus.DONE;
  }

  async list(user: AuthenticatedUser): Promise<DocumentJobDto[]> {
    const rows = await this.prisma.documentJob.findMany({
      where: { requestedById: user.id, expiresAt: { gt: new Date() } },
      include: { file: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return Promise.all(rows.map((row) => this.toDto(row)));
  }

  async get(user: AuthenticatedUser, id: string): Promise<DocumentJobDto> {
    return this.toDto(await this.load(user, id));
  }

  async download(
    user: AuthenticatedUser,
    id: string,
    req: Request,
    res: Response,
  ) {
    const row = await this.load(user, id);
    if (row.status !== DocumentJobStatus.DONE || !row.file) {
      throw new NotFoundException('The document is not ready.');
    }
    return serveFile(this.disk, row.file.key, {
      req,
      res,
      filename: row.file.originalName,
      disposition: 'attachment',
      cacheControl: 'private, no-store',
    });
  }

  /** Cancels or deletes one (a running one is dropped when it finishes). */
  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    const row = await this.load(user, id);
    await this.prisma.documentJob.delete({ where: { id: row.id } });
    await this.queue.remove(row.id).catch(() => undefined);
    if (row.fileId) await this.files.remove([row.fileId]);
  }

  /** Nightly: expired documents and their files; jobs lost with a worker. */
  async cleanUp(): Promise<{ expired: number; lost: number }> {
    const lost = await this.prisma.documentJob.updateMany({
      where: {
        status: DocumentJobStatus.RUNNING,
        startedAt: {
          lt: new Date(Date.now() - STALE_RUNNING_MINUTES * 60_000),
        },
      },
      data: {
        status: DocumentJobStatus.FAILED,
        error: 'The document was not finished; please request it again.',
        finishedAt: new Date(),
      },
    });
    const expired = await this.prisma.documentJob.findMany({
      where: { expiresAt: { lt: new Date() } },
      select: { id: true, fileId: true },
      take: 1_000,
    });
    await this.prisma.documentJob.deleteMany({
      where: { id: { in: expired.map((e) => e.id) } },
    });
    const fileIds = expired.flatMap((e) => (e.fileId ? [e.fileId] : []));
    if (fileIds.length > 0) await this.files.remove(fileIds);
    return { expired: expired.length, lost: lost.count };
  }

  private kindFor(
    user: AuthenticatedUser,
    name: string,
    format: DocumentFormatName,
  ): DocumentKind {
    const kind = this.registry.get(name);
    if (!kind) {
      throw new BadRequestException(
        `Unknown document kind "${name}"; GET /documents/kinds lists them.`,
      );
    }
    if (!hasPermission(user, kind.permission)) {
      throw new ForbiddenException(
        `Making "${name}" needs ${kind.permission}.`,
      );
    }
    if (!kind.formats.includes(format)) {
      throw new BadRequestException(
        `"${name}" comes as ${kind.formats.join(', ')}, not ${format}.`,
      );
    }
    return kind;
  }

  private progressReporter(job: DocumentJob) {
    const { id } = job;
    let last = 0;
    let writtenAt = 0;
    return async (percent: number) => {
      const value = Math.max(0, Math.min(99, Math.round(percent)));
      if (value <= last || Date.now() - writtenAt < PROGRESS_EVERY_MS) return;
      last = value;
      writtenAt = Date.now();
      await this.prisma.documentJob.updateMany({
        where: { id, status: DocumentJobStatus.RUNNING },
        data: { progress: value },
      });
      this.push(job, DocumentJobStatus.RUNNING, value);
    };
  }

  /** Live status for the requester's open tabs (they may also poll). */
  private push(
    job: DocumentJob,
    status: DocumentJobStatus,
    progress: number,
    error: string | null = null,
  ): void {
    this.realtime.toUsers([job.requestedById], RealtimeEvent.DocumentUpdated, {
      id: job.id,
      kind: job.kind,
      status,
      progress,
      error,
    });
  }

  private async fail(
    job: DocumentJob,
    err: unknown,
  ): Promise<DocumentJobStatus> {
    // Messages of HTTP errors are written for people ("Too many rows…");
    // anything else is a bug, logged in full but not shown.
    const message =
      err instanceof HttpException
        ? err.message
        : 'The document could not be made. Try again, or narrow the filters.';
    this.logger.error(
      `[DOCUMENTS] ${job.kind} ${job.id} failed: ${(err as Error)?.stack ?? String(err)}`,
    );
    await this.prisma.documentJob.updateMany({
      where: { id: job.id, status: DocumentJobStatus.RUNNING },
      data: {
        status: DocumentJobStatus.FAILED,
        error: message,
        finishedAt: new Date(),
      },
    });
    this.push(job, DocumentJobStatus.FAILED, job.progress, message);
    this.events.emit(DOCUMENT_FAILED_EVENT, {
      documentJobId: job.id,
      kind: job.kind,
      requestedById: job.requestedById,
      error: message,
    } satisfies DocumentFinishedEvent);
    return DocumentJobStatus.FAILED;
  }

  /** Only the requester sees a document. */
  private async load(user: AuthenticatedUser, id: string): Promise<JobRow> {
    const row = await this.prisma.documentJob.findFirst({
      where: { id, requestedById: user.id },
      include: { file: true },
    });
    if (!row) throw new NotFoundException('Document not found.');
    return row;
  }

  private async toDto(row: JobRow): Promise<DocumentJobDto> {
    const ready = row.status === DocumentJobStatus.DONE && row.file;
    return {
      id: row.id,
      kind: row.kind,
      format: FORMAT_NAME[row.format],
      status: row.status,
      progress: row.progress,
      error: row.error,
      fileName: ready ? row.file!.originalName : null,
      size: ready ? row.file!.size : null,
      url: ready ? await this.files.url(row.file!) : null,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt,
    };
  }
}

function parseParams(kind: DocumentKind, raw: unknown): unknown {
  const parsed = kind.params.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new BadRequestException(
      parsed.error.issues.map(
        (issue) =>
          `params.${issue.path.join('.') || '(root)'}: ${issue.message}`,
      ),
    );
  }
  return parsed.data;
}

/** A generated document as a download response (use with @BypassTransform). */
export function documentFile(
  doc: GeneratedDocument,
  format: DocumentFormatName,
): StreamableFile {
  const name = `${doc.fileName}.${format}`;
  return new StreamableFile(doc.buffer, {
    type: MIME_TYPES[format],
    disposition: `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    length: doc.buffer.length,
  });
}
