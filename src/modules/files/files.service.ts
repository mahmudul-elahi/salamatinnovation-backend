import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type File,
  FileKind,
  FilePurpose,
  FileStatus,
  Prisma,
} from '@prisma/client';
import {
  InjectDisk,
  type StorageDisk,
  type StorageSignedUpload,
} from '@nestjs/storage';
import type { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { Env } from '../../config/env.schema.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  MalwareScanner,
  ScannerUnavailableError,
} from '../../infrastructure/scanner/malware-scanner.service.js';
import {
  FILES_DISK,
  SIGNING_DISK,
} from '../../infrastructure/storage/storage.constants.js';
import {
  describeAllowed,
  PURPOSE_RULES,
  RESIZABLE,
  type PurposeRule,
} from './file-rules.js';
import {
  cleanFileName,
  detectFileType,
  type DetectedType,
  TYPE_SAMPLE_BYTES,
} from './file-types.js';
import {
  FILE_SCAN_JOB,
  FILE_SCAN_QUEUE,
  type FileScanJobData,
  SIGNED_URL_TTL,
  UPLOAD_URL_TTL,
} from './files.constants.js';

/** What `url()` needs of a file; select it with the records that point at one. */
export const fileLinkSelect = {
  id: true,
  key: true,
  mimeType: true,
  status: true,
  isPublic: true,
  purpose: true,
  originalName: true,
  variants: true,
} satisfies Prisma.FileSelect;

export type FileLink = Prisma.FileGetPayload<{ select: typeof fileLinkSelect }>;

/** Widths, as strings, mapped to the keys of the WebP copies. */
export type FileVariants = Record<string, string>;

export interface StoreInput {
  buffer: Buffer;
  /** The name it was uploaded with. */
  originalName: string;
  purpose: FilePurpose;
  uploadedById: string | null;
  folderId?: string | null;
  altText?: string | null;
  /** The name came from a multipart form (Multer reads it as latin1). */
  latin1Name?: boolean;
}

/** An image the app made itself (photo, logo): stored as given, not scanned. */
export interface StoreImageInput {
  purpose: FilePurpose;
  /** The WebP image. */
  buffer: Buffer;
  width: number;
  height: number;
  /** Smaller copies by width (photos: the 128 px thumbnail). */
  variants?: Record<number, Buffer>;
  originalName: string;
  uploadedById: string | null;
}

/** A document the app made (report, export): stored as given, not scanned. */
export interface StoreGeneratedInput {
  purpose: FilePurpose;
  buffer: Buffer;
  kind: FileKind;
  mimeType: string;
  /** Download name, extension included. */
  originalName: string;
  uploadedById: string | null;
}

export interface CreateUploadInput {
  purpose: FilePurpose;
  name: string;
  contentType: string;
  size: number;
  folderId?: string | null;
  altText?: string | null;
}

/**
 * Every stored file goes through here: a row in `files` per object, type
 * checked from the bytes, malware scan (ClamAV, when set up), smaller WebP
 * copies of images, and links (public files through /api/public/files,
 * private ones as signed links valid an hour).
 *
 * Modules keep their own `fileId` columns. A module that stores a file
 * then fails to save its record calls `remove()`; anything left over is
 * deleted by the nightly cleanup.
 */
