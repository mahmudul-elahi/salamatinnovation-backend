import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditAction, Prisma } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { hasPermission } from '../../../common/authorization/can-grant.js';
import { toOrderBy } from '../../../common/pagination/order-by.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { PublicImagesService } from '../../../infrastructure/images/public-images.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { CatalogEvent } from '../catalog.events.js';
import { imageChange, replaceImage } from '../catalog-images.js';
import { pickSlug } from '../catalog-text.js';
import type { OfferDiscount } from '../pricing/selling-price.js';
import {
  PRODUCT_SORT_FIELDS,
  type CreateProductDto,
  type ProductDetailDto,
  type ProductDto,
  type ProductFlagsDto,
  type ProductListQueryDto,
  type UpdateProductDto,
  type VariantDto,
  type VariantUpdateDto,
} from '../dto/product.dto.js';
import { PricingService, pricingOf } from '../pricing/pricing.service.js';
import { isUniqueViolation, uniqueFields } from '../prisma-errors.js';
import { VariantUsageRegistry } from '../variant-usage.registry.js';
import { CategoriesService } from './categories.service.js';
import {
  mergePrices,
  planVariants,
  priceValues,
  type PlannedVariant,
  type PriceValues,
  samePrices,
  type ValueInfo,
} from './variant-input.js';

const THUMBNAIL = {
  field: 'thumbnailFileId',
  label: 'Thumbnail',
  maxEdge: 800,
};

const summaryInclude = {
  carePlans: {
    orderBy: { sortOrder: 'asc' },
    select: { carePlan: { select: { id: true, name: true } } },
  },
  _count: { select: { specs: true } },
} satisfies Prisma.ProductInclude;

const listInclude = {
  ...summaryInclude,
  category: { select: { id: true, name: true } },
  brand: { select: { id: true, name: true } },
  variants: {
    where: { isActive: true },
    select: { id: true, price: true },
  },
} satisfies Prisma.ProductInclude;

const variantInclude = {
  price: true,
  values: {
    include: {
      attributeValue: {
        include: { attribute: { select: { id: true, name: true } } },
      },
    },
  },
} satisfies Prisma.ProductVariantInclude;

const detailInclude = {
  ...summaryInclude,
  category: { select: { id: true, name: true } },
  brand: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  sharedWarrantyText: { select: { text: true } },
  attributes: {
    orderBy: { sortOrder: 'asc' },
    include: {
      attribute: { select: { id: true, name: true, isColor: true } },
    },
  },
  variants: {
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: variantInclude,
  },
} satisfies Prisma.ProductInclude;

type ListRow = Prisma.ProductGetPayload<{ include: typeof listInclude }>;
type DetailRow = Prisma.ProductGetPayload<{ include: typeof detailInclude }>;
type VariantRow = Prisma.ProductVariantGetPayload<{
  include: typeof variantInclude;
}>;

/** The product's own fields of a create or update request. */
type ProductFields = Omit<UpdateProductDto, 'variants' | 'attributeIds'>;

