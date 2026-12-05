import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditAction, Prisma, SeoEntityType } from '@prisma/client';
import { isUUID } from 'class-validator';
import { toOrderBy } from '../../../common/pagination/order-by.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { PublicImagesService } from '../../../infrastructure/images/public-images.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { CatalogEvent } from '../catalog.events.js';
import {
  imageChange,
  type ImageSlots,
  replaceImage,
  slotOf,
} from '../catalog-images.js';
import { pickSlug } from '../catalog-text.js';
import {
  CATEGORY_SORT_FIELDS,
  type CategoryDto,
  type CategoryListQueryDto,
  type CategoryOrderNodeDto,
  type CategoryTreeNodeDto,
  type CreateCategoryDto,
  type UpdateCategoryDto,
} from '../dto/category.dto.js';
import { isInUse, isUniqueViolation } from '../prisma-errors.js';

type ImageField =
  'logoFileId' | 'secondaryLogoFileId' | 'bannerFileId' | 'infoBannerFileId';

/** `PUT /categories/:id/images/:key`; sizes as the admin screen shows them. */
export const CATEGORY_IMAGES: ImageSlots<ImageField> = {
  logo: { field: 'logoFileId', label: 'Logo', maxEdge: 320 },
  'secondary-logo': {
    field: 'secondaryLogoFileId',
    label: 'Secondary logo',
    maxEdge: 320,
  },
  banner: { field: 'bannerFileId', label: 'Banner', maxEdge: 1600 },
  'info-banner': {
    field: 'infoBannerFileId',
    label: 'Info banner',
    maxEdge: 1600,
  },
};

const include = {
  parent: { select: { id: true, name: true } },
  _count: {
    select: { products: { where: { deletedAt: null } }, children: true },
  },
} satisfies Prisma.CategoryInclude;

type Row = Prisma.CategoryGetPayload<{ include: typeof include }>;