@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);
  private readonly publicBase: string;

  constructor(
    private readonly prisma: PrismaService,
    @InjectDisk(FILES_DISK) private readonly disk: StorageDisk,
    @InjectDisk(SIGNING_DISK) private readonly signer: StorageDisk,
    private readonly scanner: MalwareScanner,
    @InjectQueue(FILE_SCAN_QUEUE)
    private readonly scanQueue: Queue<FileScanJobData>,
    config: ConfigService<Env, true>,
  ) {
    const api = config.get('PUBLIC_API_URL', { infer: true }) ?? '';
    this.publicBase = `${api}/api/public/files`;
  }

  // ------------------------------------------------------ direct uploads

  /**
   * A PENDING file and a link the browser PUTs the bytes to, signed for
   * exactly this type and size (the store refuses anything else). Confirm
   * it with `confirm()` once uploaded.
   */
  async createUpload(
    uploadedById: string,
    input: CreateUploadInput,
  ): Promise<{ file: File; upload: StorageSignedUpload }> {
    const rule = PURPOSE_RULES[input.purpose];
    if (!rule.directUpload) {
      throw new BadRequestException(
        `${input.purpose} files cannot be uploaded directly.`,
      );
    }
    const claimed = claimedType(input.contentType);
    if (!claimed || rule.maxBytes[claimed.kind] === undefined) {
      throw new BadRequestException(
        `This file type is not accepted here. Allowed: ${describeAllowed(rule)}.`,
      );
    }
    this.checkSize(rule, claimed.kind, input.size, input.name);

    const id = randomUUID();
    const file = await this.prisma.file.create({
      data: {
        id,
        key: objectKey(rule, id, claimed.ext),
        purpose: input.purpose,
        kind: claimed.kind,
        mimeType: claimed.mimeType,
        size: input.size,
        originalName: cleanFileName(input.name, claimed.ext),
        folderId: input.folderId ?? null,
        altText: input.altText ?? null,
        isPublic: rule.isPublic,
        uploadedById,
      },
    });
    const upload = await this.signer.signedUpload(file.key, {
      contentType: file.mimeType,
      contentLength: file.size,
      expiresIn: UPLOAD_URL_TTL,
    });
    return { file, upload };
  }

  /**
   * Checks a direct upload: it arrived, has the size it was signed for, and
   * its bytes are the type it claimed. Then scans it and makes the image
   * copies. A file that fails is deleted (row and object) and refused.
   */
  async confirm(uploadedById: string, id: string): Promise<File> {
    const file = await this.prisma.file.findFirst({
      where: { id, uploadedById, status: FileStatus.PENDING },
    });
    if (!file) {
      throw new NotFoundException(
        'No upload waiting for confirmation with this ID (already confirmed, expired, or started by someone else).',
      );
    }
    const stat = await this.disk.stat(file.key).catch(() => null);
    if (!stat) {
      throw new ConflictException(
        'The file has not been uploaded yet: PUT it to the upload link first.',
      );
    }
    const rule = PURPOSE_RULES[file.purpose];
    const sample = await this.readStart(file.key, TYPE_SAMPLE_BYTES);
    const detected = await detectFileType(sample, file.originalName);
    const problem =
      stat.size !== file.size
        ? `it is ${stat.size} bytes, not the ${file.size} announced`
        : !detected || detected.mimeType !== file.mimeType
          ? `its content is not ${file.mimeType}`
          : null;
    if (problem) {
      await this.destroy(file);
      throw new BadRequestException(
        `${file.originalName} was refused: ${problem}.`,
      );
    }
    return this.finish(file, rule);
  }

  // -------------------------------------------------- server-side stores

  /** Checks, stores and finishes a file the API received itself. */
  async store(input: StoreInput): Promise<File> {
    const rule = PURPOSE_RULES[input.purpose];
    const detected = await detectFileType(
      input.buffer.subarray(0, TYPE_SAMPLE_BYTES),
      input.originalName,
    );
    const name = (ext: string) =>
      cleanFileName(input.originalName, ext, { latin1: input.latin1Name });
    if (!detected || rule.maxBytes[detected.kind] === undefined) {
      throw new BadRequestException(
        `${name('bin')}: this file type is not accepted here. Allowed: ${describeAllowed(rule)}.`,
      );
    }
    this.checkSize(
      rule,
      detected.kind,
      input.buffer.length,
      name(detected.ext),
    );

    const id = randomUUID();
    const key = objectKey(rule, id, detected.ext);
    await this.disk.put(key, input.buffer, { contentType: detected.mimeType });
    let file: File;
    try {
      file = await this.prisma.file.create({
        data: {
          id,
          key,
          purpose: input.purpose,
          kind: detected.kind,
          mimeType: detected.mimeType,
          size: input.buffer.length,
          originalName: name(detected.ext),
          folderId: input.folderId ?? null,
          altText: input.altText ?? null,
          isPublic: rule.isPublic,
          uploadedById: input.uploadedById,
        },
      });
    } catch (err) {
      await this.deleteObjects([key]);
      throw err;
    }
    return this.finish(file, rule, input.buffer);
  }

  /** Stores an image the app produced (already WebP and clean). */
  async storeImage(input: StoreImageInput): Promise<File> {
    const rule = PURPOSE_RULES[input.purpose];
    const id = randomUUID();
    const key = objectKey(rule, id, 'webp');
    const variants: FileVariants = {};
    const written: string[] = [];
    try {
      await this.disk.put(key, input.buffer, { contentType: 'image/webp' });
      written.push(key);
      for (const [width, buffer] of Object.entries(input.variants ?? {})) {
        const variantKey = variantKeyOf(key, Number(width));
        await this.disk.put(variantKey, buffer, { contentType: 'image/webp' });
        written.push(variantKey);
        variants[width] = variantKey;
      }
      return await this.prisma.file.create({
        data: {
          id,
          key,
          purpose: input.purpose,
          kind: FileKind.IMAGE,
          status: FileStatus.READY,
          mimeType: 'image/webp',
          size: input.buffer.length,
          width: input.width,
          height: input.height,
          variants,
          originalName: input.originalName,
          isPublic: rule.isPublic,
          uploadedById: input.uploadedById,
        },
      });
    } catch (err) {
      await this.deleteObjects(written);
      throw err;
    }
  }

  /** Stores a document the app made itself (PDF, spreadsheet). */
  async storeGenerated(input: StoreGeneratedInput): Promise<File> {
    const rule = PURPOSE_RULES[input.purpose];
    const id = randomUUID();
    const ext = GENERATED_EXTENSIONS[input.mimeType];
    if (!ext) throw new Error(`Cannot store a generated ${input.mimeType}`);
    const key = objectKey(rule, id, ext);
    this.checkSize(rule, input.kind, input.buffer.length, input.originalName);
    await this.disk.put(key, input.buffer, { contentType: input.mimeType });
    try {
      return await this.prisma.file.create({
        data: {
          id,
          key,
          purpose: input.purpose,
          kind: input.kind,
          status: FileStatus.READY,
          mimeType: input.mimeType,
          size: input.buffer.length,
          originalName: cleanFileName(input.originalName, ext),
          isPublic: rule.isPublic,
          uploadedById: input.uploadedById,
        },
      });
    } catch (err) {
      await this.deleteObjects([key]);
      throw err;
    }
  }

  /** The bytes of a READY file (small files only: logos, templates). */
  async read(id: string): Promise<{ file: File; buffer: Buffer } | null> {
    const file = await this.prisma.file.findFirst({
      where: { id, status: FileStatus.READY },
    });
    if (!file) return null;
    return { file, buffer: await this.disk.getBuffer(file.key) };
  }

  /**
   * Downloads a file from a URL and stores it (the step 30 migration copies
   * Laravel's media this way), remembering the URL for redirects.
   */
  async importFromUrl(
    url: string,
    input: Omit<StoreInput, 'buffer' | 'originalName'> & {
      originalName?: string;
    },
  ): Promise<File> {
    const existing = await this.prisma.file.findUnique({
      where: { legacyUrl: url },
    });
    if (existing) return existing;
    const rule = PURPOSE_RULES[input.purpose];
    const limit = Math.max(...Object.values(rule.maxBytes));
    const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`GET ${url}: HTTP ${res.status}`);
    const length = Number(res.headers.get('content-length') ?? 0);
    if (length > limit) throw new Error(`${url} is larger than ${limit} bytes`);
    const buffer = Buffer.from(await res.arrayBuffer());
    const file = await this.store({
      ...input,
      buffer,
      originalName:
        input.originalName ??
        decodeURIComponent(new URL(url).pathname.split('/').pop() ?? 'file'),
    });
    return this.prisma.file.update({
      where: { id: file.id },
      data: { legacyUrl: url },
    });
  }

  // ---------------------------------------------------------- scanning

  /**
   * Scans (when the scanner is on and the file not too big for it), then
   * makes the image copies and marks the file READY. If the scanner is
   * down, the file waits as SCANNING and a job scans it later.
   */
  private async finish(
    file: File,
    rule: PurposeRule,
    buffer?: Buffer,
  ): Promise<File> {
    let scannedAt: Date | null = null;
    if (this.scanner.scans(file.size)) {
      try {
        const result = await this.scanner.scan(
          buffer ?? (await this.disk.get(file.key)).body,
        );
        if (!result.clean) {
          await this.destroy(file);
          this.logger.warn(
            `[FILES] Refused ${file.originalName} (${file.id}): ${result.signature}`,
          );
          throw new UnprocessableEntityException(
            `${file.originalName} was refused: the malware scanner found ${result.signature}.`,
          );
        }
        scannedAt = new Date();
      } catch (err) {
        if (!(err instanceof ScannerUnavailableError)) throw err;
        this.logger.warn(
          `[FILES] ${err.message}; ${file.id} waits for a later scan.`,
        );
        await this.scanQueue.add(
          FILE_SCAN_JOB,
          { fileId: file.id },
          {
            jobId: `scan:${file.id}`,
            attempts: 20,
            backoff: { type: 'exponential', delay: 30_000 },
            removeOnComplete: true,
            removeOnFail: { age: 30 * 24 * 3_600 },
          },
        );
        return this.prisma.file.update({
          where: { id: file.id },
          data: { status: FileStatus.SCANNING },
        });
      }
    }
    return this.process(file, rule, scannedAt, buffer);
  }

  /** Called by the scan job. Throws (to retry) while the scanner is down. */
  async rescan(id: string): Promise<FileStatus | null> {
    const file = await this.prisma.file.findUnique({ where: { id } });
    if (!file || file.status !== FileStatus.SCANNING) return null;
    const result = await this.scanner.scan(
      (await this.disk.get(file.key)).body,
    );
    if (!result.clean) {
      await this.deleteObjects(allKeys(file));
      await this.prisma.file.update({
        where: { id },
        data: { status: FileStatus.REJECTED, variants: {} },
      });
      this.logger.warn(
        `[FILES] ${file.originalName} (${id}) rejected after a later scan: ${result.signature}`,
      );
      return FileStatus.REJECTED;
    }
    await this.process(file, PURPOSE_RULES[file.purpose], new Date());
    return FileStatus.READY;
  }

  /** Image size and copies, then READY. */
  private async process(
    file: File,
    rule: PurposeRule,
    scannedAt: Date | null,
    buffer?: Buffer,
  ): Promise<File> {
    let width: number | null = null;
    let height: number | null = null;
    const variants: FileVariants = {};
    if (file.kind === FileKind.IMAGE) {
      const bytes = buffer ?? (await this.disk.getBuffer(file.key));
      try {
        const meta = await sharp(bytes).metadata();
        width = meta.width ?? null;
        height = meta.height ?? null;
        if (RESIZABLE.has(file.mimeType) && width) {
          for (const w of rule.variantWidths ?? []) {
            if (w >= width) continue;
            const variantKey = variantKeyOf(file.key, w);
            const copy = await sharp(bytes)
              .rotate()
              .resize({ width: w, withoutEnlargement: true })
              .webp({ quality: 82 })
              .toBuffer();
            await this.disk.put(variantKey, copy, {
              contentType: 'image/webp',
            });
            variants[String(w)] = variantKey;
          }
        }
      } catch (err) {
        await this.deleteObjects(Object.values(variants));
        await this.destroy(file);
        this.logger.warn(
          `[FILES] ${file.id}: image could not be read: ${(err as Error).message}`,
        );
        throw new BadRequestException(
          `${file.originalName} was refused: the image could not be read.`,
        );
      }
    }
    return this.prisma.file.update({
      where: { id: file.id },
      data: {
        status: FileStatus.READY,
        width,
        height,
        variants,
        scannedAt,
      },
    });
  }

  // -------------------------------------------------------------- links

  /** The public link of a public file (any status; check it yourself). */
  publicUrl(
    file: Pick<File, 'id' | 'mimeType'> & { variants?: unknown },
    width?: number,
  ): string {
    const variant = width ? pickVariant(file.variants, width) : null;
    return variant
      ? `${this.publicBase}/${file.id}-${variant}.webp`
      : `${this.publicBase}/${file.id}.${extensionOf(file.mimeType)}`;
  }

  /**
   * A link to the file (or its copy closest to `width`): public files by
   * their public link, private ones signed for an hour. Null until READY.
   */
  async url(
    file: Pick<
      File,
      | 'id'
      | 'key'
      | 'mimeType'
      | 'status'
      | 'isPublic'
      | 'purpose'
      | 'originalName'
    > & { variants?: unknown },
    { width }: { width?: number } = {},
  ): Promise<string | null> {
    if (file.status !== FileStatus.READY) return null;
    if (file.isPublic) return this.publicUrl(file, width);
    const variant = width ? pickVariant(file.variants, width) : null;
    const key = variant ? variantKeysOf(file)[variant] : file.key;
    return this.signer.signedUrl(key, {
      expiresIn: SIGNED_URL_TTL,
      ...(PURPOSE_RULES[file.purpose].download
        ? { disposition: 'attachment', filename: file.originalName }
        : { disposition: 'inline' }),
    });
  }

  /** The object to serve for a public link; null when there is none. */
  async publicObject(
    id: string,
    width?: number,
  ): Promise<{ key: string; file: File } | null> {
    const file = await this.prisma.file.findFirst({
      where: { id, isPublic: true, status: FileStatus.READY },
    });
    if (!file) return null;
    if (!width) return { key: file.key, file };
    const key = variantKeysOf(file)[String(width)];
    return key ? { key, file } : null;
  }

  // ----------------------------------------------------------- deleting

  /**
   * Deletes files: rows first (refused with 409 while a record still uses
   * one), then their objects. Missing ids are ignored.
   */
  async remove(ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const files = await this.prisma.file.findMany({
      where: { id: { in: [...ids] } },
    });
    try {
      await this.prisma.file.deleteMany({
        where: { id: { in: files.map((f) => f.id) } },
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2003'
      ) {
        throw new ConflictException(
          'A file is still used by a record (a product, an employee…); remove it there first.',
        );
      }
      throw err;
    }
    await this.deleteObjects(files.flatMap(allKeys));
    return files.length;
  }

  /** Row and objects of a file that never became usable. */
  private async destroy(file: File): Promise<void> {
    await this.prisma.file
      .delete({ where: { id: file.id } })
      .catch(() => undefined);
    await this.deleteObjects(allKeys(file));
  }

  /** Best effort: a leftover object is harmless, a failed request is not. */
  async deleteObjects(keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      await this.disk.delete(keys);
    } catch (err) {
      this.logger.warn(
        `[FILES] Could not delete ${keys.length} object(s): ${(err as Error).message}`,
      );
    }
  }

  // ------------------------------------------------------------ helpers

  private checkSize(
    rule: PurposeRule,
    kind: FileKind,
    size: number,
    name: string,
  ): void {
    const max = rule.maxBytes[kind] ?? 0;
    if (size > max) {
      throw new BadRequestException(
        `${name} is too large: at most ${max / 1024 / 1024} MB for this type.`,
      );
    }
    if (size <= 0) throw new BadRequestException(`${name} is empty.`);
  }

  /** The first bytes of an object. */
  private async readStart(key: string, bytes: number): Promise<Buffer> {
    const { body } = await this.disk.get(key, {
      range: { start: 0, end: bytes - 1 },
    });
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(Buffer.from(chunk as Buffer));
    return Buffer.concat(chunks);
  }
}

