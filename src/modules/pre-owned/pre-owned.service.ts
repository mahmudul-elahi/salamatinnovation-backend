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
  Prisma,
  SeoEntityType,
  SerialStatus,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { PaginationDto } from '../../common/pagination/pagination.dto.js';
import type { Plain } from '../../common/types/plain.js';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import { userRefSelect } from '../accounting/dto/common.dto.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import { isInUse, isUniqueViolation } from '../catalog/prisma-errors.js';
import {
  branchRefSelect,
  stockVariantSelect,
  toStockVariant,
} from '../inventory/dto/common.dto.js';
import { normalizeSerial, STATUS_WORDS } from '../inventory/ledger/serials.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';
import type {
  CreatePreOwnedDto,
  DeviceState,
  PreOwnedDto,
  PreOwnedFiltersDto,
  PreOwnedModelDto,
  PreOwnedModelPageDto,
  PreOwnedQueryDto,
  ShopPreOwnedDetailDto,
  ShopPreOwnedDto,
  ShopPreOwnedQueryDto,
  UpdatePreOwnedDto,
} from './pre-owned.dto.js';
import {
  DEVICE_SHOWN,
  deviceIsFree,
  devicePrice,
  onOpenOrder,
} from './pre-owned.rules.js';

const MAX_IMAGES = 12;
const RELATED = 8;

