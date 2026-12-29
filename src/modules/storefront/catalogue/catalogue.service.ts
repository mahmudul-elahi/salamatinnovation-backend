import { Injectable, NotFoundException } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  BranchType,
  type Prisma,
  ProductStatus,
  ReviewStatus,
  SeoEntityType,
} from '@prisma/client';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import type { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { PublicImagesService } from '../../../infrastructure/images/public-images.service.js';
import { CatalogEvent } from '../../catalog/catalog.events.js';
import type { CategoryTreeNodeDto } from '../../catalog/dto/category.dto.js';
import { PricingService } from '../../catalog/pricing/pricing.service.js';
import { CategoriesService } from '../../catalog/services/categories.service.js';
import { ReviewsService } from '../../cms/reviews.service.js';
import { FilesService } from '../../files/files.service.js';
import { InventoryEvent } from '../../inventory/inventory.events.js';
import { OrderCatalog } from '../../orders/services/order-catalog.service.js';
import { companyToday, givesGifts } from '../../product-content/gift-window.js';
import { SeoService } from '../../product-content/services/seo.service.js';
import type { PublicCouponDto } from '../../promotions/dto/coupon.dto.js';
import { CouponsService } from '../../promotions/services/coupons.service.js';
import { SettingsService } from '../../settings/settings.service.js';
import { type CatalogueProduct, findProducts } from './catalogue.js';
import type {
  BrandCardDto,
  CatalogueQueryDto,
  CategoryNodeDto,
  ProductCardDto,
  ProductCardListDto,
  ProductSlugDto,
  ShopBrandDto,
  ShopCategoryDto,
  ShopProductDto,
  ShopRefDto,
  ShopSpecGroupDto,
  ShopVariantDto,
  ShowcaseCategoryDto,
} from './catalogue.dto.js';

/**
 * How old a list may be. Less than the website refresh waits (5 s), so a
 * refreshed page never saves old prices, whichever instance answers.
 */
const TTL = 4000;
const NEW_DAYS = 30;
const RELATED = 4;
const PER_SHOWCASE = 2;

const ref = { select: { id: true, name: true, slug: true } } as const;

/** What customers see. */
export const SHOWN = {
  isOnline: true,
  posOnly: false,
  deletedAt: null,
  status: ProductStatus.ACTIVE,
  OR: [{ brandId: null }, { brand: { isActive: true } }],
} satisfies Prisma.ProductWhereInput;

/**
 * The website's products, categories and brands. Lists and search work on a
 * copy of the shown products in memory, with today's prices and stock; the
 * product page reads them fresh.
 */
@Injectable()
export class Catalogue {
  private snapshot: Promise<CatalogueProduct[]> | null = null;
  private builtAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly images: PublicImagesService,
    private readonly pricing: PricingService,
    private readonly stock: OrderCatalog,
    private readonly categories: CategoriesService,
    private readonly seo: SeoService,
    private readonly coupons: CouponsService,
    private readonly reviews: ReviewsService,
    private readonly settings: SettingsService,
    private readonly files: FilesService,
  ) {}

  @OnEvent(CatalogEvent.ProductChanged)
  @OnEvent(CatalogEvent.CategoryChanged)
  @OnEvent(CatalogEvent.BrandChanged)
  @OnEvent(InventoryEvent.StockChanged)
  forget(): void {
    this.snapshot = null;
  }

  // ---------------------------------------------------------------- products

  async list(query: CatalogueQueryDto): Promise<ProductCardListDto> {
    const categoryIds = query.category
      ? idsUnder(await this.categoryNode(query.category))
      : undefined;
    const { items, brands } = findProducts(await this.products(), {
      categoryIds,
      brands: query.brand,
      search: query.search,
      inStock: query.inStock,
      minPrice: query.minPrice ? Number(query.minPrice) : undefined,
      maxPrice: query.maxPrice ? Number(query.maxPrice) : undefined,
      flag: query.flag,
      since: query.isNew ? daysAgo(NEW_DAYS) : undefined,
      isRefurbished: query.isRefurbished,
      sort: query.sortBy,
    });
    return {
      ...createPaginatedResult(
        items.slice(query.skip, query.skip + query.limit).map(toCard),
        items.length,
        query.page,
        query.limit,
      ),
      brands,
    };
  }

  /** Cards by product id, for reels. */
  /**
   * How many products each price range holds, counted as GET products with
   * minPrice and maxPrice filters them: by the price they sell at now, both
   * ends included.
   */
  async priceCounts(
    ranges: readonly { min: number; max: number | null }[],
  ): Promise<number[]> {
    const prices = (await this.products()).map((p) => Number(p.price));
    return ranges.map(
      ({ min, max }) =>
        prices.filter((price) => price >= min && (max === null || price <= max))
          .length,
    );
  }

  async cards(ids: readonly string[]): Promise<Map<string, ProductCardDto>> {
    const wanted = new Set(ids);
    return new Map(
      (await this.products())
        .filter((p) => wanted.has(p.id))
        .map((p) => [p.id, toCard(p)]),
    );
  }

  /** For the sitemap. */
  slugs(): Promise<ProductSlugDto[]> {
    return this.prisma.product.findMany({
      where: SHOWN,
      select: { slug: true, updatedAt: true },
      orderBy: { slug: 'asc' },
    });
  }

  async product(slug: string, store?: string): Promise<ShopProductDto> {
    const storeId = await this.storeId(store);
    const row = await this.prisma.product.findFirst({
      where: { ...SHOWN, slug },
      include: productInclude,
    });
    if (!row) throw new NotFoundException('Product not found.');
    const ids = row.variants.map((v) => v.id);
    const [today, prices, stock, reviews, seo, trail, coupon, all] =
      await Promise.all([
        companyToday(this.settings),
        this.pricing.forVariants(ids),
        this.stock.available(ids),
        this.reviews.rating({ productId: row.id }),
        this.seo.get(SeoEntityType.PRODUCT, row.id, storeId ?? undefined),
        this.trail(row.categoryId),
        this.coupon(row),
        this.products(),
      ]);
    const variants = row.variants.flatMap((variant): ShopVariantDto[] => {
      const price = prices.get(variant.id);
      if (!price) return [];
      return [
        {
          id: variant.id,
          sku: variant.sku,
          name: variant.name,
          price: price.sellingPrice,
          regularPrice: price.maxRetailPrice,
          offerTitle: price.offer?.title ?? null,
          stock: stock.get(variant.id) ?? 0,
          isPreorder: variant.isPreorder,
          values: variant.values.map(({ attributeValue: value }) => ({
            id: value.id,
            attribute: value.attribute.name,
            value: value.value,
            colorHex: value.colorHex,
          })),
        },
      ];
    });
    const shown = displayVariant(variants);
    if (!shown) throw new NotFoundException('Product not found.');
    // Not an edit: updatedAt stays.
    await this.prisma.$executeRaw`
      UPDATE "products" SET "viewCount" = "viewCount" + 1
      WHERE "id" = ${row.id}`;
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      code: row.code,
      headline: row.headline,
      imageUrl: this.images.url(row.thumbnailFileId),
      brand: row.brand,
      category: row.category,
      variantId: shown.id,
      price: shown.price,
      regularPrice: shown.regularPrice,
      offerTitle: shown.offerTitle,
      inStock: shown.stock > 0,
      isPreorder: shown.isPreorder,
      displayFlags: row.displayFlags,
      isRefurbished: row.isRefurbished,
      rating: reviews.average,
      reviewCount: reviews.count,
      createdAt: row.createdAt,
      shortDescription: row.shortDescription,
      description: row.description,
      tags: row.tags,
      weight: row.weight,
      dimensions: row.dimensions,
      materials: row.materials,
      otherInfo: row.otherInfo,
      isChinese: row.isChinese,
      isUnofficial: row.isUnofficial,
      hasOfficialWarranty: row.hasOfficialWarranty,
      warrantyDays: row.warrantyDays,
      warrantyText: row.sharedWarrantyText?.isActive
        ? row.sharedWarrantyText.text
        : row.warrantyText,
      serviceWarranty: row.serviceWarranty,
      purchasePoint: row.purchasePoint,
      bookingAmount: moneyText(row.bookingAmount),
      breadcrumbs: trail.map(toRef),
      variants,
      images: row.images.map((image) => ({
        url: this.images.url(image.fileId)!,
        altText: image.altText,
        valueId: image.attributeValueId,
        isPrimary: image.isPrimary,
      })),
      videos: row.videos.map((video) => ({
        url: video.file ? this.files.publicUrl(video.file) : video.url!,
        title: video.title,
        valueId: video.attributeValueId,
      })),
      specs: specGroups(row.specs),
      carePlans: row.carePlans.map(({ carePlan }) => ({
        ...carePlan,
        percent: moneyText(carePlan.percent)!,
      })),
      gifts:
        row.giftRule && givesGifts(row.giftRule, today)
          ? row.giftRule.items.flatMap((item) => {
              const choice = item.variantId
                ? item.product.variants.filter((v) => v.id === item.variantId)
                : item.product.variants;
              if (item.product.deletedAt || choice.length === 0) return [];
              return [
                {
                  productId: item.product.id,
                  name: item.product.name,
                  quantity: item.quantity,
                  imageUrl: this.images.url(item.product.thumbnailFileId),
                  variants: choice,
                },
              ];
            })
          : [],
      reviews,
      coupon,
      seo: seo.effective,
      related: related(all, row),
    };
  }

  async productReviews(slug: string, query: PaginationDto) {
    const product = await this.prisma.product.findFirst({
      where: { ...SHOWN, slug },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Product not found.');
    return this.reviews.shop(product.id, query);
  }

  // ---------------------------------------------------- categories, brands

  async tree(): Promise<CategoryNodeDto[]> {
    return (await this.categories.tree(true)).map(toNode);
  }

  /** The top categories that have products, with their first two. */
  async showcase(): Promise<ShowcaseCategoryDto[]> {
    const [tree, products] = await Promise.all([
      this.categories.tree(true),
      this.products(),
    ]);
    return tree.flatMap((node) => {
      const { items } = findProducts(products, { categoryIds: idsUnder(node) });
      if (items.length === 0) return [];
      return [
        {
          ...toRef(node),
          logoUrl: node.logoUrl,
          products: items.slice(0, PER_SHOWCASE).map(toCard),
        },
      ];
    });
  }

  async category(slug: string, store?: string): Promise<ShopCategoryDto> {
    const storeId = await this.storeId(store);
    const node = await this.categoryNode(slug);
    const [row, seo, trail] = await Promise.all([
      this.prisma.category.findUniqueOrThrow({ where: { id: node.id } }),
      this.seo.get(SeoEntityType.CATEGORY, node.id, storeId ?? undefined),
      this.trail(node.id),
    ]);
    return {
      ...toRef(node),
      title: row.title,
      description: row.description,
      logoUrl: node.logoUrl,
      secondaryLogoUrl: this.images.url(row.secondaryLogoFileId),
      bannerUrl: this.images.url(row.bannerFileId),
      infoBannerUrl: this.images.url(row.infoBannerFileId),
      breadcrumbs: trail.map(toRef),
      children: node.children.map(toNode),
      seo: seo.effective,
    };
  }

  /** Active brands; with refurbished products only, when asked. */
  async brands(isRefurbished?: boolean): Promise<BrandCardDto[]> {
    const [rows, counts] = await Promise.all([
      this.prisma.brand.findMany({
        where: { isActive: true },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
      this.brandCounts(isRefurbished),
    ]);
    return rows
      .filter((row) => !isRefurbished || counts.has(row.id))
      .map((row) => ({
        ...toRef(row),
        tagline: row.tagline,
        logoUrl: this.images.url(row.logoFileId),
        productCount: counts.get(row.id) ?? 0,
      }));
  }

  async brand(slug: string, store?: string): Promise<ShopBrandDto> {
    const storeId = await this.storeId(store);
    const row = await this.prisma.brand.findFirst({
      where: { slug, isActive: true },
    });
    if (!row) throw new NotFoundException('Brand not found.');
    const [seo, counts] = await Promise.all([
      this.seo.get(SeoEntityType.BRAND, row.id, storeId ?? undefined),
      this.brandCounts(),
    ]);
    return {
      ...toRef(row),
      tagline: row.tagline,
      title: row.title,
      description: row.description,
      logoUrl: this.images.url(row.logoFileId),
      secondaryLogoUrl: this.images.url(row.secondaryLogoFileId),
      infoBannerUrl: this.images.url(row.infoBannerFileId),
      shopBannerUrl: this.images.url(row.shopBannerFileId),
      androidAppUrl: row.androidAppUrl,
      iosAppUrl: row.iosAppUrl,
      productCount: counts.get(row.id) ?? 0,
      seo: seo.effective,
    };
  }

  /** The online store with this slug; none: null. */
  async storeId(slug: string | undefined): Promise<string | null> {
    if (!slug) return null;
    const store = await this.prisma.branch.findFirst({
      where: { slug, type: BranchType.ONLINE },
      select: { id: true },
    });
    if (!store) throw new NotFoundException('Online store not found.');
    return store.id;
  }

  // ----------------------------------------------------------------- helpers

  private products(): Promise<CatalogueProduct[]> {
    if (this.snapshot && Date.now() - this.builtAt < TTL) return this.snapshot;
    const building = this.build();
    this.snapshot = building;
    this.builtAt = Date.now();
    // A failure is for who asked; the next one tries again.
    building.catch(() => {
      if (this.snapshot === building) this.snapshot = null;
    });
    return building;
  }

  private async build(): Promise<CatalogueProduct[]> {
    const [rows, ratings] = await Promise.all([
      this.prisma.product.findMany({
        where: SHOWN,
        select: {
          id: true,
          name: true,
          slug: true,
          headline: true,
          code: true,
          sku: true,
          tags: true,
          thumbnailFileId: true,
          displayFlags: true,
          isRefurbished: true,
          sortNumber: true,
          createdAt: true,
          brand: ref,
          category: ref,
          variants: {
            where: { isActive: true },
            select: { id: true, sku: true, name: true, isPreorder: true },
            orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
          },
        },
      }),
      this.prisma.review.groupBy({
        by: ['productId'],
        where: { status: ReviewStatus.APPROVED },
        _avg: { rating: true },
        _count: true,
      }),
    ]);
    const ids = rows.flatMap((row) => row.variants.map((v) => v.id));
    const [prices, stock] = await Promise.all([
      this.pricing.forVariants(ids),
      this.stock.available(ids),
    ]);
    const rating = new Map(ratings.map((r) => [r.productId, r]));
    return rows.flatMap((row) => {
      const shown = displayVariant(
        row.variants.flatMap((v) => {
          const price = prices.get(v.id);
          return price
            ? [
                {
                  ...v,
                  price: price.sellingPrice,
                  regularPrice: price.maxRetailPrice,
                  offerTitle: price.offer?.title ?? null,
                  stock: stock.get(v.id) ?? 0,
                },
              ]
            : [];
        }),
      );
      if (!shown) return [];
      const average = rating.get(row.id)?._avg.rating ?? null;
      return [
        {
          id: row.id,
          name: row.name,
          slug: row.slug,
          headline: row.headline,
          imageUrl: this.images.url(row.thumbnailFileId),
          brand: row.brand,
          category: row.category,
          variantId: shown.id,
          price: shown.price,
          regularPrice: shown.regularPrice,
          offerTitle: shown.offerTitle,
          inStock: shown.stock > 0,
          isPreorder: shown.isPreorder,
          displayFlags: row.displayFlags,
          isRefurbished: row.isRefurbished,
          rating: average && Math.round(average * 10) / 10,
          reviewCount: rating.get(row.id)?._count ?? 0,
          createdAt: row.createdAt,
          sortNumber: row.sortNumber,
          words: [
            row.code,
            row.sku,
            row.brand?.name,
            row.category.name,
            ...row.tags,
            ...row.variants.flatMap((v) => [v.sku, v.name]),
          ]
            .filter(Boolean)
            .join(' '),
        },
      ];
    });
  }

  private async brandCounts(
    isRefurbished?: boolean,
  ): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    for (const { brand, isRefurbished: is } of await this.products()) {
      if (!brand || (isRefurbished !== undefined && is !== isRefurbished)) {
        continue;
      }
      counts.set(brand.id, (counts.get(brand.id) ?? 0) + 1);
    }
    return counts;
  }

  private async categoryNode(slug: string): Promise<CategoryTreeNodeDto> {
    const node = path(await this.categories.tree(true), (n) => n.slug === slug);
    if (!node) throw new NotFoundException('Category not found.');
    return node.at(-1)!;
  }

  /** The category and those above it, top first. */
  private async trail(id: string): Promise<CategoryTreeNodeDto[]> {
    return path(await this.categories.tree(true), (n) => n.id === id) ?? [];
  }

  /**
   * Of the coupons anyone can use, one for the product before its brand's,
   * its category's and those for everything.
   */
  private async coupon(product: {
    id: string;
    brandId: string | null;
    categoryId: string;
  }): Promise<PublicCouponDto | null> {
    const trail = await this.trail(product.categoryId);
    const categoryIds = new Set([
      product.categoryId,
      ...trail.map((node) => node.id),
    ]);
    const closeness = ({ targets }: PublicCouponDto): number => {
      if (targets.length === 0) return 1;
      return Math.max(
        ...targets.map(({ type, id }) =>
          type === 'PRODUCT' && id === product.id
            ? 4
            : type === 'BRAND' && id === product.brandId
              ? 3
              : type === 'CATEGORY' && categoryIds.has(id)
                ? 2
                : 0,
        ),
      );
    };
    let best: PublicCouponDto | null = null;
    for (const coupon of await this.coupons.listPublic()) {
      if (coupon.minTier) continue;
      if (closeness(coupon) > (best ? closeness(best) : 0)) best = coupon;
    }
    return best;
  }
}

const productInclude = {
  brand: ref,
  category: ref,
  sharedWarrantyText: { select: { text: true, isActive: true } },
  variants: {
    where: { isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      sku: true,
      name: true,
      isPreorder: true,
      values: {
        select: {
          attributeValue: {
            select: {
              id: true,
              value: true,
              colorHex: true,
              attribute: { select: { name: true } },
            },
          },
        },
      },
    },
  },
  images: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  videos: {
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    include: { file: { select: { id: true, mimeType: true } } },
  },
  specs: {
    select: {
      details: true,
      group: { select: { name: true } },
      item: { select: { name: true } },
    },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  },
  carePlans: {
    where: { carePlan: { isActive: true } },
    select: {
      carePlan: {
        select: { id: true, name: true, percent: true, description: true },
      },
    },
    orderBy: { sortOrder: 'asc' },
  },
  giftRule: {
    select: {
      isActive: true,
      startDate: true,
      endDate: true,
      items: {
        select: {
          quantity: true,
          variantId: true,
          product: {
            select: {
              id: true,
              name: true,
              thumbnailFileId: true,
              deletedAt: true,
              variants: {
                where: { isActive: true },
                select: { id: true, name: true },
                orderBy: { sortOrder: 'asc' },
              },
            },
          },
        },
        orderBy: { sortOrder: 'asc' },
      },
    },
  },
} satisfies Prisma.ProductInclude;

/** The cheapest that can be ordered, else the cheapest. */
function displayVariant<
  T extends { price: string; stock: number; isPreorder: boolean },
>(variants: readonly T[]): T | undefined {
  const closed = (v: T) => Number(v.stock <= 0 && !v.isPreorder);
  return [...variants].sort(
    (a, b) => closed(a) - closed(b) || Number(a.price) - Number(b.price),
  )[0];
}

/** Same category and brand first, then the category. */
function related(
  all: readonly CatalogueProduct[],
  product: { id: string; categoryId: string; brandId: string | null },
): ProductCardDto[] {
  const { items } = findProducts(
    all.filter((p) => p.id !== product.id),
    { categoryIds: new Set([product.categoryId]) },
  );
  const sameBrand = items.filter((p) => p.brand?.id === product.brandId);
  return [...new Set([...sameBrand, ...items])].slice(0, RELATED).map(toCard);
}

function specGroups(
  rows: {
    details: string;
    group: { name: string };
    item: { name: string } | null;
  }[],
): ShopSpecGroupDto[] {
  const groups = new Map<string, ShopSpecGroupDto>();
  for (const { details, group, item } of rows) {
    const entry = groups.get(group.name) ?? { name: group.name, items: [] };
    entry.items.push({ name: item?.name ?? null, details });
    groups.set(group.name, entry);
  }
  return [...groups.values()];
}

/** From the top down to the node that fits. */
function path(
  nodes: readonly CategoryTreeNodeDto[],
  fits: (node: CategoryTreeNodeDto) => boolean,
): CategoryTreeNodeDto[] | null {
  for (const node of nodes) {
    if (fits(node)) return [node];
    const below = path(node.children, fits);
    if (below) return [node, ...below];
  }
  return null;
}

const idsUnder = (node: CategoryTreeNodeDto): Set<string> =>
  new Set([node.id, ...node.children.flatMap((c) => [...idsUnder(c)])]);

const toRef = ({ id, name, slug }: ShopRefDto): Plain<ShopRefDto> => ({
  id,
  name,
  slug,
});

const toNode = (node: CategoryTreeNodeDto): CategoryNodeDto => ({
  ...toRef(node),
  logoUrl: node.logoUrl,
  children: node.children.map(toNode),
});

const toCard = ({
  words: _words,
  sortNumber: _sortNumber,
  ...card
}: CatalogueProduct): ProductCardDto => card;

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