/** `<folder>/<yyyy>/<mm>/<id>.<ext>` */
function objectKey(rule: PurposeRule, id: string, ext: string): string {
  const now = new Date();
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${rule.folder}/${now.getUTCFullYear()}/${month}/${id}.${ext}`;
}

/** `media/2026/12/<id>.jpg` → `media/2026/12/<id>-320.webp` */
export function variantKeyOf(key: string, width: number): string {
  return `${key.replace(/\.[^./]+$/, '')}-${width}.webp`;
}

export function variantKeysOf(file: { variants?: unknown }): FileVariants {
  const variants = file.variants;
  return variants && typeof variants === 'object' && !Array.isArray(variants)
    ? (variants as FileVariants)
    : {};
}

function allKeys(file: File): string[] {
  return [file.key, ...Object.values(variantKeysOf(file))];
}

/** The smallest copy at least `width` wide, else the largest; as a string key. */
export function pickVariant(variants: unknown, width: number): string | null {
  const widths = Object.keys(variantKeysOf({ variants }))
    .map(Number)
    .sort((a, b) => a - b);
  if (widths.length === 0) return null;
  const fit = widths.find((w) => w >= width);
  return String(fit ?? widths[widths.length - 1]);
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/3gpp': '3gp',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/amr': 'amr',
};

/** What the app itself writes (document jobs). */
const GENERATED_EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/csv': 'csv',
};

function extensionOf(mimeType: string): string {
  return EXTENSIONS[mimeType] ?? 'bin';
}

/** The type a direct upload claims, if it is one this app stores. */
function claimedType(contentType: string): DetectedType | null {
  const mimeType = contentType.split(';')[0].trim().toLowerCase();
  const ext = EXTENSIONS[mimeType];
  if (!ext) return null;
  const kind = mimeType.startsWith('image/')
    ? FileKind.IMAGE
    : mimeType.startsWith('video/')
      ? FileKind.VIDEO
      : mimeType.startsWith('audio/')
        ? FileKind.AUDIO
        : FileKind.PDF;
  return { kind, mimeType, ext };
}
