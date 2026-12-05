import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { ProductStatus, type Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';
import { PrismaService } from '../../database/prisma.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import type { LookupItem, LookupRequest } from '../lookups/lookup-kind.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';
import type { CategoryTreeNodeDto } from './dto/category.dto.js';
import { PricingService, pricingOf } from './pricing/pricing.service.js';
import { CategoriesService } from './services/categories.service.js';

const contains = (search: string) =>
  ({ contains: search, mode: 'insensitive' }) as const;

/** A filter that must be a UUID when given. */
function uuidFilter(
  filters: LookupRequest['filters'],
  name: string,
): string | undefined {
  const value = filters[name];
  if (value !== undefined && !isUUID(value)) {
    throw new BadRequestException(`${name} must be a UUID.`);
  }
  return value;
}

/**
 * Catalog pickers (Laravel selected/categories, nested-categories, brands,
 * attributes, attribute-values, colors, products, products-variant,
 * products/variant/attributes). Inactive entries only come back when asked
 * for by ID, so edit forms can show what is already chosen.
 */
@Injectable()
export class CatalogLookups implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly prisma: PrismaService,
    private readonly images: PublicImagesService,
    private readonly categories: CategoriesService,
    private readonly pricing: PricingService,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      {
        kind: 'categories',
        description:
          'Active categories, by name; parentId=root for top-level ones; brandId: categories with products of that brand',
        filters: {
          parentId: 'Children of this category, or "root"',
          brandId: 'Brand ID',
        },
        find: (request) => this.findCategories(request),
      },
      {
        kind: 'nested-categories',
        description:
          'Active categories as a tree (top-level ones with their children), in their order',
        find: async ({ search, limit }) => {
          const tree = await this.categories.tree(true);
          const roots = search
            ? tree.filter((node) => matchesTree(node, search.toLowerCase()))
            : tree;
          return roots.slice(0, limit).map(treeItem);
        },
      },
      {
        kind: 'brands',
        description: 'Active brands in their order',
        find: async ({ search, limit, ids }) => {
          const rows = await this.prisma.brand.findMany({
            where: ids
              ? { id: { in: ids } }
              : { isActive: true, ...(search && { name: contains(search) }) },
            select: { id: true, name: true, slug: true, logoFileId: true },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            take: limit,
          });
          return rows.map(({ logoFileId, ...row }) => ({
            ...row,
            label: row.name,
            logoUrl: this.images.url(logoFileId),
          }));
        },
      },
      {
        kind: 'attributes',
        description: 'Active attributes (colour, storage, RAM…)',
        find: async ({ search, limit, ids }) => {
          const rows = await this.prisma.attribute.findMany({
            where: ids
              ? { id: { in: ids } }
              : { isActive: true, ...(search && { name: contains(search) }) },
            select: { id: true, name: true, isColor: true },
            orderBy: { name: 'asc' },
            take: limit,
          });
          return rows.map((row) => ({ ...row, label: row.name }));
        },
      },
      {
        kind: 'attribute-values',
        description: 'Values of an attribute in their order',
        filters: { attributeId: 'Attribute ID' },
        find: async ({ search, limit, ids, filters }) => {
          const attributeId = uuidFilter(filters, 'attributeId');
          const rows = await this.prisma.attributeValue.findMany({
            where: ids
              ? { id: { in: ids } }
              : {
                  attributeId,
                  attribute: { isActive: true },
                  ...(search && { value: contains(search) }),
                },
            select: {
              id: true,
              value: true,
              colorHex: true,
              attributeId: true,
              attribute: { select: { name: true } },
            },
            orderBy: [{ sortOrder: 'asc' }, { value: 'asc' }],
            take: limit,
          });
          return rows.map(({ attribute, ...row }) => ({
            ...row,
            attribute: attribute.name,
            label: row.value,
          }));
        },
      },
      {
        kind: 'colors',
        description:
          'Values of the colour attributes, with their swatch colour (Laravel colors)',
        find: async ({ search, limit, ids }) => {
          const rows = await this.prisma.attributeValue.findMany({
            where: ids
              ? { id: { in: ids } }
              : {
                  attribute: { isColor: true, isActive: true },
                  ...(search && { value: contains(search) }),
                },
            select: {
              id: true,
              value: true,
              colorHex: true,
              attributeId: true,
            },
            orderBy: [{ sortOrder: 'asc' }, { value: 'asc' }],
            take: limit,
          });
          return rows.map((row) => ({ ...row, label: row.value }));
        },
      },
      {
        kind: 'products',
        description:
          'Active products, newest first (Laravel selected/products and product-lists)',
        filters: {
          categoryId: 'In this category or below',
          brandId: 'Brand ID',
        },
        find: (request) => this.findProducts(request),
      },
      {
        kind: 'variants',
        description:
          'Active variants of active products with their selling price, for POS and order lines (Laravel products-variant and products/variant/attributes/{product}); search matches the product name, or a SKU or barcode exactly',
        filters: { productId: 'Variants of this product' },
        find: (request) => this.findVariants(request),
      },
    );
  }

  private async findCategories({
    search,
    limit,
    ids,
    filters,
  }: LookupRequest): Promise<LookupItem[]> {
    const parent = filters.parentId;
    if (parent && parent !== 'root' && !isUUID(parent)) {
      throw new BadRequestException('parentId must be a UUID or "root".');
    }
    const brandId = uuidFilter(filters, 'brandId');
    const where: Prisma.CategoryWhereInput = ids
      ? { id: { in: ids } }
      : {
          isActive: true,
          ...(parent && { parentId: parent === 'root' ? null : parent }),
          ...(brandId && {
            products: { some: { brandId, deletedAt: null } },
          }),
          ...(search && { name: contains(search) }),
        };
    const rows = await this.prisma.category.findMany({
      where,
      select: {
        id: true,
        name: true,
        slug: true,
        parentId: true,
        parent: { select: { name: true } },
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      take: limit,
    });
    return rows.map(({ parent: up, ...row }) => ({
      ...row,
      label: row.name,
      parentName: up?.name ?? null,
    }));
  }

  private async findProducts({
    search,
    limit,
    ids,
    filters,
  }: LookupRequest): Promise<LookupItem[]> {
    const categoryId = uuidFilter(filters, 'categoryId');
    const brandId = uuidFilter(filters, 'brandId');
    const categoryIds = categoryId
      ? await this.categories.withDescendants([categoryId])
      : undefined;
    const words = search?.split(/\s+/).filter(Boolean) ?? [];
    const rows = await this.prisma.product.findMany({
      where: ids
        ? { id: { in: ids } }
        : {
            deletedAt: null,
            status: ProductStatus.ACTIVE,
            brandId,
            categoryId: categoryIds && { in: categoryIds },
            ...(words.length > 0 && {
              OR: [
                { AND: words.map((word) => ({ name: contains(word) })) },
                { code: { equals: search, mode: 'insensitive' } },
              ],
            }),
          },
      select: {
        id: true,
        name: true,
        code: true,
        slug: true,
        tracking: true,
        thumbnailFileId: true,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(({ thumbnailFileId, ...row }) => ({
      ...row,
      label: row.name,
      thumbnailUrl: this.images.url(thumbnailFileId),
    }));
  }

  private async findVariants({
    search,
    limit,
    ids,
    filters,
  }: LookupRequest): Promise<LookupItem[]> {
    const productId = uuidFilter(filters, 'productId');
    const words = search?.split(/\s+/).filter(Boolean) ?? [];
    const rows = await this.prisma.productVariant.findMany({
      where: ids
        ? { id: { in: ids } }
        : {
            isActive: true,
            productId,
            product: { deletedAt: null, status: ProductStatus.ACTIVE },
            ...(words.length > 0 && {
              OR: [
                {
                  AND: words.map((word) => ({
                    OR: [
                      { product: { name: contains(word) } },
                      { name: contains(word) },
                    ],
                  })),
                },
                { sku: { equals: search, mode: 'insensitive' } },
                { barcode: search },
              ],
            }),
          },
      select: {
        id: true,
        sku: true,
        barcode: true,
        name: true,
        isPreorder: true,
        productId: true,
        price: true,
        product: {
          select: { name: true, tracking: true, warrantyDays: true },
        },
      },
      orderBy: [
        { product: { name: 'asc' } },
        { sortOrder: 'asc' },
        { id: 'asc' },
      ],
      take: limit,
    });
    const offers = await this.pricing.offersFor(rows.map((row) => row.id));
    return rows.map(({ product, price, ...row }) => {
      const pricing = price
        ? pricingOf(row.id, price, 'RETAIL', offers.get(row.id) ?? null)
        : null;
      return {
        ...row,
        label: row.name ? `${product.name} (${row.name})` : product.name,
        productName: product.name,
        tracking: product.tracking,
        warrantyDays: product.warrantyDays,
        maxRetailPrice: pricing?.maxRetailPrice ?? null,
        sellingPrice: pricing?.sellingPrice ?? null,
      };
    });
  }
}

function matchesTree(node: CategoryTreeNodeDto, search: string): boolean {
  return (
    node.name.toLowerCase().includes(search) ||
    node.children.some((child) => matchesTree(child, search))
  );
}

interface TreeItem extends LookupItem {
  children: TreeItem[];
}

function treeItem(node: CategoryTreeNodeDto): TreeItem {
  return {
    id: node.id,
    label: node.name,
    slug: node.slug,
    children: node.children.map(treeItem),
  };
}
