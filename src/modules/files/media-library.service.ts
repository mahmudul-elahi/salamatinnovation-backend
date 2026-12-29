import { createHash } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  type File,
  FileKind,
  FilePurpose,
  FileStatus,
  type Prisma,
} from '@prisma/client';
import { compare, hash } from '@node-rs/bcrypt';
import { hasPermission } from '../../common/authorization/can-grant.js';
import { toOrderBy } from '../../common/pagination/order-by.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import { RedisService } from '../../infrastructure/redis/redis.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import type {
  CreateFolderDto,
  FolderDto,
  UpdateFolderDto,
} from './dto/file-folder.dto.js';
import {
  type CreateUploadDto,
  type FileDto,
  type FileListQueryDto,
  type FileStatsDto,
  type KindStatsDto,
  FILE_SORT_FIELDS,
  ROOT,
  type UpdateFileDto,
  type UploadCreatedDto,
} from './dto/file.dto.js';
import { FilesService, pickVariant, variantKeysOf } from './files.service.js';

const include = {
  uploadedBy: { select: { id: true, name: true } },
} satisfies Prisma.FileInclude;

type Row = Prisma.FileGetPayload<{ include: typeof include }>;

interface FolderNode {
  id: string;
  name: string;
  parentId: string | null;
  isLocked: boolean;
  pinHash: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Files shown in the library: uploads still waiting are not. */
const LISTED = [FileStatus.SCANNING, FileStatus.READY, FileStatus.REJECTED];

/** How long a folder opened with its PIN stays open for that session. */
const PIN_OPEN_MS = 60 * 60_000;
const PIN_MAX_ATTEMPTS = 5;
const PIN_ATTEMPTS_WINDOW_MS = 15 * 60_000;

const Keys = {
  opened: (sessionId: string, folderId: string) =>
    `folder_opened:${sessionId}:${folderId}`,
  attempts: (userId: string, folderId: string) =>
    `folder_pin_attempts:${userId}:${folderId}`,
};

/**
 * The media library (Laravel `medias`, `media-folders`): folders, uploads,
 * names and alt text, deletes. Only MEDIA files are in it; employee
 * documents and the like are reached through their own records.
 *
 * Locked folders, and every folder below one, show their files only to
 * holders of files:locked, and to a session that entered the folder's PIN.
 * The lock is about browsing: media files are
 * public, so anyone given a file's link can still open it.
 */
@Injectable()
export class MediaLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
    private readonly redis: RedisService,
  ) {}

  // ------------------------------------------------------------ folders

  async listFolders(
    user: RequestUser,
    parentId?: string,
    asRoleId?: string,
  ): Promise<FolderDto[]> {
    const viewer = asRoleId
      ? await this.roleViewer(user, asRoleId)
      : { canRead: true, canOpenLocked: canOpenLocked(user) };
    const folders = await this.folders();
    const locked = lockedIds(folders);
    // A preview of a role shows no folder opened with a PIN.
    const closed = asRoleId ? locked : await this.closedTo(user, folders);
    const counts = await this.prisma.file.groupBy({
      by: ['folderId'],
      where: { purpose: FilePurpose.MEDIA, status: { in: LISTED } },
      _count: true,
    });
    const fileCount = new Map(counts.map((c) => [c.folderId, c._count]));
    const children = new Map<string | null, number>();
    for (const f of folders) {
      children.set(f.parentId, (children.get(f.parentId) ?? 0) + 1);
    }
    const parent = parentId === ROOT ? null : parentId;
    return folders
      .filter((f) => parentId === undefined || f.parentId === parent)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => ({
        id: f.id,
        name: f.name,
        parentId: f.parentId,
        isLocked: f.isLocked,
        locked: locked.has(f.id),
        canOpen: viewer.canRead && (!closed.has(f.id) || viewer.canOpenLocked),
        hasPin: f.pinHash !== null,
        fileCount: fileCount.get(f.id) ?? 0,
        folderCount: children.get(f.id) ?? 0,
        createdAt: f.createdAt,
        updatedAt: f.updatedAt,
      }));
  }

  /** What a role may open, for the "view as" preview (files:locked only). */
  private async roleViewer(user: RequestUser, roleId: string) {
    if (!canOpenLocked(user)) {
      throw new ForbiddenException(
        'Previewing a role needs the files:locked permission.',
      );
    }
    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      select: {
        permissions: {
          where: {
            permission: { name: { in: ['files:read', 'files:locked'] } },
          },
          select: { permission: { select: { name: true } } },
        },
      },
    });
    if (!role) throw new NotFoundException('Role not found.');
    const names = new Set(role.permissions.map((p) => p.permission.name));
    return {
      canRead: names.has('files:read'),
      canOpenLocked: names.has('files:locked'),
    };
  }

  async createFolder(
    user: RequestUser,
    dto: CreateFolderDto,
  ): Promise<FolderDto> {
    const folders = await this.folders();
    const parentId = dto.parentId ?? null;
    if (parentId) await this.openable(user, folders, parentId);
    this.uniqueName(folders, parentId, dto.name);
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.fileFolder.create({
        data: { name: dto.name, parentId, createdById: user.id },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.FileFolder,
          entityId: row.id,
          entityLabel: path(folders, parentId, row.name),
          action: AuditAction.CREATED,
          after: { name: row.name, parent: path(folders, parentId) },
        },
        tx,
      );
      return row;
    });
    return this.folderDto(user, created.id);
  }

  async updateFolder(
    user: RequestUser,
    id: string,
    dto: UpdateFolderDto,
  ): Promise<FolderDto> {
    const folders = await this.folders();
    const folder = await this.openable(user, folders, id);
    if (dto.isLocked !== undefined && !canOpenLocked(user)) {
      throw new ForbiddenException(
        'Locking and unlocking folders needs the files:locked permission.',
      );
    }
    const parentId =
      dto.parentId === undefined ? folder.parentId : dto.parentId;
    if (parentId !== folder.parentId && parentId) {
      await this.openable(user, folders, parentId);
      if (descendantIds(folders, id).has(parentId)) {
        throw new ConflictException(
          'A folder cannot be moved into itself or a folder inside it.',
        );
      }
    }
    const name = dto.name ?? folder.name;
    if (name !== folder.name || parentId !== folder.parentId) {
      this.uniqueName(folders, parentId, name, id);
    }
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.fileFolder.update({
        where: { id },
        data: { name, parentId, isLocked: dto.isLocked },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.FileFolder,
          entityId: id,
          entityLabel: path(folders, parentId, name),
          action: AuditAction.UPDATED,
          before: folderSnapshot(folders, folder),
          after: folderSnapshot(folders, updated),
        },
        tx,
      );
    });
    return this.folderDto(user, id);
  }

  /**
   * Deletes a folder. With `recursive`, also the folders and media files
   * inside (refused while a file is in use elsewhere); otherwise only an
   * empty folder.
   */
  async deleteFolder(
    user: RequestUser,
    id: string,
    recursive: boolean,
  ): Promise<void> {
    const folders = await this.folders();
    const folder = await this.openable(user, folders, id);
    const ids = [...descendantIds(folders, id)];
    const files = await this.prisma.file.findMany({
      where: { folderId: { in: ids } },
      select: { id: true },
    });
    if (!recursive && (ids.length > 1 || files.length > 0)) {
      throw new ConflictException(
        'The folder is not empty: move or delete what is inside, or delete with recursive=true.',
      );
    }
    if (recursive) {
      const closed = await this.closedTo(user, folders);
      if (ids.some((f) => closed.has(f))) {
        throw new ForbiddenException(
          'A locked folder is inside; deleting it needs files:locked.',
        );
      }
    }
    await this.files.remove(files.map((f) => f.id));
    // Deepest first: a folder cannot go while it still has children.
    const depth = (folderId: string) => ancestors(folders, folderId).length;
    const order = ids.sort((a, b) => depth(b) - depth(a));
    await this.prisma.$transaction(async (tx) => {
      for (const folderId of order) {
        await tx.fileFolder.delete({ where: { id: folderId } });
      }
      await this.audit.record(
        {
          entityType: AuditEntity.FileFolder,
          entityId: id,
          entityLabel: path(folders, folder.parentId, folder.name),
          action: AuditAction.DELETED,
          before: {
            ...folderSnapshot(folders, folder),
            contents: `${ids.length - 1} folder(s), ${files.length} file(s)`,
          },
        },
        tx,
      );
    });
  }

  /** Sets or changes the PIN; sessions that entered the old one lose it. */
  async setPin(user: RequestUser, id: string, pin: string): Promise<FolderDto> {
    return this.changePin(user, id, await hash(pin));
  }

  async removePin(user: RequestUser, id: string): Promise<FolderDto> {
    return this.changePin(user, id, null);
  }

  private async changePin(
    user: RequestUser,
    id: string,
    pinHash: string | null,
  ): Promise<FolderDto> {
    const folders = await this.folders();
    const folder = await this.openable(user, folders, id);
    if (pinHash === null && folder.pinHash === null) {
      return this.folderDto(user, id);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.fileFolder.update({ where: { id }, data: { pinHash } });
      await this.audit.record(
        {
          entityType: AuditEntity.FileFolder,
          entityId: id,
          entityLabel: path(folders, folder.parentId, folder.name),
          action: AuditAction.UPDATED,
          before: { pin: folder.pinHash ? 'Set' : 'None' },
          after: {
            pin: !pinHash ? 'None' : folder.pinHash ? 'Changed' : 'Set',
          },
        },
        tx,
      );
    });
    return this.folderDto(user, id);
  }

  /** Opens a locked folder for this session with its PIN. */
  async unlockFolder(
    user: RequestUser,
    id: string,
    pin: string,
  ): Promise<FolderDto> {
    const folder = (await this.folders()).find((f) => f.id === id);
    if (!folder) throw new NotFoundException('Folder not found.');
    if (!folder.pinHash) {
      throw new ConflictException('This folder has no PIN.');
    }
    // Counted before comparing, so parallel guesses cannot exceed the limit.
    const attemptsKey = Keys.attempts(user.id, id);
    const attempt = await this.redis.increment(
      attemptsKey,
      PIN_ATTEMPTS_WINDOW_MS,
    );
    if (attempt > PIN_MAX_ATTEMPTS) {
      const waitMs = await this.redis.client.pttl(attemptsKey);
      throw new HttpException(
        {
          message: 'Too many wrong PINs. Try again later.',
          code: 'PIN_ATTEMPTS',
          retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (!(await compare(pin, folder.pinHash))) {
      throw new ForbiddenException({
        message: 'Wrong PIN.',
        code: 'WRONG_PIN',
        attemptsLeft: PIN_MAX_ATTEMPTS - attempt,
      });
    }
    await this.redis.del(attemptsKey);
    await this.redis.set(
      Keys.opened(user.sessionId, id),
      fingerprint(folder.pinHash),
      PIN_OPEN_MS,
    );
    return this.folderDto(user, id);
  }

  // -------------------------------------------------------------- files

  async list(
    user: RequestUser,
    query: FileListQueryDto,
  ): Promise<PaginatedResult<FileDto>> {
    const folders = await this.folders();
    const closed = await this.closedTo(user, folders);
    const folderId = query.folderId === ROOT ? null : query.folderId;
    if (folderId) await this.openable(user, folders, folderId);
    const search = query.search?.trim();
    const where: Prisma.FileWhereInput = {
      purpose: FilePurpose.MEDIA,
      status: { in: LISTED },
      kind: query.kind,
      ...(query.folderId !== undefined && { folderId }),
      ...(query.folderId === undefined &&
        closed.size > 0 && {
          OR: [{ folderId: null }, { folderId: { notIn: [...closed] } }],
        }),
      ...(search && {
        AND: [
          {
            OR: [
              { originalName: { contains: search, mode: 'insensitive' } },
              { altText: { contains: search, mode: 'insensitive' } },
            ],
          },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.file.findMany({
        where,
        include,
        orderBy: query.sortBy
          ? toOrderBy(query, FILE_SORT_FIELDS, 'createdAt')
          : { createdAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.file.count({ where }),
    ]);
    return createPaginatedResult(
      await Promise.all(rows.map((row) => this.toDto(row))),
      total,
      query.page,
      query.limit,
    );
  }

  async get(user: RequestUser, id: string): Promise<FileDto> {
    return this.toDto(await this.load(user, id));
  }

  async stats(): Promise<FileStatsDto> {
    const [byKind, folders, lockedFolders] = await Promise.all([
      this.prisma.file.groupBy({
        by: ['kind'],
        where: { purpose: FilePurpose.MEDIA, status: { in: LISTED } },
        _count: true,
        _sum: { size: true },
      }),
      this.prisma.fileFolder.count(),
      this.prisma.fileFolder.count({ where: { isLocked: true } }),
    ]);
    const kinds = Object.fromEntries(
      Object.values(FileKind).map((kind) => [kind, { count: 0, bytes: 0 }]),
    ) as Record<FileKind, KindStatsDto>;
    for (const row of byKind) {
      kinds[row.kind] = { count: row._count, bytes: row._sum.size ?? 0 };
    }
    const all = Object.values(kinds);
    return {
      totalFiles: all.reduce((sum, k) => sum + k.count, 0),
      totalBytes: all.reduce((sum, k) => sum + k.bytes, 0),
      byKind: kinds,
      folders,
      lockedFolders,
    };
  }

  /** A link to upload one file straight to storage. */
  async createUpload(
    user: RequestUser,
    dto: CreateUploadDto,
  ): Promise<UploadCreatedDto> {
    if (dto.folderId) {
      await this.openable(user, await this.folders(), dto.folderId);
    }
    const { file, upload } = await this.files.createUpload(user.id, {
      purpose: FilePurpose.MEDIA,
      name: dto.name,
      contentType: dto.contentType,
      size: dto.size,
      folderId: dto.folderId,
      altText: dto.altText,
    });
    return {
      file: await this.toDto({ ...file, uploadedBy: null }),
      upload,
    };
  }

  async confirm(user: RequestUser, id: string): Promise<FileDto> {
    const file = await this.files.confirm(user.id, id);
    await this.recordCreated(file);
    return this.get(user, file.id);
  }

  /** Files sent through the API (multipart); all or none are kept. */
  async upload(
    user: RequestUser,
    folderId: string | undefined,
    uploads: { buffer: Buffer; originalname: string }[],
  ): Promise<FileDto[]> {
    if (folderId) await this.openable(user, await this.folders(), folderId);
    const stored: File[] = [];
    try {
      for (const upload of uploads) {
        stored.push(
          await this.files.store({
            buffer: upload.buffer,
            originalName: upload.originalname,
            latin1Name: true,
            purpose: FilePurpose.MEDIA,
            uploadedById: user.id,
            folderId,
          }),
        );
      }
    } catch (err) {
      await this.files.remove(stored.map((f) => f.id));
      throw err;
    }
    for (const file of stored) await this.recordCreated(file);
    return Promise.all(stored.map((file) => this.get(user, file.id)));
  }

  async update(
    user: RequestUser,
    id: string,
    dto: UpdateFileDto,
  ): Promise<FileDto> {
    const file = await this.load(user, id);
    const folders = await this.folders();
    if (dto.folderId) await this.openable(user, folders, dto.folderId);
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.file.update({
        where: { id },
        data: {
          originalName: dto.name,
          altText: dto.altText === undefined ? undefined : dto.altText || null,
          folderId: dto.folderId,
        },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.File,
          entityId: id,
          entityLabel: updated.originalName,
          action: AuditAction.UPDATED,
          before: fileSnapshot(folders, file),
          after: fileSnapshot(folders, updated),
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** Deletes media files; all must be ones you can see. */
  async remove(user: RequestUser, ids: string[]): Promise<number> {
    const folders = await this.folders();
    const files = await this.prisma.file.findMany({
      where: { id: { in: ids }, purpose: FilePurpose.MEDIA },
    });
    const closed = await this.closedTo(user, folders);
    const visible = files.filter((f) => !f.folderId || !closed.has(f.folderId));
    if (visible.length !== ids.length) {
      throw new NotFoundException('File not found.');
    }
    const deleted = await this.files.remove(ids);
    for (const file of visible) {
      await this.audit.record({
        entityType: AuditEntity.File,
        entityId: file.id,
        entityLabel: file.originalName,
        action: AuditAction.DELETED,
        before: fileSnapshot(folders, file),
      });
    }
    return deleted;
  }

  // ------------------------------------------------------------ helpers

  private async load(user: RequestUser, id: string): Promise<Row> {
    const row = await this.prisma.file.findFirst({
      where: { id, purpose: FilePurpose.MEDIA, status: { in: LISTED } },
      include,
    });
    if (!row) throw new NotFoundException('File not found.');
    if (row.folderId) {
      const closed = await this.closedTo(user, await this.folders());
      if (closed.has(row.folderId)) {
        throw new NotFoundException('File not found.');
      }
    }
    return row;
  }

  private async recordCreated(file: File): Promise<void> {
    const folders = await this.folders();
    await this.audit.record({
      entityType: AuditEntity.File,
      entityId: file.id,
      entityLabel: file.originalName,
      action: AuditAction.CREATED,
      after: fileSnapshot(folders, file),
    });
  }

  private folders(): Promise<FolderNode[]> {
    return this.prisma.fileFolder.findMany({
      select: {
        id: true,
        name: true,
        parentId: true,
        isLocked: true,
        pinHash: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  private async folderDto(user: RequestUser, id: string): Promise<FolderDto> {
    const all = await this.listFolders(user);
    return all.find((f) => f.id === id)!;
  }

  /** The locked folders this session may not open. */
  private async closedTo(
    user: RequestUser,
    folders: FolderNode[],
  ): Promise<Set<string>> {
    if (canOpenLocked(user)) return new Set();
    const withPin = folders.filter((f) => f.isLocked && f.pinHash);
    if (withPin.length === 0) return lockedIds(folders);
    const opened = await this.redis.client.mget(
      withPin.map((f) => Keys.opened(user.sessionId, f.id)),
    );
    const openIds = new Set(
      withPin
        .filter((f, i) => opened[i] === fingerprint(f.pinHash!))
        .map((f) => f.id),
    );
    return lockedIds(
      folders.map((f) => (openIds.has(f.id) ? { ...f, isLocked: false } : f)),
    );
  }

  /** The folder, if it exists and the user may open it. */
  private async openable(
    user: RequestUser,
    folders: FolderNode[],
    id: string,
  ): Promise<FolderNode> {
    const folder = folders.find((f) => f.id === id);
    if (!folder) throw new NotFoundException('Folder not found.');
    if ((await this.closedTo(user, folders)).has(id)) {
      throw new ForbiddenException({
        message:
          'This folder is locked: opening it needs its PIN or files:locked.',
        code: 'FOLDER_LOCKED',
      });
    }
    return folder;
  }

  private uniqueName(
    folders: FolderNode[],
    parentId: string | null,
    name: string,
    exceptId?: string,
  ): void {
    const taken = folders.some(
      (f) =>
        f.parentId === parentId &&
        f.id !== exceptId &&
        f.name.toLowerCase() === name.toLowerCase(),
    );
    if (taken) {
      throw new ConflictException('A folder with this name is already there.');
    }
  }

  private async toDto(row: Row): Promise<FileDto> {
    const variants = Object.keys(variantKeysOf(row))
      .map(Number)
      .sort((a, b) => a - b);
    const url = await this.files.url(row);
    const smallest = pickVariant(row.variants, 1);
    return {
      id: row.id,
      name: row.originalName,
      kind: row.kind,
      mimeType: row.mimeType,
      size: row.size,
      width: row.width,
      height: row.height,
      altText: row.altText,
      folderId: row.folderId,
      status: row.status,
      isPublic: row.isPublic,
      url,
      thumbnailUrl:
        row.kind !== FileKind.IMAGE
          ? null
          : smallest
            ? await this.files.url(row, { width: Number(smallest) })
            : url,
      variants: await Promise.all(
        variants.map(async (width) => ({
          width,
          url: (await this.files.url(row, { width }))!,
        })),
      ),
      uploadedBy: row.uploadedBy,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}

const canOpenLocked = (user: RequestUser) =>
  hasPermission(user, 'files:locked');

/** Ties an opened folder to its PIN, so a new PIN closes it again. */
const fingerprint = (pinHash: string) =>
  createHash('sha256').update(pinHash).digest('hex');

/** The folder and its ancestors, nearest first. */
function ancestors(folders: FolderNode[], id: string | null): FolderNode[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain: FolderNode[] = [];
  const seen = new Set<string>();
  let current = id ? byId.get(id) : undefined;
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return chain;
}

/** Folders locked themselves or by a folder above them. */
export function lockedIds(folders: FolderNode[]): Set<string> {
  return new Set(
    folders
      .filter((f) => ancestors(folders, f.id).some((a) => a.isLocked))
      .map((f) => f.id),
  );
}

/** The folder and every folder below it. */
export function descendantIds(folders: FolderNode[], id: string): Set<string> {
  const ids = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) {
      if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) {
        ids.add(f.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** "Banners / Summer" */
function path(
  folders: FolderNode[],
  parentId: string | null,
  name?: string,
): string {
  const names = ancestors(folders, parentId)
    .reverse()
    .map((f) => f.name);
  if (name) names.push(name);
  return names.length ? names.join(' / ') : '(top level)';
}

function folderSnapshot(
  folders: FolderNode[],
  folder: { name: string; parentId: string | null; isLocked: boolean },
): AuditSnapshot {
  return {
    name: folder.name,
    parent: path(folders, folder.parentId),
    locked: folder.isLocked ? 'Yes' : 'No',
  };
}

function fileSnapshot(
  folders: FolderNode[],
  file: Pick<
    File,
    'originalName' | 'altText' | 'folderId' | 'mimeType' | 'size'
  >,
): AuditSnapshot {
  return {
    name: file.originalName,
    altText: file.altText,
    folder: path(folders, file.folderId),
    type: file.mimeType,
    size: String(file.size),
  };
}