const include = {
  serialUnit: {
    select: {
      serial: true,
      status: true,
      branch: { select: { ...branchRefSelect, isActive: true } },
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
  },
  createdBy: { select: userRefSelect },
  orderItems: { where: onOpenOrder(), select: { id: true }, take: 1 },
  images: {
    select: { id: true, fileId: true, sortOrder: true },
    orderBy: { sortOrder: 'asc' },
  },
  attributes: {
    include: {
      attributeValue: { include: { attribute: { select: { name: true } } } },
    },
  },
  carePlans: {
    where: { carePlan: { isActive: true } },
    select: { carePlan: { select: { id: true, name: true, percent: true } } },
  },
  gifts: { select: { variant: { select: stockVariantSelect } } },
} satisfies Prisma.PreOwnedInclude;

type Row = Prisma.PreOwnedGetPayload<{ include: typeof include }>;
type Tx = Prisma.TransactionClient;

/**
 * Used devices for sale (Laravel pre_owneds). Each is a serial unit of our
 * stock: selling that unit anywhere sells the device, and a return lists
 * it again. Someone can also mark it sold by hand.
 */
@Injectable()
export class PreOwnedService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
    private readonly lookups: LookupRegistry,
  ) {}

  onModuleInit(): void {
    this.lookups.register({
      kind: 'pre-owned',
      description: 'Used devices that can be sold now',
      find: async ({ search, limit, ids }) => {
        const rows = await this.prisma.preOwned.findMany({
          where: ids
            ? { id: { in: ids } }
            : { AND: [deviceIsFree(), matching(search)] },
          include,
          orderBy: { createdAt: 'desc' },
          take: limit,
        });
        return rows.map((row) => ({
          id: row.id,
          label: label(row),
          serial: row.serialUnit.serial,
          variantId: row.serialUnit.variant.id,
          price: finalPrice(row),
        }));
      },
    });
  }

  // ---------------------------------------------------------------- managing

  async list(query: PreOwnedQueryDto): Promise<PaginatedResult<PreOwnedDto>> {
    const where: Prisma.PreOwnedWhereInput = {
      isActive: query.isActive,
      AND: [
        matching(query.search?.trim()),
        query.state ? STATE_WHERE[query.state] : {},
      ],
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.preOwned.findMany({
        where,
        include,
        orderBy: [{ createdAt: order }, { id: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.preOwned.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => this.toDto(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<PreOwnedDto> {
    return this.toDto(await this.load(id));
  }

  async create(
    actorId: string,
    { serial, ...dto }: CreatePreOwnedDto,
  ): Promise<PreOwnedDto> {
    const unit = await this.prisma.serialUnit.findUnique({
      where: { serial: normalizeSerial(serial) },
      select: { id: true, serial: true, status: true },
    });
    if (!unit) {
      throw new BadRequestException(
        `Serial ${serial} is not known; buy the device or take it in first.`,
      );
    }
    if (unit.status !== SerialStatus.IN_STOCK) {
      throw new ConflictException(
        `Serial ${unit.serial} is not in stock: it is ${STATUS_WORDS[unit.status]}.`,
      );
    }
    return this.save(null, dto, {
      serialUnitId: unit.id,
      createdById: actorId,
    });
  }

  update(id: string, dto: UpdatePreOwnedDto): Promise<PreOwnedDto> {
    return this.save(id, dto);
  }

  /** The unit stays in stock. */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.preOwned.delete({ where: { id } });
        await this.record(tx, AuditAction.DELETED, current, null);
      });
    } catch (err) {
      if (isInUse(err)) {
        throw new ConflictException(
          'An order or coupon has this device; hide it instead (isActive: false).',
        );
      }
      throw err;
    }
    for (const { fileId } of current.images) await this.images.delete(fileId);
  }

  async addImage(id: string, buffer: Buffer): Promise<PreOwnedDto> {
    const current = await this.load(id);
    if (current.images.length >= MAX_IMAGES) {
      throw new ConflictException(`A device has at most ${MAX_IMAGES} photos.`);
    }
    const fileId = await this.images.store(buffer, 1600, 'Photo');
    try {
      return await this.changeImages(current, async (tx) => {
        await tx.preOwnedImage.create({
          data: {
            preOwnedId: id,
            fileId,
            sortOrder: (current.images.at(-1)?.sortOrder ?? 0) + 1,
          },
        });
      });
    } catch (err) {
      await this.images.delete(fileId);
      throw err;
    }
  }

  async removeImage(id: string, imageId: string): Promise<PreOwnedDto> {
    const current = await this.load(id);
    const image = current.images.find((i) => i.id === imageId);
    if (!image) throw new NotFoundException('Photo not found.');
    const saved = await this.changeImages(current, async (tx) => {
      await tx.preOwnedImage.delete({ where: { id: imageId } });
    });
    await this.images.delete(image.fileId);
    return saved;
  }

  async orderImages(id: string, ids: string[]): Promise<PreOwnedDto> {
    const current = await this.load(id);
    if (
      ids.length !== current.images.length ||
      current.images.some((image) => !ids.includes(image.id))
    ) {
      throw new BadRequestException('Give every photo of the device once.');
    }
    return this.changeImages(current, async (tx) => {
      for (const [i, imageId] of ids.entries()) {
        await tx.preOwnedImage.update({
          where: { id: imageId },
          data: { sortOrder: i + 1 },
        });
      }
    });
  }

  // -------------------------------------------------------------- storefront

  async shopList(
    query: ShopPreOwnedQueryDto,
  ): Promise<PaginatedResult<ShopPreOwnedDto>> {
    const values = query.values?.length
      ? await this.prisma.attributeValue.findMany({
          where: { id: { in: query.values } },
          select: { id: true, attributeId: true },
        })
      : [];
    const byAttribute = groupBy(values, (v) => v.attributeId);
    const where: Prisma.PreOwnedWhereInput = {
      price: { gte: query.minPrice, lte: query.maxPrice },
      AND: [
        DEVICE_SHOWN,
        query.includeSold
          ? { OR: [deviceIsFree(), STATE_WHERE.SOLD] }
          : deviceIsFree(),
        {
          serialUnit: {
            variant: {
              product: {
                slug: query.product,
                brandId: query.brandId,
                categoryId: query.categoryId,
                ...(query.search?.trim() && {
                  name: { contains: query.search.trim(), mode: 'insensitive' },
                }),
              },
            },
          },
        },
        ...[...byAttribute.values()].map((group) => ({
          attributes: {
            some: { attributeValueId: { in: group.map((v) => v.id) } },
          },
        })),
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.preOwned.findMany({
        where,
        include,
        orderBy: [
          query.sortBy === 'price_asc'
            ? { price: 'asc' }
            : query.sortBy === 'price_desc'
              ? { price: 'desc' }
              : { createdAt: 'desc' },
          { id: 'asc' },
        ],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.preOwned.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => this.toShop(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async shopDetail(id: string): Promise<ShopPreOwnedDetailDto> {
    const row = await this.prisma.preOwned.findFirst({
      where: { id, AND: [DEVICE_SHOWN] },
      include,
    });
    if (!row) throw new NotFoundException('Device not found.');
    const { id: productId } = row.serialUnit.variant.product;
    const others = (product: Prisma.StringFilter, take: number) =>
      this.prisma.preOwned.findMany({
        where: {
          id: { not: id },
          AND: [
            DEVICE_SHOWN,
            deviceIsFree(),
            { serialUnit: { variant: { productId: product } } },
          ],
        },
        include,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take,
      });
    const same = await others({ equals: productId }, RELATED);
    const rest =
      same.length < RELATED
        ? await others({ not: productId }, RELATED - same.length)
        : [];
    return {
      ...this.toContent(row),
      related: [...same, ...rest].map((other) => this.toShop(other)),
    };
  }

  /** Products with devices available now, most first. */
  async models(
    query: PaginationDto,
  ): Promise<PaginatedResult<PreOwnedModelDto>> {
    const models = await this.grouped(query.search?.trim());
    return createPaginatedResult(
      models.slice(query.skip, query.skip + query.limit),
      models.length,
      query.page,
      query.limit,
    );
  }

  async modelPage(slug: string): Promise<PreOwnedModelPageDto> {
    const product = await this.prisma.product.findFirst({
      where: {
        slug,
        ...DEVICE_SHOWN.serialUnit.variant.product,
        variants: { some: { serialUnits: { some: { preOwned: { is: {} } } } } },
      },
      select: { id: true, name: true, slug: true, thumbnailFileId: true },
    });
    if (!product) throw new NotFoundException('Product not found.');
    const [seo, models] = await Promise.all([
      this.prisma.seoMeta.findUnique({
        where: {
          storefrontId_entityType_entityId: {
            storefrontId: '',
            entityType: SeoEntityType.PRE_OWNED,
            entityId: product.id,
          },
        },
      }),
      this.grouped(undefined, product.id),
    ]);
    return {
      ...(models[0] ?? {
        productId: product.id,
        name: product.name,
        slug: product.slug,
        imageUrl: this.images.url(product.thumbnailFileId),
        devices: 0,
        fromPrice: null,
      }),
      metaTitle: seo?.metaTitle ?? null,
      metaDescription: seo?.metaDescription ?? null,
      longDescription: seo?.longDescription ?? null,
    };
  }

  /** Brands, categories and values the available devices have. */
  async filters(): Promise<PreOwnedFiltersDto> {
    const rows = await this.prisma.preOwned.findMany({
      where: { AND: [DEVICE_SHOWN, deviceIsFree()] },
      select: {
        serialUnit: {
          select: {
            variant: {
              select: {
                product: {
                  select: {
                    brand: { select: { id: true, name: true, slug: true } },
                    category: { select: { id: true, name: true, slug: true } },
                  },
                },
              },
            },
          },
        },
        attributes: {
          select: {
            attributeValue: {
              select: {
                id: true,
                value: true,
                sortOrder: true,
                attribute: { select: { name: true } },
              },
            },
          },
        },
      },
    });
    const products = rows.map((r) => r.serialUnit.variant.product);
    const values = new Map(
      rows
        .flatMap((r) => r.attributes.map((a) => a.attributeValue))
        .map((v) => [v.id, v]),
    );
    return {
      brands: distinct(products.map((p) => p.brand)),
      categories: distinct(products.map((p) => p.category)),
      attributes: [...groupBy(values.values(), (v) => v.attribute.name)]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, group]) => ({
          name,
          values: group
            .sort(
              (a, b) =>
                a.sortOrder - b.sortOrder || a.value.localeCompare(b.value),
            )
            .map(({ id, value }) => ({ id, value })),
        })),
    };
  }

  // ----------------------------------------------------------------- helpers

  private async grouped(
    search?: string,
    productId?: string,
  ): Promise<Plain<PreOwnedModelDto>[]> {
    const rows = await this.prisma.preOwned.findMany({
      where: {
        AND: [
          DEVICE_SHOWN,
          deviceIsFree(),
          {
            serialUnit: {
              variant: {
                productId,
                ...(search && {
                  product: { name: { contains: search, mode: 'insensitive' } },
                }),
              },
            },
          },
        ],
      },
      include,
    });
    const groups = groupBy(rows, (r) => r.serialUnit.variant.product.id);
    return [...groups.values()]
      .map((group) => {
        const { product } = group[0].serialUnit.variant;
        return {
          productId: product.id,
          name: product.name,
          slug: product.slug,
          imageUrl: this.images.url(product.thumbnailFileId),
          devices: group.length,
          fromPrice: Decimal.min(...group.map(finalPrice)).toFixed(2),
        };
      })
      .sort((a, b) => b.devices - a.devices || a.name.localeCompare(b.name));
  }

  private async save(
    id: string | null,
    dto: UpdatePreOwnedDto,
    added?: { serialUnitId: string; createdById: string },
  ): Promise<PreOwnedDto> {
    const { attributeValueIds, carePlanIds, giftVariantIds, isSold, ...rest } =
      dto;
    const data: typeof rest & { soldByHand?: boolean } = rest;
    const lists = {
      ...(attributeValueIds && {
        attributes: {
          ...(id && { deleteMany: {} }),
          create: attributeValueIds.map((attributeValueId) => ({
            attributeValueId,
          })),
        },
      }),
      ...(carePlanIds && {
        carePlans: {
          ...(id && { deleteMany: {} }),
          create: carePlanIds.map((carePlanId) => ({ carePlanId })),
        },
      }),
      ...(giftVariantIds && {
        gifts: {
          ...(id && { deleteMany: {} }),
          create: giftVariantIds.map((variantId) => ({ variantId })),
        },
      }),
    };
    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        // Locked as an order locks it, so it is not sold and ordered at once.
        if (id) {
          await tx.$queryRaw`SELECT id FROM pre_owned WHERE id = ${id} FOR NO KEY UPDATE`;
        }
        const before = id ? await this.load(id, tx) : null;
        if (isSold !== undefined) data.soldByHand = byHand(before, isSold);
        const after = id
          ? await tx.preOwned.update({
              where: { id },
              data: { ...data, ...lists } as Prisma.PreOwnedUpdateInput,
              include,
            })
          : await tx.preOwned.create({
              data: {
                ...data,
                ...lists,
                ...added,
              } as Prisma.PreOwnedUncheckedCreateInput,
              include,
            });
        check(after);
        await this.record(
          tx,
          before ? AuditAction.UPDATED : AuditAction.CREATED,
          before,
          after,
        );
        return after;
      });
      return this.toDto(saved);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('This device is listed already.');
      }
      if (isInUse(err)) {
        throw new BadRequestException(
          'An attribute value, care plan or gift does not exist.',
        );
      }
      throw err;
    }
  }

  private async changeImages(
    current: Row,
    work: (tx: Tx) => Promise<void>,
  ): Promise<PreOwnedDto> {
    const saved = await this.prisma.$transaction(async (tx) => {
      await work(tx);
      const after = await this.load(current.id, tx);
      await this.record(tx, AuditAction.UPDATED, current, after);
      return after;
    });
    return this.toDto(saved);
  }

  private async load(id: string, db: Tx = this.prisma): Promise<Row> {
    const row = await db.preOwned.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException('Device not found.');
    return row;
  }

  private async record(
    tx: Tx,
    action: AuditAction,
    before: Row | null,
    after: Row | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.PreOwned,
        entityId: row.id,
        entityLabel: label(row),
        action,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }

  private toShop(row: Row): Plain<ShopPreOwnedDto> {
    const { variant } = row.serialUnit;
    return {
      id: row.id,
      variant: toStockVariant(variant),
      productSlug: variant.product.slug,
      imageUrl: this.images.url(
        row.images[0]?.fileId ?? variant.product.thumbnailFileId,
      ),
      regularPrice: moneyText(row.price)!,
      price: finalPrice(row),
      isAvailable: row.isActive && stateOf(row) === 'AVAILABLE',
      batteryHealth: row.batteryHealth,
      hasBox: row.hasBox,
      chargingTime: row.chargingTime,
      officialWarranty: row.officialWarranty,
      attributes: row.attributes.map(({ attributeValue: v }) => ({
        valueId: v.id,
        attribute: v.attribute.name,
        value: v.value,
      })),
    };
  }

  private toContent(row: Row) {
    return {
      ...this.toShop(row),
      description: row.description,
      bookingAmount: moneyText(row.bookingAmount),
      purchasePoint: row.purchasePoint,
      images: row.images.map((image) => ({
        id: image.id,
        url: this.images.url(image.fileId)!,
      })),
      carePlans: row.carePlans.map(({ carePlan }) => ({
        id: carePlan.id,
        name: carePlan.name,
        percent: moneyText(carePlan.percent)!,
      })),
      gifts: row.gifts.map((gift) => toStockVariant(gift.variant)),
    };
  }

  private toDto(row: Row): PreOwnedDto {
    const { serial, branch } = row.serialUnit;
    return {
      ...this.toContent(row),
      serial,
      state: stateOf(row),
      branch: branch && { id: branch.id, code: branch.code, name: branch.name },
      discountType: row.discountType,
      discountValue: moneyText(row.discountValue)!,
      isActive: row.isActive,
      isSold: stateOf(row) === 'SOLD',
      createdBy: row.createdBy,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}

const STATE_WHERE: Record<DeviceState, Prisma.PreOwnedWhereInput> = {
  AVAILABLE: deviceIsFree(),
  ON_ORDER: {
    soldByHand: false,
    serialUnit: deviceIsFree().serialUnit,
    orderItems: { some: onOpenOrder() },
  },
  SOLD: {
    OR: [{ soldByHand: true }, { serialUnit: { status: SerialStatus.SOLD } }],
  },
  AWAY: {
    NOT: {
      OR: [
        { soldByHand: true },
        { serialUnit: { status: SerialStatus.SOLD } },
        { serialUnit: deviceIsFree().serialUnit },
      ],
    },
  },
};

function stateOf(row: Row): DeviceState {
  const { status, branch } = row.serialUnit;
  if (row.soldByHand || status === SerialStatus.SOLD) return 'SOLD';
  if (status !== SerialStatus.IN_STOCK || !branch?.isActive) return 'AWAY';
  return row.orderItems.length > 0 ? 'ON_ORDER' : 'AVAILABLE';
}

/** "Sold" as someone sets it; a real sale speaks for itself. */
function byHand(row: Row | null, isSold: boolean): boolean {
  if (row?.serialUnit.status === SerialStatus.SOLD) {
    if (isSold) return row.soldByHand;
    throw new ConflictException(
      'It was sold by a sale; a return or deleting that sale lists it again.',
    );
  }
  if (isSold && row?.orderItems.length) {
    throw new ConflictException('An order has this device; cancel it first.');
  }
  return isSold;
}

const matching = (search?: string): Prisma.PreOwnedWhereInput =>
  search
    ? {
        serialUnit: {
          OR: [
            { serial: { contains: search.toUpperCase() } },
            { variant: { sku: { contains: search, mode: 'insensitive' } } },
            {
              variant: {
                product: { name: { contains: search, mode: 'insensitive' } },
              },
            },
          ],
        },
      }
    : {};

function check(row: Row): void {
  const price = new Decimal(row.price.toString());
  const off = new Decimal(row.discountValue.toString());
  if (price.lte(0)) throw new BadRequestException('price must be above 0.');
  if (!row.discountType && off.gt(0)) {
    throw new BadRequestException('A discount needs a discountType.');
  }
  if (off.gt(row.discountType === DiscountType.PERCENT ? 100 : price)) {
    throw new BadRequestException('The discount is more than the price.');
  }
  if (row.bookingAmount?.gt(finalPrice(row))) {
    throw new BadRequestException('The booking amount is more than the price.');
  }
}

function finalPrice(row: Parameters<typeof devicePrice>[0]): string {
  const { unitPrice, unitDiscount } = devicePrice(row);
  return unitPrice.minus(unitDiscount).toFixed(2);
}

const label = ({ serialUnit: { serial, variant } }: Row): string =>
  `${[variant.product.name, variant.name].filter(Boolean).join(' ')} (${serial})`;

function groupBy<T>(rows: Iterable<T>, key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

const distinct = (
  rows: ({ id: string; name: string; slug: string } | null)[],
) =>
  [
    ...new Map(rows.flatMap((r) => (r ? [[r.id, r] as const] : []))).values(),
  ].sort((a, b) => a.name.localeCompare(b.name));

const snapshot = (row: Row): AuditSnapshot => ({
  price: moneyText(row.price),
  discount: row.discountType
    ? `${moneyText(row.discountValue)}${row.discountType === DiscountType.PERCENT ? '%' : ''}`
    : null,
  bookingAmount: moneyText(row.bookingAmount),
  purchasePoint: row.purchasePoint,
  batteryHealth: row.batteryHealth,
  hasBox: row.hasBox ? 'Yes' : 'No',
  chargingTime: row.chargingTime,
  officialWarranty: row.officialWarranty,
  description: row.description,
  isActive: row.isActive ? 'Yes' : 'No',
  soldByHand: row.soldByHand ? 'Yes' : 'No',
  attributes: row.attributes.map(
    ({ attributeValue: v }) => `${v.attribute.name}: ${v.value}`,
  ),
  carePlans: row.carePlans.map((c) => c.carePlan.name),
  gifts: row.gifts.map((g) => g.variant.sku),
  photos: row.images.map((i) => i.fileId.slice(0, 8)),
});