/** Product categories, nested to any depth. */
@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
    private readonly events: EventEmitter2,
  ) {}

  async list(
    query: CategoryListQueryDto,
  ): Promise<PaginatedResult<CategoryDto>> {
    const search = query.search?.trim();
    if (
      query.parentId &&
      query.parentId !== 'root' &&
      !isUUID(query.parentId)
    ) {
      throw new BadRequestException('parentId must be a UUID or "root".');
    }
    const where: Prisma.CategoryWhereInput = {
      isActive: query.isActive,
      ...(query.parentId && {
        parentId: query.parentId === 'root' ? null : query.parentId,
      }),
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { slug: { contains: search.toLowerCase() } },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.category.findMany({
        where,
        include,
        orderBy: [
          toOrderBy(query, CATEGORY_SORT_FIELDS, 'createdAt'),
          { id: 'asc' },
        ],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.category.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => this.toDto(row)),
      total,
      query.page,
      query.limit,
    );
  }

  /** Every category as a tree, siblings in their order. */
  async tree(activeOnly = false): Promise<CategoryTreeNodeDto[]> {
    const rows = await this.prisma.category.findMany({
      where: activeOnly ? { isActive: true } : {},
      select: {
        id: true,
        parentId: true,
        name: true,
        slug: true,
        sortOrder: true,
        isActive: true,
        logoFileId: true,
        _count: { select: { products: { where: { deletedAt: null } } } },
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const nodes = new Map<string, CategoryTreeNodeDto>();
    for (const row of rows) {
      nodes.set(row.id, {
        id: row.id,
        name: row.name,
        slug: row.slug,
        sortOrder: row.sortOrder,
        isActive: row.isActive,
        logoUrl: this.images.url(row.logoFileId),
        productCount: row._count.products,
        children: [],
      });
    }
    const roots: CategoryTreeNodeDto[] = [];
    for (const row of rows) {
      const node = nodes.get(row.id)!;
      const parent = row.parentId ? nodes.get(row.parentId) : undefined;
      // An inactive parent hides its branch from an active-only tree.
      if (row.parentId && !parent) continue;
      (parent ? parent.children : roots).push(node);
    }
    return roots;
  }

  async findById(id: string): Promise<CategoryDto> {
    return this.toDto(await this.load(id));
  }

  async create(dto: CreateCategoryDto): Promise<CategoryDto> {
    const parentId = dto.parentId ?? null;
    if (parentId) await this.requireCategory(parentId, 'Parent category');
    const slug = dto.slug ?? (await this.freeSlug(dto.name));
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.category.create({
          data: {
            name: dto.name,
            slug,
            parentId,
            title: dto.title ?? null,
            description: dto.description ?? null,
            tags: dto.tags ?? [],
            isActive: dto.isActive ?? true,
            sortOrder: await this.nextOrder(tx, parentId),
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Category,
            entityId: created.id,
            entityLabel: created.name,
            action: AuditAction.CREATED,
            after: snapshot(created),
          },
          tx,
        );
        return created;
      }),
    );
    this.changed(row.id);
    return this.toDto(row);
  }

  async update(id: string, dto: UpdateCategoryDto): Promise<CategoryDto> {
    const current = await this.load(id);
    const moving =
      dto.parentId !== undefined && (dto.parentId ?? null) !== current.parentId;
    if (moving && dto.parentId) await this.checkParent(id, dto.parentId);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const updated = await tx.category.update({
          where: { id },
          data: {
            name: dto.name,
            slug: dto.slug,
            title: dto.title,
            description: dto.description,
            tags: dto.tags,
            isActive: dto.isActive,
            ...(moving && {
              parentId: dto.parentId ?? null,
              sortOrder: await this.nextOrder(tx, dto.parentId ?? null),
            }),
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Category,
            entityId: id,
            entityLabel: updated.name,
            action: AuditAction.UPDATED,
            before: snapshot(current),
            after: snapshot(updated),
          },
          tx,
        );
        return updated;
      }),
    );
    this.changed(id);
    return this.toDto(row);
  }

  async setStatus(id: string, isActive: boolean): Promise<CategoryDto> {
    return this.update(id, { isActive });
  }

  /** Only while it has no sub-categories and no products. */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    if (current._count.children > 0) {
      throw new ConflictException(
        `It has ${current._count.children} sub-categories; move or delete them first.`,
      );
    }
    const products = await this.prisma.product.count({
      where: { categoryId: id },
    });
    if (products > 0) {
      throw new ConflictException(
        `${products} products (deleted ones included) are in it; move them first, or hide the category (isActive: false).`,
      );
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.category.delete({ where: { id } });
        // Its meta tags (SEO rows point at it by ID only).
        await tx.seoMeta.deleteMany({
          where: { entityType: SeoEntityType.CATEGORY, entityId: id },
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Category,
            entityId: id,
            entityLabel: current.name,
            action: AuditAction.DELETED,
            before: snapshot(current),
          },
          tx,
        );
      });
    } catch (err) {
      if (isInUse(err)) {
        throw new ConflictException(
          'The category is in use; hide it instead (isActive: false).',
        );
      }
      throw err;
    }
    for (const slot of Object.values(CATEGORY_IMAGES)) {
      await this.images.delete(current[slot.field]);
    }
    this.changed(id);
  }

  /**
   * Saves a drag-and-drop tree: each listed category gets the parent it is
   * under and its position among its siblings. Others stay where they are.
   */
  async reorder(items: CategoryOrderNodeDto[]): Promise<CategoryTreeNodeDto[]> {
    const places = new Map<
      string,
      { parentId: string | null; sortOrder: number }
    >();
    const walk = (nodes: CategoryOrderNodeDto[], parentId: string | null) => {
      nodes.forEach((node, index) => {
        if (places.has(node.id)) {
          throw new BadRequestException(`Category ${node.id} is listed twice.`);
        }
        places.set(node.id, { parentId, sortOrder: index + 1 });
        walk(node.children ?? [], node.id);
      });
    };
    walk(items, null);
    const ids = [...places.keys()];
    const current = await this.prisma.category.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        name: true,
        parentId: true,
        sortOrder: true,
        parent: { select: { name: true } },
      },
    });
    if (current.length !== ids.length) {
      throw new BadRequestException('Category not found.');
    }
    const names = new Map(current.map((row) => [row.id, row.name]));
    const changed = current.filter((row) => {
      const place = places.get(row.id)!;
      return (
        place.parentId !== row.parentId || place.sortOrder !== row.sortOrder
      );
    });
    await this.prisma.$transaction(async (tx) => {
      for (const row of changed) {
        const place = places.get(row.id)!;
        await tx.category.update({ where: { id: row.id }, data: place });
        if (place.parentId !== row.parentId) {
          const parentName = place.parentId
            ? (names.get(place.parentId) ?? null)
            : null;
          await this.audit.record(
            {
              entityType: AuditEntity.Category,
              entityId: row.id,
              entityLabel: row.name,
              action: AuditAction.UPDATED,
              before: { parent: row.parent?.name ?? null },
              after: { parent: parentName },
            },
            tx,
          );
        }
      }
    });
    if (changed.length > 0) this.changed(null);
    return this.tree();
  }

  async setImage(
    id: string,
    key: string,
    buffer: Buffer | null,
  ): Promise<CategoryDto> {
    const slot = slotOf(CATEGORY_IMAGES, key);
    const current = await this.load(id);
    const previous = current[slot.field];
    const row = await replaceImage(
      this.images,
      slot,
      buffer,
      previous,
      (fileId) =>
        this.prisma.$transaction(async (tx) => {
          const updated = await tx.category.update({
            where: { id },
            data: { [slot.field]: fileId },
            include,
          });
          await this.audit.record(
            {
              entityType: AuditEntity.Category,
              entityId: id,
              entityLabel: updated.name,
              action: AuditAction.UPDATED,
              ...imageChange(slot.label, previous, fileId),
            },
            tx,
          );
          return updated;
        }),
    );
    this.changed(id);
    return this.toDto(row);
  }

  /** IDs of a category and every category below it. */
  async withDescendants(ids: readonly string[]): Promise<string[]> {
    const rows = await this.prisma.category.findMany({
      select: { id: true, parentId: true },
    });
    const children = new Map<string, string[]>();
    for (const row of rows) {
      if (!row.parentId) continue;
      children.set(row.parentId, [
        ...(children.get(row.parentId) ?? []),
        row.id,
      ]);
    }
    const found = new Set<string>();
    const stack = [...ids];
    while (stack.length) {
      const id = stack.pop()!;
      if (found.has(id)) continue;
      found.add(id);
      stack.push(...(children.get(id) ?? []));
    }
    return [...found];
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.category.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Category not found.');
    return row;
  }

  private async requireCategory(id: string, what: string): Promise<void> {
    const found = await this.prisma.category.count({ where: { id } });
    if (!found) throw new BadRequestException(`${what} not found.`);
  }

  /** The new parent exists and is not the category or one below it. */
  private async checkParent(id: string, parentId: string): Promise<void> {
    await this.requireCategory(parentId, 'Parent category');
    if ((await this.withDescendants([id])).includes(parentId)) {
      throw new BadRequestException(
        'A category cannot be placed under itself or one of its sub-categories.',
      );
    }
  }

  private async nextOrder(
    tx: Prisma.TransactionClient,
    parentId: string | null,
  ): Promise<number> {
    const last = await tx.category.aggregate({
      where: { parentId },
      _max: { sortOrder: true },
    });
    return (last._max.sortOrder ?? 0) + 1;
  }

  private freeSlug(name: string): Promise<string> {
    return pickSlug(name, async (prefix) =>
      (
        await this.prisma.category.findMany({
          where: { slug: { startsWith: prefix } },
          select: { slug: true },
        })
      ).map((row) => row.slug),
    );
  }

  private async unique<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          'A category with this slug already exists.',
        );
      }
      throw err;
    }
  }

  /** Storefront pages and search documents listen (step 27). */
  private changed(categoryId: string | null): void {
    this.events.emit(CatalogEvent.CategoryChanged, { categoryId });
  }

  private toDto(row: Row): CategoryDto {
    return {
      id: row.id,
      parentId: row.parentId,
      parent: row.parent,
      name: row.name,
      slug: row.slug,
      title: row.title,
      description: row.description,
      tags: row.tags,
      logoUrl: this.images.url(row.logoFileId),
      secondaryLogoUrl: this.images.url(row.secondaryLogoFileId),
      bannerUrl: this.images.url(row.bannerFileId),
      infoBannerUrl: this.images.url(row.infoBannerFileId),
      sortOrder: row.sortOrder,
      isActive: row.isActive,
      productCount: row._count.products,
      childCount: row._count.children,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}

function snapshot(row: Row): AuditSnapshot {
  return {
    name: row.name,
    parent: row.parent?.name ?? null,
    slug: row.slug,
    title: row.title,
    description: row.description,
    tags: row.tags,
    isActive: row.isActive ? 'Yes' : 'No',
  };
}
