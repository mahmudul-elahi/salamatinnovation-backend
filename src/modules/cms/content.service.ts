import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, BranchType, type Prisma } from '@prisma/client';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../common/time/calendar-date.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { PaginationDto } from '../../common/pagination/pagination.dto.js';
import { PrismaService } from '../../database/prisma.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import {
  imageChange,
  replaceImage,
  slotOf,
} from '../catalog/catalog-images.js';
import { pickSlug } from '../catalog/catalog-text.js';
import { isInUse, isUniqueViolation } from '../catalog/prisma-errors.js';
import type { ContentDef, ContentRow, Where } from './content.js';

type Tx = Prisma.TransactionClient;

interface Delegate {
  findMany(args: object): Promise<ContentRow[]>;
  findFirst(args: object): Promise<ContentRow | null>;
  count(args: object): Promise<number>;
  create(args: object): Promise<ContentRow>;
  update(args: object): Promise<ContentRow>;
  delete(args: object): Promise<ContentRow>;
}

/** Lists, adds, changes and deletes any kind of content (see ContentDef). */
@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
  ) {}

  async list(
    def: ContentDef,
    query: PaginationDto,
  ): Promise<PaginatedResult<object>> {
    const search = query.search?.trim();
    return this.page(
      def,
      {
        AND: [
          def.filter?.(query) ?? {},
          search
            ? {
                OR: def.search.map((field) => ({
                  [field]: { contains: search, mode: 'insensitive' },
                })),
              }
            : {},
        ],
      },
      query,
    );
  }

  async page(
    def: ContentDef,
    where: Where,
    query: { page: number; limit: number; skip: number },
    orderBy = def.orderBy,
  ): Promise<PaginatedResult<object>> {
    const table = delegate(this.prisma, def);
    const [rows, total] = await Promise.all([
      table.findMany({
        where,
        include: def.include,
        orderBy: [...orderBy, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      table.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => this.toDto(def, row)),
      total,
      query.page,
      query.limit,
    );
  }

  /** Everything that matches, for the website's short lists. */
  async all(def: ContentDef, where: Where, take = 500): Promise<object[]> {
    const rows = await delegate(this.prisma, def).findMany({
      where,
      include: def.include,
      orderBy: [...def.orderBy, { id: 'asc' }],
      take,
    });
    return rows.map((row) => this.toDto(def, row));
  }

  async find(def: ContentDef, where: Where): Promise<object> {
    return this.toDto(def, await this.load(def, where));
  }

  async load(
    def: ContentDef,
    where: Where,
    db: Tx = this.prisma,
  ): Promise<ContentRow> {
    const row = await delegate(db, def).findFirst({
      where,
      include: def.include,
    });
    if (!row) throw new NotFoundException(`${def.noun} not found.`);
    return row;
  }

  create(def: ContentDef, actorId: string, dto: object): Promise<object> {
    return this.save(def, actorId, dto, null);
  }

  update(
    def: ContentDef,
    actorId: string,
    id: string,
    dto: object,
  ): Promise<object> {
    return this.save(def, actorId, dto, id);
  }

  async remove(def: ContentDef, id: string): Promise<void> {
    const current = await this.load(def, { id });
    const files = await this.fileIds(def, current);
    try {
      await this.prisma.$transaction(async (tx) => {
        await delegate(tx, def).delete({ where: { id } });
        await this.record(tx, def, AuditAction.DELETED, current, null);
      });
    } catch (err) {
      if (isInUse(err)) {
        throw new ConflictException(
          `${String(current[def.label])} is in use; hide it or change what uses it first.`,
        );
      }
      throw err;
    }
    for (const fileId of files) await this.images.delete(fileId);
  }

  async setImage(
    def: ContentDef,
    id: string,
    key: string,
    buffer: Buffer | null,
  ): Promise<object> {
    const slot = slotOf(def.images ?? {}, key);
    const current = await this.load(def, { id });
    const previous = current[slot.field] as string | null;
    const row = await replaceImage(
      this.images,
      slot,
      buffer,
      previous,
      (fileId) =>
        this.prisma.$transaction(async (tx) => {
          const saved = await delegate(tx, def).update({
            where: { id },
            data: { [slot.field]: fileId },
            include: def.include,
          });
          await this.audit.record(
            {
              entityType: def.entity,
              entityId: id,
              entityLabel: labelOf(def, saved),
              action: AuditAction.UPDATED,
              ...imageChange(slot.label, previous, fileId),
            },
            tx,
          );
          return saved;
        }),
    );
    return this.toDto(def, row);
  }

  toDto(def: ContentDef, row: ContentRow): object {
    const dto: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
      if (key.endsWith('FileId')) {
        dto[key.replace(/FileId$/, 'Url')] = this.images.url(
          value as string | null,
        );
      } else if (def.days?.includes(key)) {
        dto[key] = value && toCalendarDate(value as Date);
      } else {
        dto[key] = value;
      }
    }
    return {
      ...dto,
      ...def.extra?.(row, (fileId) => this.images.url(fileId)),
    };
  }

  // ----------------------------------------------------------------- helpers

  private async save(
    def: ContentDef,
    actorId: string,
    dto: object,
    id: string | null,
  ): Promise<object> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const current = id ? await this.load(def, { id }, tx) : null;
        const data: Record<string, unknown> = { ...dto };
        for (const day of def.days ?? []) {
          if (typeof data[day] === 'string') {
            data[day] = fromCalendarDate(data[day]);
          }
        }
        if (typeof data.storefrontId === 'string') {
          await checkStore(tx, data.storefrontId);
        }
        // A slug is kept when the name changes.
        if (def.slug && !data.slug) {
          delete data.slug;
          if (!current) data.slug = await this.freeSlug(tx, def, data);
        }
        await def.prepare?.(data, { tx, current, actorId });
        const table = delegate(tx, def);
        const saved = current
          ? await table.update({
              where: { id },
              data,
              include: def.include,
            })
          : await table.create({ data, include: def.include });
        await def.after?.(tx, saved);
        await this.record(
          tx,
          def,
          current ? AuditAction.UPDATED : AuditAction.CREATED,
          current,
          saved,
        );
        return saved;
      });
      return this.toDto(def, row);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          `Another ${def.noun.toLowerCase()} has this slug.`,
        );
      }
      if (isInUse(err)) {
        throw new BadRequestException(
          'Something this refers to does not exist.',
        );
      }
      throw err;
    }
  }

  private freeSlug(
    tx: Tx,
    def: ContentDef,
    data: Record<string, unknown>,
  ): Promise<string> {
    return pickSlug(String(data[def.label]), async (prefix) => {
      const rows = await delegate(tx, def).findMany({
        where: {
          slug: { startsWith: prefix },
          ...(def.slug === 'per-store' && { storefrontId: data.storefrontId }),
        },
        select: { id: true, slug: true },
      });
      return rows.map((row) => String(row.slug));
    });
  }

  private record(
    tx: Tx,
    def: ContentDef,
    action: AuditAction,
    before: ContentRow | null,
    after: ContentRow | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        entityType: def.entity,
        entityId: row.id,
        entityLabel: labelOf(def, row),
        action,
        before: before && snapshot(before),
        after: after && snapshot(after),
      },
      tx,
    );
  }

  /** Its images, gallery included. */
  private async fileIds(def: ContentDef, row: ContentRow): Promise<string[]> {
    const own = Object.values(def.images ?? {}).map((s) => row[s.field]);
    const gallery =
      def.model === 'outlet'
        ? await this.prisma.outletImage.findMany({
            where: { outletId: row.id },
            select: { fileId: true },
          })
        : [];
    return [...own, ...gallery.map((i) => i.fileId)].filter(
      (id): id is string => typeof id === 'string',
    );
  }
}