/**
 * Products and their variants. A product is created with all its variants
 * and prices in one request (Laravel ProductService); on edit the variants
 * are matched by their attribute values, so a row keeps its SKU, prices and
 * history when the options around it change.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
    private readonly pricing: PricingService,
    private readonly categories: CategoriesService,
    private readonly usage: VariantUsageRegistry,
    private readonly events: EventEmitter2,
  ) {}

  async list(query: ProductListQueryDto): Promise<PaginatedResult<ProductDto>> {
    const words = (query.search ?? '').trim().split(/\s+/).filter(Boolean);
    const categoryIds = query.categoryId
      ? await this.categories.withDescendants([query.categoryId])
      : undefined;
    const where: Prisma.ProductWhereInput = {
      deletedAt: query.deleted ? { not: null } : null,
      categoryId: categoryIds && { in: categoryIds },
      brandId: query.brandId,
      status: query.status,
      isOnline: query.isOnline,
      posOnly: query.posOnly,
      tracking: query.tracking,
      ...(query.flag && { displayFlags: { has: query.flag } }),
      // Every word must match the name, or the whole term a code or SKU.
      ...(words.length > 0 && {
        OR: [
          {
            AND: words.map((word) => ({
              name: { contains: word, mode: 'insensitive' as const },
            })),
          },
          { code: { equals: query.search!.trim(), mode: 'insensitive' } },
          {
            variants: {
              some: {
                OR: [
                  {
                    sku: { equals: query.search!.trim(), mode: 'insensitive' },
                  },
                  { barcode: query.search!.trim() },
                ],
              },
            },
          },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: listInclude,
        orderBy: [
          toOrderBy(query, PRODUCT_SORT_FIELDS, 'createdAt'),
          { id: 'asc' },
        ],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.product.count({ where }),
    ]);
    const offers = await this.pricing.offersFor(
      rows.flatMap((row) => row.variants.map((v) => v.id)),
    );
    return createPaginatedResult(
      rows.map((row) => this.toDto(row, offers)),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<ProductDetailDto> {
    return this.toDetail(await this.load(id, { allowDeleted: true }));
  }

  async create(
    actor: AuthenticatedUser,
    dto: CreateProductDto,
  ): Promise<ProductDetailDto> {
    this.checkFlags(actor, dto, null);
    if (!hasPermission(actor, 'prices:write')) {
      throw new ForbiddenException(
        'A new product needs prices for its variants, which needs prices:write.',
      );
    }
    await this.checkReferences(dto);
    const plan = planVariants(
      dto.variants,
      await this.loadValues(dto.variants),
      dto.attributeIds,
    );
    const prices = plan.variants.map((v) =>
      mergePrices(null, v.input, `Variant ${v.sortOrder}`),
    );
    await this.checkSkusFree(
      plan.variants.map((v) => v.input.sku),
      [],
    );
    const slug = dto.slug ?? (await this.freeSlug(dto.name));

    const id = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const product = await tx.product.create({
          data: {
            ...productData(dto),
            name: dto.name,
            slug,
            categoryId: dto.categoryId,
            createdById: actor.id,
            attributes: {
              create: plan.attributeIds.map((attributeId, index) => ({
                attributeId,
                sortOrder: index + 1,
              })),
            },
          },
        });
        for (const [index, planned] of plan.variants.entries()) {
          await this.createVariant(tx, product.id, planned, prices[index]!);
        }
        const saved = await this.loadIn(tx, product.id);
        await this.audit.record(
          {
            entityType: AuditEntity.Product,
            entityId: product.id,
            entityLabel: saved.name,
            action: AuditAction.CREATED,
            after: snapshot(saved),
          },
          tx,
        );
        for (const variant of saved.variants) {
          await this.recordVariant(
            tx,
            saved,
            AuditAction.CREATED,
            null,
            variant,
          );
        }
        return product.id;
      }),
    );
    this.changed(id);
    return this.findById(id);
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateProductDto,
  ): Promise<ProductDetailDto> {
    const current = await this.load(id);
    this.checkFlags(actor, dto, current);
    await this.checkReferences(dto);
    const plan = dto.variants
      ? planVariants(
          dto.variants,
          await this.loadValues(dto.variants),
          dto.attributeIds,
          current.attributes.map((a) => a.attributeId),
        )
      : dto.attributeIds
        ? this.reorderOnly(current, dto.attributeIds)
        : null;
    if (dto.variants && plan) {
      await this.checkSkusFree(
        plan.variants.map((v) => v.input.sku),
        current.variants.map((v) => v.id),
      );
    }

    await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        if (dto.tracking && dto.tracking !== current.tracking) {
          await this.checkTrackingChange(tx, current);
        }
        await tx.product.update({
          where: { id },
          data: { ...productData(dto), name: dto.name, slug: dto.slug },
        });
        if (plan) await this.syncVariants(tx, actor, current, plan);
        const saved = await this.loadIn(tx, id);
        await this.audit.record(
          {
            entityType: AuditEntity.Product,
            entityId: id,
            entityLabel: saved.name,
            action: AuditAction.UPDATED,
            before: snapshot(current),
            after: snapshot(saved),
          },
          tx,
        );
      }),
    );
    this.changed(id);
    return this.findById(id);
  }

  /** The list screen's switches: status, placements, online, badges. */
  updateFlags(
    actor: AuthenticatedUser,
    id: string,
    dto: ProductFlagsDto,
  ): Promise<ProductDetailDto> {
    return this.update(actor, id, dto);
  }

  async variants(id: string): Promise<VariantDto[]> {
    const product = await this.load(id, { allowDeleted: true });
    const offers = await this.pricing.offersFor(
      product.variants.map((v) => v.id),
    );
    return product.variants.map((v) => variantDto(v, offers));
  }

  /**
   * The variants screen (Laravel variant-update): SKU, barcode, pre-book,
   * active and prices of existing variants.
   */
  async updateVariants(
    actor: AuthenticatedUser,
    id: string,
    items: VariantUpdateDto[],
  ): Promise<VariantDto[]> {
    const product = await this.load(id);
    const byId = new Map(product.variants.map((v) => [v.id, v]));
    const seen = new Set<string>();
    const canPrice = hasPermission(actor, 'prices:write');
    const planned = items.map((item) => {
      const variant = byId.get(item.id);
      if (!variant) {
        throw new BadRequestException(
          `Variant ${item.id} is not a variant of this product.`,
        );
      }
      if (seen.has(item.id)) {
        throw new BadRequestException(`Variant ${item.id} is listed twice.`);
      }
      seen.add(item.id);
      const label = `Variant ${variant.sku}`;
      const before = variant.price ? priceValues(variant.price) : null;
      const after = mergePrices(before, item, label);
      if (!samePrices(before, after) && !canPrice) {
        throw new ForbiddenException('Changing prices needs prices:write.');
      }
      return { item, variant, before, after };
    });
    // The SKUs after the change: no two alike (case aside), and none taken
    // by another product.
    const finalSkus = new Map<string, string>();
    for (const variant of product.variants) {
      const sku =
        planned.find((p) => p.variant.id === variant.id)?.item.sku ??
        variant.sku;
      const other = finalSkus.get(sku.toLowerCase());
      if (other) {
        throw new BadRequestException(
          `Two variants would have the SKU ${sku} (${other} and ${variant.name || variant.sku}).`,
        );
      }
      finalSkus.set(sku.toLowerCase(), variant.name || variant.sku);
    }
    const renamed = planned.filter(
      (p) => p.item.sku !== undefined && p.item.sku !== p.variant.sku,
    );
    await this.checkSkusFree(
      renamed.map((p) => p.item.sku!),
      product.variants.map((v) => v.id),
    );

    await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        // Free the changing SKUs first, so two variants can swap them.
        for (const { variant } of renamed) {
          await tx.productVariant.update({
            where: { id: variant.id },
            data: { sku: `~${variant.id}` },
          });
        }
        for (const { item, variant, before, after } of planned) {
          await tx.productVariant.update({
            where: { id: variant.id },
            data: {
              sku: item.sku,
              barcode: item.barcode,
              isPreorder: item.isPreorder,
              isInStock: item.isInStock,
              isActive: item.isActive,
            },
          });
          if (!samePrices(before, after)) {
            await this.savePrice(tx, variant.id, after);
          }
        }
        const saved = await this.loadIn(tx, id);
        const savedById = new Map(saved.variants.map((v) => [v.id, v]));
        for (const { variant } of planned) {
          await this.recordVariant(
            tx,
            saved,
            AuditAction.UPDATED,
            variant,
            savedById.get(variant.id)!,
          );
        }
      }),
    );
    this.changed(id);
    return this.variants(id);
  }

  /** Soft delete: kept for the sales and stock that point at it. */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.product.update({
        where: { id },
        data: { deletedAt: new Date(), isOnline: false },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Product,
          entityId: id,
          entityLabel: current.name,
          action: AuditAction.DELETED,
          before: snapshot(current),
        },
        tx,
      );
    });
    this.changed(id);
  }

  async restore(id: string): Promise<ProductDetailDto> {
    const current = await this.load(id, { allowDeleted: true });
    if (!current.deletedAt) {
      throw new ConflictException('The product is not deleted.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.product.update({ where: { id }, data: { deletedAt: null } });
      await this.audit.record(
        {
          entityType: AuditEntity.Product,
          entityId: id,
          entityLabel: current.name,
          action: AuditAction.RESTORED,
          after: snapshot(current),
        },
        tx,
      );
    });
    this.changed(id);
    return this.findById(id);
  }

  async setThumbnail(
    id: string,
    buffer: Buffer | null,
  ): Promise<ProductDetailDto> {
    const current = await this.load(id);
    const previous = current.thumbnailFileId;
    await replaceImage(this.images, THUMBNAIL, buffer, previous, (fileId) =>
      this.prisma.$transaction(async (tx) => {
        await tx.product.update({
          where: { id },
          data: { thumbnailFileId: fileId },
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Product,
            entityId: id,
            entityLabel: current.name,
            action: AuditAction.UPDATED,
            ...imageChange(THUMBNAIL.label, previous, fileId),
          },
          tx,
        );
      }),
    );
    this.changed(id);
    return this.findById(id);
  }

  // --- Variants ------------------------------------------------------------

  /**
   * Applies a variant plan: rows matching an existing variant's values
   * update it, new combinations are created, and variants left out are
   * deleted unless they have history.
   */
  private async syncVariants(
    tx: Prisma.TransactionClient,
    actor: AuthenticatedUser,
    product: DetailRow,
    plan: { attributeIds: string[]; variants: PlannedVariant[] },
  ): Promise<void> {
    const canPrice = hasPermission(actor, 'prices:write');
    const existing = new Map(product.variants.map((v) => [v.signature, v]));
    const kept = new Set<string>();
    const work = plan.variants.map((planned) => {
      const variant = existing.get(planned.signature) ?? null;
      if (variant) kept.add(variant.id);
      const before = variant?.price ? priceValues(variant.price) : null;
      const after = mergePrices(
        before,
        planned.input,
        `Variant ${planned.sortOrder}`,
      );
      if (!samePrices(before, after) && !canPrice) {
        throw new ForbiddenException(
          variant
            ? 'Changing prices needs prices:write.'
            : 'A new variant needs a price, which needs prices:write.',
        );
      }
      return { planned, variant, before, after };
    });

    const removed = product.variants.filter((v) => !kept.has(v.id));
    if (removed.length > 0) {
      const used = await this.usage.inUse(
        removed.map((v) => v.id),
        tx,
      );
      if (used.size > 0) {
        const list = removed
          .filter((v) => used.has(v.id))
          .map((v) => `${v.name || v.sku} (${used.get(v.id)})`)
          .join(', ');
        throw new ConflictException(
          `Cannot delete variant(s) ${list}; keep them and deactivate them instead (isActive: false).`,
        );
      }
      try {
        await tx.productVariant.deleteMany({
          where: { id: { in: removed.map((v) => v.id) } },
        });
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2003'
        ) {
          throw new ConflictException(
            'A variant left out has history; keep it and deactivate it instead (isActive: false).',
          );
        }
        throw err;
      }
      for (const variant of removed) {
        await this.recordVariant(
          tx,
          product,
          AuditAction.DELETED,
          variant,
          null,
        );
      }
    }

    await tx.productAttribute.deleteMany({ where: { productId: product.id } });
    await tx.productAttribute.createMany({
      data: plan.attributeIds.map((attributeId, index) => ({
        productId: product.id,
        attributeId,
        sortOrder: index + 1,
      })),
    });

    // Free kept variants' SKUs and barcodes first, so two rows can swap them.
    for (const { variant } of work) {
      if (variant) {
        await tx.productVariant.update({
          where: { id: variant.id },
          data: { sku: `~${variant.id}`, barcode: null },
        });
      }
    }
    for (const { planned, variant, before, after } of work) {
      if (!variant) {
        await this.createVariant(tx, product.id, planned, after);
        continue;
      }
      await tx.productVariant.update({
        where: { id: variant.id },
        data: {
          sku: planned.input.sku,
          barcode:
            planned.input.barcode === undefined
              ? variant.barcode
              : planned.input.barcode,
          name: planned.name,
          sortOrder: planned.sortOrder,
          isPreorder: planned.input.isPreorder,
          isInStock: planned.input.isInStock,
          isActive: planned.input.isActive,
        },
      });
      if (!samePrices(before, after)) {
        await this.savePrice(tx, variant.id, after);
      }
    }

    const saved = await this.loadIn(tx, product.id);
    const old = new Map(product.variants.map((v) => [v.id, v]));
    for (const variant of saved.variants) {
      const previous = old.get(variant.id) ?? null;
      await this.recordVariant(
        tx,
        saved,
        previous ? AuditAction.UPDATED : AuditAction.CREATED,
        previous,
        variant,
      );
    }
  }

  /** attributeIds alone: a new display order of the same attributes. */
  private reorderOnly(
    product: DetailRow,
    attributeIds: string[],
  ): { attributeIds: string[]; variants: PlannedVariant[] } {
    const now = product.attributes
      .map((a) => a.attributeId)
      .sort()
      .join('|');
    if ([...attributeIds].sort().join('|') !== now) {
      throw new BadRequestException(
        'attributeIds must list the attributes the variants have; send variants to change them.',
      );
    }
    const values = new Map<string, ValueInfo>();
    for (const variant of product.variants) {
      for (const { attributeValue } of variant.values) {
        values.set(attributeValue.id, {
          id: attributeValue.id,
          attributeId: attributeValue.attributeId,
          attributeName: attributeValue.attribute.name,
          value: attributeValue.value,
        });
      }
    }
    return planVariants(
      product.variants.map((v) => ({
        sku: v.sku,
        barcode: v.barcode,
        attributeValueIds: v.values.map((x) => x.attributeValueId),
      })),
      values,
      attributeIds,
    );
  }

  private async createVariant(
    tx: Prisma.TransactionClient,
    productId: string,
    planned: PlannedVariant,
    price: PriceValues,
  ): Promise<void> {
    await tx.productVariant.create({
      data: {
        productId,
        sku: planned.input.sku,
        barcode: planned.input.barcode ?? null,
        name: planned.name,
        signature: planned.signature,
        sortOrder: planned.sortOrder,
        isPreorder: planned.input.isPreorder ?? false,
        isInStock: planned.input.isInStock ?? true,
        isActive: planned.input.isActive ?? true,
        values: {
          create: planned.input.attributeValueIds.map((attributeValueId) => ({
            attributeValueId,
          })),
        },
        price: { create: price },
      },
    });
  }

  private async savePrice(
    tx: Prisma.TransactionClient,
    variantId: string,
    price: PriceValues,
  ): Promise<void> {
    await tx.variantPrice.upsert({
      where: { variantId },
      create: { variantId, ...price },
      update: price,
    });
  }

  /** Price history lives here: one entry per variant change. */
  private async recordVariant(
    tx: Prisma.TransactionClient,
    product: { name: string },
    action: AuditAction,
    before: VariantRow | null,
    after: VariantRow | null,
  ): Promise<void> {
    const variant = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.ProductVariant,
        entityId: variant.id,
        entityLabel: [variant.sku, product.name, variant.name]
          .filter(Boolean)
          .join(' '),
        action,
        before: before ? variantSnapshot(before) : null,
        after: after ? variantSnapshot(after) : null,
      },
      tx,
    );
  }

  // --- Checks --------------------------------------------------------------

  /** Showing online needs products:publish; never online when POS-only. */
  private checkFlags(
    actor: AuthenticatedUser,
    dto: ProductFields,
    current: DetailRow | null,
  ): void {
    const isOnline = dto.isOnline ?? current?.isOnline ?? false;
    const posOnly = dto.posOnly ?? current?.posOnly ?? false;
    if (
      dto.isOnline !== undefined &&
      dto.isOnline !== (current?.isOnline ?? false) &&
      !hasPermission(actor, 'products:publish')
    ) {
      throw new ForbiddenException(
        'Showing a product online or taking it off needs products:publish.',
      );
    }
    if (isOnline && posOnly) {
      throw new BadRequestException(
        'A POS-only product cannot be shown online.',
      );
    }
  }

  /**
   * SKUs are unique whatever their case (search and lookups match them case
   * aside). `ownIds`: this product's variants, which may swap SKUs.
   */
  /**
   * Serial tracking is fixed once stock was counted one way: units would
   * lose (or need) their serial numbers.
   */
  private async checkTrackingChange(
    tx: Prisma.TransactionClient,
    product: DetailRow,
  ): Promise<void> {
    const variantIds = product.variants.map((v) => v.id);
    const moved = await tx.stockMovement.count({
      where: { variantId: { in: variantIds } },
    });
    const units = moved
      ? 0
      : await tx.serialUnit.count({ where: { variantId: { in: variantIds } } });
    if (moved || units) {
      throw new ConflictException(
        'Tracking cannot change: this product already has stock history or serial numbers.',
      );
    }
  }

  private async checkSkusFree(
    skus: readonly string[],
    ownIds: readonly string[],
  ): Promise<void> {
    if (skus.length === 0) return;
    const taken = await this.prisma.productVariant.findFirst({
      where: {
        id: { notIn: [...ownIds] },
        OR: skus.map((sku) => ({
          sku: { equals: sku, mode: 'insensitive' as const },
        })),
      },
      select: { sku: true, product: { select: { name: true } } },
    });
    if (taken) {
      throw new ConflictException(
        `The SKU ${taken.sku} belongs to ${taken.product.name}.`,
      );
    }
  }

  private async checkReferences(dto: ProductFields): Promise<void> {
    if (dto.categoryId) {
      const found = await this.prisma.category.count({
        where: { id: dto.categoryId },
      });
      if (!found) throw new BadRequestException('Category not found.');
    }
    if (dto.brandId) {
      const found = await this.prisma.brand.count({
        where: { id: dto.brandId },
      });
      if (!found) throw new BadRequestException('Brand not found.');
    }
    if (dto.warrantyTextId) {
      const found = await this.prisma.warrantyText.findUnique({
        where: { id: dto.warrantyTextId },
        select: { id: true },
      });
      if (!found) throw new BadRequestException('Warranty text not found.');
    }
  }

  private async loadValues(
    variants: { attributeValueIds: string[] }[],
  ): Promise<Map<string, ValueInfo>> {
    const ids = [...new Set(variants.flatMap((v) => v.attributeValueIds))];
    const rows = await this.prisma.attributeValue.findMany({
      where: { id: { in: ids } },
      include: { attribute: { select: { name: true } } },
    });
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          attributeId: row.attributeId,
          attributeName: row.attribute.name,
          value: row.value,
        },
      ]),
    );
  }

  // --- Loading and output --------------------------------------------------

  private async load(
    id: string,
    { allowDeleted = false } = {},
  ): Promise<DetailRow> {
    const row = await this.prisma.product.findUnique({
      where: { id },
      include: detailInclude,
    });
    if (!row || (row.deletedAt && !allowDeleted)) {
      throw new NotFoundException('Product not found.');
    }
    return row;
  }

  private loadIn(tx: Prisma.TransactionClient, id: string): Promise<DetailRow> {
    return tx.product.findUniqueOrThrow({
      where: { id },
      include: detailInclude,
    });
  }

  private freeSlug(name: string): Promise<string> {
    return pickSlug(name, async (prefix) =>
      (
        await this.prisma.product.findMany({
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
        const fields = uniqueFields(err);
        const what = fields.includes('sku')
          ? 'A variant with this SKU'
          : fields.includes('barcode')
            ? 'A variant with this barcode'
            : fields.includes('code')
              ? 'A product with this code'
              : fields.includes('slug')
                ? 'A product with this slug'
                : 'A product or variant with these details';
        throw new ConflictException(`${what} already exists.`);
      }
      throw err;
    }
  }

  private changed(productId: string): void {
    this.events.emit(CatalogEvent.ProductChanged, { productId });
  }

  private toDto(
    row: ListRow | DetailRow,
    offers: Map<string, OfferDiscount>,
  ): Plain<ProductDto> {
    const active = row.variants.filter((v) => !('isActive' in v) || v.isActive);
    const prices = active
      .filter((v) => v.price)
      .map(
        (v) =>
          new Decimal(
            pricingOf(v.id, v.price!, 'RETAIL', offers.get(v.id) ?? null)
              .sellingPrice,
          ),
      );
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      code: row.code,
      sku: row.sku,
      category: row.category,
      brand: row.brand,
      tracking: row.tracking,
      status: row.status,
      displayFlags: row.displayFlags,
      isOnline: row.isOnline,
      posOnly: row.posOnly,
      isChinese: row.isChinese,
      isUnofficial: row.isUnofficial,
      isRefurbished: row.isRefurbished,
      hasOfficialWarranty: row.hasOfficialWarranty,
      thumbnailUrl: this.images.url(row.thumbnailFileId),
      variantCount: active.length,
      sellingPrice:
        prices.length > 0
          ? {
              min: Decimal.min(...prices).toFixed(2),
              max: Decimal.max(...prices).toFixed(2),
            }
          : null,
      tags: row.tags,
      specCount: row._count.specs,
      carePlans: row.carePlans.map((c) => c.carePlan),
      deletedAt: row.deletedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async toDetail(row: DetailRow): Promise<ProductDetailDto> {
    const offers = await this.pricing.offersFor(row.variants.map((v) => v.id));
    const used = new Set(
      row.variants.flatMap((v) => v.values.map((x) => x.attributeValueId)),
    );
    const valuesByAttribute = new Map<
      string,
      Map<string, VariantRow['values'][number]['attributeValue']>
    >();
    for (const variant of row.variants) {
      for (const { attributeValue } of variant.values) {
        const list =
          valuesByAttribute.get(attributeValue.attributeId) ?? new Map();
        list.set(attributeValue.id, attributeValue);
        valuesByAttribute.set(attributeValue.attributeId, list);
      }
    }
    return {
      ...this.toDto(row, offers),
      headline: row.headline,
      shortDescription: row.shortDescription,
      description: row.description,
      weight: row.weight,
      dimensions: row.dimensions,
      materials: row.materials,
      otherInfo: row.otherInfo,
      warrantyDays: row.warrantyDays,
      warrantyText: row.warrantyText,
      warrantyTextId: row.warrantyTextId,
      sharedWarrantyText: row.sharedWarrantyText?.text ?? null,
      serviceWarranty: row.serviceWarranty,
      purchasePoint: row.purchasePoint,
      bookingAmount: moneyText(row.bookingAmount),
      sortNumber: row.sortNumber,
      attributes: row.attributes.map(({ attribute }) => ({
        id: attribute.id,
        name: attribute.name,
        isColor: attribute.isColor,
        values: [...(valuesByAttribute.get(attribute.id)?.values() ?? [])]
          .filter((v) => used.has(v.id))
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((v) => ({ id: v.id, value: v.value, colorHex: v.colorHex })),
      })),
      variants: row.variants.map((v) => variantDto(v, offers)),
      createdBy: row.createdBy,
    };
  }
}

/** Product columns from a request; left-out fields stay undefined. */
function productData(dto: ProductFields) {
  return {
    code: dto.code,
    sku: dto.sku,
    categoryId: dto.categoryId,
    brandId: dto.brandId,
    headline: dto.headline,
    shortDescription: dto.shortDescription,
    description: dto.description,
    tags: dto.tags,
    weight: dto.weight,
    dimensions: dto.dimensions,
    materials: dto.materials,
    otherInfo: dto.otherInfo,
    tracking: dto.tracking,
    status: dto.status,
    displayFlags: dto.displayFlags,
    isOnline: dto.isOnline,
    posOnly: dto.posOnly,
    isChinese: dto.isChinese,
    isUnofficial: dto.isUnofficial,
    isRefurbished: dto.isRefurbished,
    hasOfficialWarranty: dto.hasOfficialWarranty,
    warrantyDays: dto.warrantyDays,
    warrantyText: dto.warrantyText,
    warrantyTextId: dto.warrantyTextId,
    serviceWarranty: dto.serviceWarranty,
    purchasePoint: dto.purchasePoint,
    bookingAmount: dto.bookingAmount,
    sortNumber: dto.sortNumber,
  } satisfies Prisma.ProductUncheckedUpdateInput;
}

function variantDto(
  row: VariantRow,
  offers: Map<string, OfferDiscount>,
): VariantDto {
  return {
    id: row.id,
    sku: row.sku,
    barcode: row.barcode,
    name: row.name,
    values: row.values.map(({ attributeValue: v }) => ({
      attributeId: v.attributeId,
      attribute: v.attribute.name,
      id: v.id,
      value: v.value,
      colorHex: v.colorHex,
    })),
    isPreorder: row.isPreorder,
    isInStock: row.isInStock,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
    pricing: row.price
      ? pricingOf(row.id, row.price, 'RETAIL', offers.get(row.id) ?? null)
      : null,
  };
}

const yesNo = (value: boolean) => (value ? 'Yes' : 'No');

function snapshot(row: DetailRow): AuditSnapshot {
  return {
    name: row.name,
    slug: row.slug,
    code: row.code,
    sku: row.sku,
    category: row.category.name,
    brand: row.brand?.name ?? null,
    headline: row.headline,
    tags: row.tags,
    tracking: row.tracking,
    status: row.status,
    displayFlags: row.displayFlags,
    isOnline: yesNo(row.isOnline),
    posOnly: yesNo(row.posOnly),
    isChinese: yesNo(row.isChinese),
    isUnofficial: yesNo(row.isUnofficial),
    isRefurbished: yesNo(row.isRefurbished),
    hasOfficialWarranty: yesNo(row.hasOfficialWarranty),
    warrantyDays: row.warrantyDays,
    sharedWarrantyText: row.sharedWarrantyText?.text.slice(0, 300) ?? null,
    serviceWarranty: row.serviceWarranty,
    purchasePoint: row.purchasePoint,
    bookingAmount: moneyText(row.bookingAmount),
    attributes: row.attributes.map((a) => a.attribute.name),
    variants: row.variants.map((v) => v.sku),
  };
}

function variantSnapshot(row: VariantRow): AuditSnapshot {
  const price = row.price ? priceValues(row.price) : null;
  return {
    sku: row.sku,
    barcode: row.barcode,
    name: row.name,
    isPreorder: yesNo(row.isPreorder),
    isInStock: yesNo(row.isInStock),
    isActive: yesNo(row.isActive),
    maxRetailPrice: price?.maxRetailPrice ?? null,
    retailPrice: price?.retailPrice ?? null,
    dealerPrice: price?.dealerPrice ?? null,
    b2bPrice: price?.b2bPrice ?? null,
    discountPercent: price?.discountPercent ?? null,
    discountFixed: price?.discountFixed ?? null,
  };
}
