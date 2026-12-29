import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../../common/time/calendar-date.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { isInUse, isUniqueViolation } from '../../catalog/prisma-errors.js';
import { VariantUsageRegistry } from '../../catalog/variant-usage.registry.js';
import type {
  CreateGiftRuleDto,
  GiftItemInputDto,
  GiftRuleDto,
  GiftRuleListQueryDto,
  UpdateGiftRuleDto,
} from '../dto/gift-rule.dto.js';
import { SettingsService } from '../../settings/settings.service.js';
import { companyToday, givesGifts } from '../gift-window.js';

const productRef = { select: { id: true, name: true } } as const;

const include = {
  product: productRef,
  items: {
    orderBy: { sortOrder: 'asc' },
    include: {
      product: productRef,
      variant: {
        select: {
          id: true,
          sku: true,
          name: true,
          price: { select: { maxRetailPrice: true } },
        },
      },
    },
  },
} satisfies Prisma.GiftRuleInclude;

type Row = Prisma.GiftRuleGetPayload<{ include: typeof include }>;

/**
 * Free gifts that come with a product: products or particular variants,
 * with quantities (Laravel gift_products). One set-up per product.
 */
@Injectable()
export class GiftRulesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly variantUsage: VariantUsageRegistry,
    private readonly settings: SettingsService,
  ) {}

  onModuleInit(): void {
    // A variant given as a gift stays until the gift set-up changes.
    this.variantUsage.register(async (variantIds, tx) => {
      const items = await tx.giftRuleItem.findMany({
        where: { variantId: { in: [...variantIds] } },
        select: {
          variantId: true,
          giftRule: { select: { product: productRef } },
        },
      });
      return new Map(
        items.map((item) => [
          item.variantId!,
          `is a free gift with ${item.giftRule.product.name}`,
        ]),
      );
    });
  }

  async list(
    query: GiftRuleListQueryDto,
  ): Promise<PaginatedResult<GiftRuleDto>> {
    const search = query.search?.trim();
    const where: Prisma.GiftRuleWhereInput = {
      productId: query.productId,
      isActive: query.isActive,
      ...(search && {
        product: { name: { contains: search, mode: 'insensitive' } },
      }),
    };
    const [today, rows, total] = await Promise.all([
      companyToday(this.settings),
      this.prisma.giftRule.findMany({
        where,
        include,
        orderBy: { createdAt: query.sortOrder === 'asc' ? 'asc' : 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.giftRule.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => toDto(row, today)),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<GiftRuleDto> {
    return this.toDto(await this.load(id));
  }

  /** The gifts a product comes with today (Laravel gift-products-by-product), or 404. */
  async forProduct(productId: string): Promise<GiftRuleDto> {
    const row = await this.prisma.giftRule.findFirst({
      where: { productId, isActive: true, product: { deletedAt: null } },
      include,
    });
    const today = await companyToday(this.settings);
    if (!row || !givesGifts(row, today)) {
      throw new NotFoundException('No active gift found for this product.');
    }
    return toDto(row, today);
  }

  async create(dto: CreateGiftRuleDto): Promise<GiftRuleDto> {
    const dates = giftDates(dto);
    checkDates(dates.startDate ?? null, dates.endDate ?? null);
    await this.checkProduct(dto.productId);
    await this.checkItems(dto.items);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.giftRule.create({
          data: {
            productId: dto.productId,
            isActive: dto.isActive ?? true,
            ...dates,
            items: { create: itemData(dto.items) },
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.GiftRule,
            entityId: created.id,
            entityLabel: created.product.name,
            action: AuditAction.CREATED,
            after: snapshot(created),
          },
          tx,
        );
        return created;
      }),
    );
    return this.toDto(row);
  }

  async update(id: string, dto: UpdateGiftRuleDto): Promise<GiftRuleDto> {
    const current = await this.load(id);
    const dates = giftDates(dto);
    checkDates(
      dates.startDate === undefined ? current.startDate : dates.startDate,
      dates.endDate === undefined ? current.endDate : dates.endDate,
    );
    if (dto.productId && dto.productId !== current.productId) {
      await this.checkProduct(dto.productId);
    }
    if (dto.items) await this.checkItems(dto.items);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        if (dto.items) {
          await tx.giftRuleItem.deleteMany({ where: { giftRuleId: id } });
        }
        const updated = await tx.giftRule.update({
          where: { id },
          data: {
            productId: dto.productId,
            isActive: dto.isActive,
            ...dates,
            ...(dto.items && { items: { create: itemData(dto.items) } }),
          },
          include,
        });
        await this.record(tx, current, updated);
        return updated;
      }),
    );
    return this.toDto(row);
  }

  async setStatus(id: string, isActive: boolean): Promise<GiftRuleDto> {
    const current = await this.load(id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.giftRule.update({
        where: { id },
        data: { isActive },
        include,
      });
      await this.record(tx, current, updated);
      return updated;
    });
    return this.toDto(row);
  }

  /** Refused once orders gave its gifts (steps 18 and 25). */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.giftRule.delete({ where: { id } });
        await this.audit.record(
          {
            entityType: AuditEntity.GiftRule,
            entityId: id,
            entityLabel: current.product.name,
            action: AuditAction.DELETED,
            before: snapshot(current),
          },
          tx,
        );
      });
    } catch (err) {
      if (isInUse(err)) {
        throw new ConflictException(
          'This gift set-up is already used in orders and cannot be deleted; turn it off instead.',
        );
      }
      throw err;
    }
  }

  private async toDto(row: Row): Promise<GiftRuleDto> {
    return toDto(row, await companyToday(this.settings));
  }

  private async record(
    tx: Prisma.TransactionClient,
    before: Row,
    after: Row,
  ): Promise<void> {
    await this.audit.record(
      {
        entityType: AuditEntity.GiftRule,
        entityId: after.id,
        entityLabel: after.product.name,
        action: AuditAction.UPDATED,
        before: snapshot(before),
        after: snapshot(after),
      },
      tx,
    );
  }

  private async checkProduct(productId: string): Promise<void> {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      select: { id: true },
    });
    if (!product)
      throw new BadRequestException(`Product ${productId} not found.`);
  }

  /**
   * Gift products exist, each variant is one of its product's, and no gift
   * is listed twice (a product given as "any variant" is listed once).
   */
  private async checkItems(items: GiftItemInputDto[]): Promise<void> {
    const productIds = [...new Set(items.map((i) => i.productId))];
    const variantIds = items.flatMap((i) => (i.variantId ? [i.variantId] : []));
    const [products, variants] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: productIds }, deletedAt: null },
        select: { id: true },
      }),
      this.prisma.productVariant.findMany({
        where: { id: { in: variantIds } },
        select: { id: true, productId: true },
      }),
    ]);
    const knownProducts = new Set(products.map((p) => p.id));
    const variantProduct = new Map(variants.map((v) => [v.id, v.productId]));
    const listed = new Map<string, Set<string | null>>();
    for (const [index, item] of items.entries()) {
      const label = `Gift ${index + 1}`;
      if (!knownProducts.has(item.productId)) {
        throw new BadRequestException(
          `${label}: product ${item.productId} not found.`,
        );
      }
      const variantId = item.variantId ?? null;
      if (variantId && variantProduct.get(variantId) !== item.productId) {
        throw new BadRequestException(
          `${label}: variant ${variantId} is not a variant of that product.`,
        );
      }
      const forProduct = listed.get(item.productId) ?? new Set<string | null>();
      if (
        forProduct.has(variantId) ||
        (forProduct.size > 0 && (variantId === null || forProduct.has(null)))
      ) {
        throw new BadRequestException(`${label}: this gift is listed twice.`);
      }
      forProduct.add(variantId);
      listed.set(item.productId, forProduct);
    }
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.giftRule.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Gift set-up not found.');
    return row;
  }

  private async unique<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('This product already has a gift set-up.');
      }
      throw err;
    }
  }
}

