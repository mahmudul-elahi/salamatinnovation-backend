import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import {
  AuditAction,
  DiscountType,
  type OfferType,
  Prisma,
  ProductStatus,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { pickSlug } from '../../catalog/catalog-text.js';
import { PricingService } from '../../catalog/pricing/pricing.service.js';
import {
  type OfferDiscount,
  sellingPrice,
} from '../../catalog/pricing/selling-price.js';
import { isUniqueViolation } from '../../catalog/prisma-errors.js';
import {
  stockVariantSelect,
  toStockVariant,
} from '../../inventory/dto/common.dto.js';
import type {
  CreateOfferDto,
  OfferDetailDto,
  OfferDto,
  OfferItemInputDto,
  OfferQueryDto,
  OfferState,
  PublicOfferDetailDto,
  PublicOfferDto,
  UpdateOfferDto,
} from '../dto/offer.dto.js';
import { PromotionImages } from '../promotion-images.js';

const BANNER = { field: 'bannerFileId', label: 'Banner', maxEdge: 1600 };

const include = { _count: { select: { items: true } } } as const;
const detailInclude = {
  ...include,
  items: {
    include: { variant: { select: { ...stockVariantSelect, price: true } } },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.OfferInclude;
type Row = Prisma.OfferGetPayload<{ include: typeof include }>;
type DetailRow = Prisma.OfferGetPayload<{ include: typeof detailInclude }>;

/** Goods the storefront shows. */
const SHOWN = {
  isActive: true,
  price: { isNot: null },
  product: {
    deletedAt: null,
    isOnline: true,
    posOnly: false,
    status: ProductStatus.ACTIVE,
  },
} satisfies Prisma.ProductVariantWhereInput;

/** Offers for a period. While one runs it sets the price everywhere. */
@Injectable()
export class OffersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PromotionImages,
    private readonly pricing: PricingService,
  ) {}

  onModuleInit(): void {
    this.pricing.useOfferSource((variantIds, at) =>
      this.discounts(variantIds, at),
    );
  }

  /** Of the running offers that change a variant's price, the first. */
  private async discounts(
    variantIds: readonly string[],
    at: Date,
  ): Promise<Map<string, OfferDiscount>> {
    const rows = await this.prisma.offerItem.findMany({
      where: {
        variantId: { in: [...variantIds] },
        offer: running(at),
        OR: [
          { specialPrice: { not: null } },
          { discountAmount: { not: null } },
        ],
      },
      include: { offer: { select: { id: true, title: true } } },
      orderBy: [
        { offer: { priority: 'desc' } },
        { offer: { startsAt: 'desc' } },
        { offerId: 'asc' },
      ],
    });
    const result = new Map<string, OfferDiscount>();
    for (const row of rows) {
      if (!result.has(row.variantId)) {
        result.set(row.variantId, discountOf(row, row.offer)!);
      }
    }
    return result;
  }

  // -------------------------------------------------------------- storefront

  async listPublic(type?: OfferType): Promise<PublicOfferDto[]> {
    const rows = await this.prisma.offer.findMany({
      where: { ...running(new Date()), type },
      orderBy: [{ priority: 'desc' }, { endsAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    return rows.map((row) => this.toPublic(row));
  }

  async findPublic(slug: string): Promise<PublicOfferDetailDto> {
    const row = await this.prisma.offer.findFirst({
      where: { ...running(new Date()), slug },
      include: {
        items: {
          where: { variant: SHOWN },
          select: {
            variant: {
              select: {
                ...stockVariantSelect,
                product: {
                  select: {
                    ...stockVariantSelect.product.select,
                    slug: true,
                    thumbnailFileId: true,
                  },
                },
              },
            },
          },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
    if (!row) throw new NotFoundException('Offer not found, or it has ended.');
    const prices = await this.pricing.forVariants(
      row.items.map((i) => i.variant.id),
    );
    return {
      ...this.toPublic(row),
      products: row.items.map(({ variant }) => {
        const price = prices.get(variant.id)!;
        const mrp = new Decimal(price.maxRetailPrice);
        return {
          variant: toStockVariant(variant),
          slug: variant.product.slug,
          imageUrl: this.images.url(variant.product.thumbnailFileId),
          regularPrice: price.maxRetailPrice,
          price: price.sellingPrice,
          discountPercent: mrp.isZero()
            ? 0
            : mrp
                .minus(price.sellingPrice)
                .div(mrp)
                .times(100)
                .toDecimalPlaces(0)
                .toNumber(),
        };
      }),
    };
  }

  // ---------------------------------------------------------------- managing

  async list(query: OfferQueryDto): Promise<PaginatedResult<OfferDto>> {
    const now = new Date();
    const search = query.search?.trim();
    const where: Prisma.OfferWhereInput = {
      type: query.type,
      ...(search && { title: { contains: search, mode: 'insensitive' } }),
      ...(query.state && {
        isActive: query.state !== 'INACTIVE',
        ...(query.state === 'RUNNING' && running(now)),
        ...(query.state === 'SCHEDULED' && { startsAt: { gt: now } }),
        ...(query.state === 'ENDED' && { endsAt: { lt: now } }),
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.offer.findMany({
        where,
        include,
        orderBy: [{ startsAt: order }, { id: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.offer.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => this.toDto(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<OfferDetailDto> {
    return this.toDetail(await this.load(id));
  }

  async create(dto: Plain<CreateOfferDto>): Promise<OfferDetailDto> {
    const slug =
      dto.slug ??
      (await pickSlug(dto.title, async (prefix) =>
        (
          await this.prisma.offer.findMany({
            where: { slug: { startsWith: prefix } },
            select: { slug: true },
          })
        ).map((row) => row.slug),
      ));
    return this.save(null, { ...dto, slug });
  }

  update(id: string, dto: UpdateOfferDto): Promise<OfferDetailDto> {
    return this.save(id, dto);
  }

  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.offer.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.Offer,
          entityId: id,
          entityLabel: current.title,
          action: AuditAction.DELETED,
          before: snapshot(current),
        },
        tx,
      );
    });
    await this.images.delete(current.bannerFileId);
  }

  async setBanner(id: string, buffer: Buffer | null): Promise<OfferDetailDto> {
    const current = await this.load(id);
    const row = await this.images.replace(
      { type: AuditEntity.Offer, id, label: current.title },
      BANNER,
      buffer,
      current.bannerFileId,
      (tx, bannerFileId) =>
        tx.offer.update({
          where: { id },
          data: { bannerFileId },
          include: detailInclude,
        }),
    );
    return this.toDetail(row);
  }

  // ----------------------------------------------------------------- helpers

  private async save(
    id: string | null,
    { items, ...fields }: UpdateOfferDto,
  ): Promise<OfferDetailDto> {
    const current = id ? await this.load(id) : null;
    const startsAt = fields.startsAt
      ? new Date(fields.startsAt)
      : current!.startsAt;
    const endsAt = fields.endsAt ? new Date(fields.endsAt) : current!.endsAt;
    if (endsAt <= startsAt) {
      throw new BadRequestException('endsAt must be after startsAt.');
    }
    const create = items && (await this.items(items));
    const data = { ...fields, startsAt, endsAt };
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const saved = id
          ? await tx.offer.update({
              where: { id },
              data: {
                ...data,
                ...(create && { items: { deleteMany: {}, create } }),
              },
              include: detailInclude,
            })
          : await tx.offer.create({
              data: {
                ...data,
                ...(create && { items: { create } }),
              } as Prisma.OfferUncheckedCreateInput,
              include: detailInclude,
            });
        await this.audit.record(
          {
            entityType: AuditEntity.Offer,
            entityId: saved.id,
            entityLabel: saved.title,
            action: current ? AuditAction.UPDATED : AuditAction.CREATED,
            ...(current && { before: snapshot(current) }),
            after: snapshot(saved),
          },
          tx,
        );
        return saved;
      });
      return this.toDetail(row);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('An offer with this slug already exists.');
      }
      throw err;
    }
  }

  private async items(items: OfferItemInputDto[]) {
    const prices = new Map(
      (
        await this.prisma.variantPrice.findMany({
          where: {
            variantId: { in: items.map((i) => i.variantId) },
            variant: { product: { deletedAt: null } },
          },
          select: { variantId: true, maxRetailPrice: true },
        })
      ).map((p) => [p.variantId, p.maxRetailPrice]),
    );
    return items.map((item, i) => {
      const refuse = (message: string) => {
        throw new BadRequestException(`items[${i}]: ${message}`);
      };
      const mrp = prices.get(item.variantId);
      if (!mrp) return refuse('the variant does not exist or has no price.');
      const { specialPrice, discountType, discountAmount } = item;
      if (Boolean(discountType) !== Boolean(discountAmount)) {
        refuse('a discount has a discountType and a discountAmount.');
      }
      if (specialPrice && discountAmount) {
        refuse('give a specialPrice or a discount, not both.');
      }
      const value = specialPrice ?? discountAmount;
      if (value) {
        const most = discountType === DiscountType.PERCENT ? '100' : mrp;
        if (
          new Decimal(value).lte(0) ||
          new Decimal(value).gt(most.toString())
        ) {
          refuse(
            discountType === DiscountType.PERCENT
              ? 'a percentage is above 0 and at most 100.'
              : `the amount is above 0 and at most the MRP (${moneyText(mrp)}).`,
          );
        }
      }
      return {
        variantId: item.variantId,
        specialPrice: specialPrice ?? null,
        discountType: discountType ?? null,
        discountAmount: discountAmount ?? null,
        sortOrder: i + 1,
      };
    });
  }

  private async load(id: string): Promise<DetailRow> {
    const row = await this.prisma.offer.findUnique({
      where: { id },
      include: detailInclude,
    });
    if (!row) throw new NotFoundException('Offer not found.');
    return row;
  }

  private toPublic(row: Prisma.OfferGetPayload<object>): Plain<PublicOfferDto> {
    return {
      id: row.id,
      title: row.title,
      slug: row.slug,
      description: row.description,
      bannerUrl: this.images.url(row.bannerFileId),
      type: row.type,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
    };
  }

  private toDto(row: Row): Plain<OfferDto> {
    return {
      ...this.toPublic(row),
      state: stateOf(row),
      priority: row.priority,
      isActive: row.isActive,
      itemCount: row._count.items,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private toDetail(row: DetailRow): OfferDetailDto {
    return {
      ...this.toDto(row),
      items: row.items.map((item) => ({
        variant: toStockVariant(item.variant),
        discountType: item.discountType,
        discountAmount: moneyText(item.discountAmount),
        specialPrice: moneyText(item.specialPrice),
        maxRetailPrice: moneyText(item.variant.price?.maxRetailPrice),
        offerPrice:
          item.variant.price &&
          sellingPrice(item.variant.price, discountOf(item, row)).toFixed(2),
      })),
    };
  }
}

const running = (at: Date) => ({
  isActive: true,
  startsAt: { lte: at },
  endsAt: { gte: at },
});

function stateOf(row: Row, now = new Date()): OfferState {
  if (!row.isActive) return 'INACTIVE';
  if (row.startsAt > now) return 'SCHEDULED';
  return row.endsAt < now ? 'ENDED' : 'RUNNING';
}

function discountOf(
  item: Prisma.OfferItemGetPayload<object>,
  offer: { id: string; title: string },
): OfferDiscount | null {
  const amount = item.specialPrice ?? item.discountAmount;
  return (
    amount && {
      offerId: offer.id,
      title: offer.title,
      type: item.specialPrice ? 'PRICE' : item.discountType!,
      amount,
    }
  );
}

const snapshot = (row: DetailRow): AuditSnapshot => ({
  title: row.title,
  slug: row.slug,
  description: row.description,
  type: row.type,
  startsAt: row.startsAt.toISOString(),
  endsAt: row.endsAt.toISOString(),
  priority: row.priority,
  isActive: row.isActive ? 'Yes' : 'No',
  items: row.items.map((item) =>
    [
      item.variant.sku,
      item.specialPrice && `for ${moneyText(item.specialPrice)}`,
      item.discountAmount &&
        `${moneyText(item.discountAmount)}${item.discountType === DiscountType.PERCENT ? '%' : ''} off`,
    ]
      .filter(Boolean)
      .join(' '),
  ),
});