const delegate = (db: Tx, def: ContentDef) =>
  db[def.model] as unknown as Delegate;

const labelOf = (def: ContentDef, row: ContentRow) =>
  ((row[def.label] as string | null) ?? def.noun).slice(0, 190);

async function checkStore(tx: Tx, id: string): Promise<void> {
  const store = await tx.branch.findFirst({
    where: { id, type: BranchType.ONLINE },
    select: { id: true },
  });
  if (!store) {
    throw new BadRequestException(
      'storefrontId must be an online store (a branch of type ONLINE).',
    );
  }
}

/** Numbers the app keeps itself. */
const COUNTERS = new Set(['createdAt', 'updatedAt', 'views', '_count']);

/** Columns as people read them: related records by name, long text by size. */
export function snapshot(row: ContentRow): AuditSnapshot {
  const fields: AuditSnapshot = {};
  for (const [key, value] of Object.entries(row)) {
    if (key === 'id' || key.endsWith('Id') || COUNTERS.has(key)) continue;
    if (typeof value === 'string') {
      fields[key] = value.length > 300 ? fingerprint(value) : value;
    } else if (key === 'blocks') {
      fields[key] = fingerprint(JSON.stringify(value));
    } else if (Array.isArray(value)) {
      fields[key] = value.map(nameOf);
    } else if (value && typeof value === 'object' && !(value instanceof Date)) {
      fields[key] = nameOf(value);
    } else {
      fields[key] = value as Date | number | boolean | null;
    }
  }
  return fields;
}

const fingerprint = (text: string) =>
  `${text.length} characters (${createHash('sha256').update(text).digest('hex').slice(0, 8)})`;

function nameOf(value: unknown): string {
  if (typeof value === 'string') return value;
  const { name, tag, id } = value as {
    name?: string;
    tag?: { name: string };
    id?: string;
  };
  return name ?? tag?.name ?? id ?? '';
}