function itemData(items: GiftItemInputDto[]) {
  return items.map((item, index) => ({
    productId: item.productId,
    variantId: item.variantId ?? null,
    quantity: item.quantity ?? 1,
    sortOrder: index + 1,
  }));
}

/** The days sent, as DATE columns hold them; undefined ones stay as they are. */
function giftDates(dto: {
  startDate?: string | null;
  endDate?: string | null;
}): { startDate?: Date | null; endDate?: Date | null } {
  const day = (value?: string | null) =>
    value ? fromCalendarDate(value) : value === undefined ? undefined : null;
  return { startDate: day(dto.startDate), endDate: day(dto.endDate) };
}

function checkDates(startDate: Date | null, endDate: Date | null): void {
  if (startDate && endDate && endDate < startDate) {
    throw new BadRequestException('endDate cannot be before startDate.');
  }
}

const dayText = (date: Date | null) => date && toCalendarDate(date);

function toDto(row: Row, today: Date): GiftRuleDto {
  return {
    id: row.id,
    product: row.product,
    isActive: row.isActive,
    startDate: dayText(row.startDate),
    endDate: dayText(row.endDate),
    isRunning: givesGifts(row, today),
    items: row.items.map((item) => ({
      id: item.id,
      product: item.product,
      variant: item.variant && {
        id: item.variant.id,
        sku: item.variant.sku,
        name: item.variant.name,
        maxRetailPrice: moneyText(item.variant.price?.maxRetailPrice),
      },
      quantity: item.quantity,
    })),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: Row): AuditSnapshot {
  return {
    product: row.product.name,
    isActive: row.isActive ? 'Yes' : 'No',
    startDate: dayText(row.startDate),
    endDate: dayText(row.endDate),
    gifts: row.items.map(
      (item) =>
        `${item.quantity} x ${item.product.name}${item.variant ? ` ${item.variant.name || item.variant.sku}` : ' (any variant)'}`,
    ),
  };
}
