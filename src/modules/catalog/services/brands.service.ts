import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditAction, Prisma, SeoEntityType } from '@prisma/client';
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
  BRAND_SORT_FIELDS,
  type BrandDto,
  type BrandListQueryDto,
  type CreateBrandDto,
  type UpdateBrandDto,
} from '../dto/brand.dto.js';
import { isInUse, isUniqueViolation, uniqueFields } from '../prisma-errors.js';

type ImageField =
  | 'logoFileId'
  | 'secondaryLogoFileId'
  | 'infoBannerFileId'
  | 'shopBannerFileId';

/** `PUT /brands/:id/images/:key`. */
export const BRAND_IMAGES: ImageSlots<ImageField> = {
  logo: { field: 'logoFileId', label: 'Logo', maxEdge: 320 },
  'secondary-logo': {
    field: 'secondaryLogoFileId',
    label: 'Secondary logo',
    maxEdge: 320,
  },
  'info-banner': {
    field: 'infoBannerFileId',
    label: 'Info banner',
    maxEdge: 1600,
  },
  'shop-banner': {
    field: 'shopBannerFileId',
    label: 'Shop banner',
    maxEdge: 1600,
  },
};

const include = {
  _count: { select: { products: { where: { deletedAt: null } } } },
} satisfies Prisma.BrandInclude;

type Row = Prisma.BrandGetPayload<{ include: typeof include }>;

@Injectable()
export class BrandsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
    private readonly events: EventEmitter2,
  ) {}

  async list(query: BrandListQueryDto): Promise<PaginatedResult<BrandDto>> {
    const search = query.search?.trim();
    const where: Prisma.BrandWhereInput = {
      isActive: query.isActive,
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { slug: { contains: search.toLowerCase() } },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.brand.findMany({
        where,
        include,
        orderBy: query.sortBy
          ? [toOrderBy(query, BRAND_SORT_FIELDS, 'sortOrder'), { id: 'asc' }]
          : [{ sortOrder: 'asc' }, { name: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.brand.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => this.toDto(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<BrandDto> {
    return this.toDto(await this.load(id));
  }

  async create(dto: CreateBrandDto): Promise<BrandDto> {
    const slug = dto.slug ?? (await this.freeSlug(dto.name));
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const last = await tx.brand.aggregate({ _max: { sortOrder: true } });
        const created = await tx.brand.create({
          data: {
            name: dto.name,
            slug,
            tagline: dto.tagline ?? null,
            title: dto.title ?? null,
            description: dto.description ?? null,
            tags: dto.tags ?? [],
            androidAppUrl: dto.androidAppUrl ?? null,
            iosAppUrl: dto.iosAppUrl ?? null,
            isActive: dto.isActive ?? true,
            sortOrder: (last._max.sortOrder ?? 0) + 1,
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Brand,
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

  async update(id: string, dto: UpdateBrandDto): Promise<BrandDto> {
    const current = await this.load(id);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const updated = await tx.brand.update({
          where: { id },
          data: {
            name: dto.name,
            slug: dto.slug,
            tagline: dto.tagline,
            title: dto.title,
            description: dto.description,
            tags: dto.tags,
            androidAppUrl: dto.androidAppUrl,
            iosAppUrl: dto.iosAppUrl,
            isActive: dto.isActive,
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Brand,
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

  setStatus(id: string, isActive: boolean): Promise<BrandDto> {
    return this.update(id, { isActive });
  }

  /** Listed brands first, in the given order; the rest after, as they were. */
  async reorder(ids: string[]): Promise<void> {
    const found = await this.prisma.brand.count({ where: { id: { in: ids } } });
    if (found !== ids.length) throw new BadRequestException('Brand not found.');
    const rest = await this.prisma.brand.findMany({
      where: { id: { notIn: ids } },
      select: { id: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const order = [...ids, ...rest.map((row) => row.id)];
    await this.prisma.$transaction(
      order.map((id, index) =>
        this.prisma.brand.update({
          where: { id },
          data: { sortOrder: index + 1 },
        }),
      ),
    );
    this.changed(null);
  }

  /** Only while no product (deleted ones included) has the brand. */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    const products = await this.prisma.product.count({
      where: { brandId: id },
    });
    if (products > 0) {
      throw new ConflictException(
        `${products} products (deleted ones included) have this brand; hide it instead (isActive: false).`,
      );
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.brand.delete({ where: { id } });
        // Its meta tags (SEO rows point at it by ID only).
        await tx.seoMeta.deleteMany({
          where: { entityType: SeoEntityType.BRAND, entityId: id },
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Brand,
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
          'The brand is in use; hide it instead (isActive: false).',
        );
      }
      throw err;
    }
    for (const slot of Object.values(BRAND_IMAGES)) {
      await this.images.delete(current[slot.field]);
    }
    this.changed(id);
  }

  async setImage(
    id: string,
    key: string,
    buffer: Buffer | null,
  ): Promise<BrandDto> {
    const slot = slotOf(BRAND_IMAGES, key);
    const current = await this.load(id);
    const previous = current[slot.field];
    const row = await replaceImage(
      this.images,
      slot,
      buffer,
      previous,
      (fileId) =>
        this.prisma.$transaction(async (tx) => {
          const updated = await tx.brand.update({
            where: { id },
            data: { [slot.field]: fileId },
            include,
          });
          await this.audit.record(
            {
              entityType: AuditEntity.Brand,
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

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.brand.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException('Brand not found.');
    return row;
  }

  private freeSlug(name: string): Promise<string> {
    return pickSlug(name, async (prefix) =>
      (
        await this.prisma.brand.findMany({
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
          uniqueFields(err).includes('slug')
            ? 'A brand with this slug already exists.'
            : 'A brand with this name already exists.',
        );
      }
      throw err;
    }
  }

  private changed(brandId: string | null): void {
    this.events.emit(CatalogEvent.BrandChanged, { brandId });
  }

  private toDto(row: Row): BrandDto {
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      tagline: row.tagline,
      title: row.title,
      description: row.description,
      tags: row.tags,
      androidAppUrl: row.androidAppUrl,
      iosAppUrl: row.iosAppUrl,
      logoUrl: this.images.url(row.logoFileId),
      secondaryLogoUrl: this.images.url(row.secondaryLogoFileId),
      infoBannerUrl: this.images.url(row.infoBannerFileId),
      shopBannerUrl: this.images.url(row.shopBannerFileId),
      sortOrder: row.sortOrder,
      isActive: row.isActive,
      productCount: row._count.products,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}

function snapshot(row: Row): AuditSnapshot {
  return {
    name: row.name,
    slug: row.slug,
    tagline: row.tagline,
    title: row.title,
    description: row.description,
    tags: row.tags,
    androidAppUrl: row.androidAppUrl,
    iosAppUrl: row.iosAppUrl,
    isActive: row.isActive ? 'Yes' : 'No',
  };
}
