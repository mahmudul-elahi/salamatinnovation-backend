import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma, StockReason } from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CategoriesService } from '../../catalog/services/categories.service.js';
import { INVENTORY_SETTINGS } from '../../settings/definitions/inventory.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import {
  branchRefSelect,
  costText,
  stockVariantSelect,
  toStockVariant,
  userRefSelect,
} from '../dto/common.dto.js';
import type {
  MovementDto,
  MovementListQueryDto,
  StockCalculationQueryDto,
  StockCalculationRowDto,
  StockCheckDto,
  StockListQueryDto,
  StockRowDto,
  StockSummaryDto,
} from '../dto/stock.dto.js';
import { checkStock } from '../ledger/verify.js';
import { ADJUSTMENT_SOURCE } from './adjustments.service.js';
import { StockSupport } from './stock-support.js';
import { TRANSFER_SOURCE } from './transfers.service.js';

const REASONS = Object.values(StockReason);

/** A time as the timestamp columns hold it (UTC, no zone). */
const utc = (date: Date) =>
  Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

/**
 * Stock counts per branch and variant (Laravel purchase-stocks), the
 * calculation screen (product-stock-calculations), the movements behind
 * every count, and the check that they agree (stock:recalculate).
 */
@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly categories: CategoriesService,
    private readonly support: StockSupport,
  ) {}

  async list(
    user: AuthenticatedUser,
    scope: BranchScope,
    query: StockListQueryDto,
  ): Promise<PaginatedResult<StockRowDto>> {
    const branchWhere = this.branchWhere(scope, query.branchId);
    const { lowStockThreshold } = await this.settings.get(INVENTORY_SETTINGS);
    const categoryIds = query.categoryId
      ? await this.categories.withDescendants([query.categoryId])
      : undefined;
    const search = query.search?.trim();
    const quantity: Prisma.IntFilter = {};
    if (query.lowStock) quantity.lte = lowStockThreshold;
    if (query.inStock) quantity.gt = 0;
    const where: Prisma.StockLevelWhereInput = {
      ...branchWhere,
      quantity,
      variant: {
        productId: query.productId,
        product: {
          deletedAt: null,
          categoryId: categoryIds && { in: categoryIds },
          brandId: query.brandId,
        },
        ...(search && {
          OR: [
            { sku: { contains: search, mode: 'insensitive' } },
            { barcode: search },
            { name: { contains: search, mode: 'insensitive' } },
            { product: { name: { contains: search, mode: 'insensitive' } } },
          ],
        }),
      },
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const orderBy: Prisma.StockLevelOrderByWithRelationInput[] =
      query.sortBy === 'quantity'
        ? [{ quantity: order }]
        : query.sortBy === 'updatedAt'
          ? [{ updatedAt: order }]
          : [
              { variant: { product: { name: 'asc' } } },
              { variant: { sortOrder: 'asc' } },
            ];
    orderBy.push({ branch: { code: 'asc' } }, { variantId: 'asc' });
    const [rows, total] = await Promise.all([
      this.prisma.stockLevel.findMany({
        where,
        include: {
          branch: { select: branchRefSelect },
          variant: {
            select: {
              ...stockVariantSelect,
              price: { select: { maxRetailPrice: true } },
            },
          },
        },
        orderBy,
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.stockLevel.count({ where }),
    ]);
    const costs = this.support.costsVisible(user);
    return createPaginatedResult(
      rows.map((row) => ({
        branch: row.branch,
        variant: toStockVariant(row.variant),
        quantity: row.quantity,
        avgCost: costs ? costText(row.avgCost) : null,
        value: costs ? costText(row.value) : null,
        maxRetailPrice: moneyText(row.variant.price?.maxRetailPrice),
        isLow: row.quantity <= lowStockThreshold,
        updatedAt: row.updatedAt,
      })),
      total,
      query.page,
      query.limit,
    );
  }

  /** Per branch: variants and units in stock, their cost and MRP value. */
  async summary(
    user: AuthenticatedUser,
    scope: BranchScope,
    branchId?: string,
  ): Promise<StockSummaryDto[]> {
    const ids = this.branchIds(scope, branchId);
    const rows = await this.prisma.$queryRaw<
      {
        branchId: string;
        variants: number;
        units: bigint;
        value: string;
        mrpValue: string;
      }[]
    >`
      SELECT l."branchId",
             COUNT(*) FILTER (WHERE l."quantity" > 0)::int AS "variants",
             COALESCE(SUM(l."quantity") FILTER (WHERE l."quantity" > 0), 0)::bigint AS "units",
             COALESCE(SUM(l."value"), 0)::text AS "value",
             COALESCE(SUM(GREATEST(l."quantity", 0) * COALESCE(p."maxRetailPrice", 0)), 0)::text AS "mrpValue"
      FROM "stock_levels" l
      LEFT JOIN "variant_prices" p ON p."variantId" = l."variantId"
      WHERE ${ids ? Prisma.sql`l."branchId" = ANY(${ids}::text[])` : Prisma.sql`TRUE`}
      GROUP BY l."branchId"`;
    const branches = await this.prisma.branch.findMany({
      where: { id: { in: rows.map((r) => r.branchId) } },
      select: branchRefSelect,
      orderBy: { code: 'asc' },
    });
    const byBranch = new Map(rows.map((r) => [r.branchId, r]));
    const costs = this.support.costsVisible(user);
    return branches.map((branch) => {
      const row = byBranch.get(branch.id)!;
      return {
        branch,
        variants: Number(row.variants),
        units: Number(row.units),
        value: costs ? costText(row.value) : null,
        mrpValue: new Decimal(row.mrpValue).toFixed(2),
      };
    });
  }

  /**
   * Per variant: the count before `from`, what each reason moved in the
   * period, and the count at `to` (Laravel product-stock-calculations).
   */
  async calculation(
    scope: BranchScope,
    query: StockCalculationQueryDto,
  ): Promise<PaginatedResult<StockCalculationRowDto>> {
    const ids = this.branchIds(scope, query.branchId);
    const from = query.from ? new Date(query.from) : new Date(0);
    const to = query.to ? new Date(query.to) : new Date();
    const search = query.search?.trim();
    const filters = [
      Prisma.sql`m."createdAt" <= ${utc(to)}`,
      Prisma.sql`p."deletedAt" IS NULL`,
      ids ? Prisma.sql`m."branchId" = ANY(${ids}::text[])` : Prisma.sql`TRUE`,
      query.productId
        ? Prisma.sql`p."id" = ${query.productId}`
        : Prisma.sql`TRUE`,
      search
        ? Prisma.sql`(p."name" ILIKE ${`%${search}%`} OR v."sku" ILIKE ${`%${search}%`})`
        : Prisma.sql`TRUE`,
    ];
    const where = Prisma.join(filters, ' AND ');
    const [page, [{ total }]] = await Promise.all([
      this.prisma.$queryRaw<
        { variantId: string; opening: bigint; closing: bigint }[]
      >`
        SELECT m."variantId",
               SUM(CASE WHEN m."createdAt" < ${utc(from)} THEN m."quantity" ELSE 0 END)::bigint AS "opening",
               SUM(m."quantity")::bigint AS "closing"
        FROM "stock_movements" m
        JOIN "product_variants" v ON v."id" = m."variantId"
        JOIN "products" p ON p."id" = v."productId"
        WHERE ${where}
        GROUP BY m."variantId", p."name", v."sortOrder"
        ORDER BY p."name", v."sortOrder", m."variantId"
        LIMIT ${query.limit} OFFSET ${query.skip}`,
      this.prisma.$queryRaw<{ total: bigint }[]>`
        SELECT COUNT(DISTINCT m."variantId")::bigint AS "total"
        FROM "stock_movements" m
        JOIN "product_variants" v ON v."id" = m."variantId"
        JOIN "products" p ON p."id" = v."productId"
        WHERE ${where}`,
    ]);
    const variantIds = page.map((row) => row.variantId);
    const [variants, moved] = await Promise.all([
      this.prisma.productVariant.findMany({
        where: { id: { in: variantIds } },
        select: stockVariantSelect,
      }),
      this.prisma.stockMovement.groupBy({
        by: ['variantId', 'reason'],
        where: {
          variantId: { in: variantIds },
          ...(ids && { branchId: { in: ids } }),
          createdAt: { gte: from, lte: to },
        },
        _sum: { quantity: true },
      }),
    ]);
    const byId = new Map(variants.map((v) => [v.id, v]));
    return createPaginatedResult(
      page.map((row) => {
        const byReason = Object.fromEntries(
          REASONS.map((r) => [r, 0]),
        ) as Record<StockReason, number>;
        for (const sum of moved) {
          if (sum.variantId === row.variantId) {
            byReason[sum.reason] = sum._sum.quantity ?? 0;
          }
        }
        return {
          variant: toStockVariant(byId.get(row.variantId)!),
          openingBalance: Number(row.opening),
          byReason,
          closingBalance: Number(row.closing),
        };
      }),
      Number(total),
      query.page,
      query.limit,
    );
  }

  async movements(
    user: AuthenticatedUser,
    scope: BranchScope,
    query: MovementListQueryDto,
  ): Promise<PaginatedResult<MovementDto>> {
    const where: Prisma.StockMovementWhereInput = {
      ...this.branchWhere(scope, query.branchId),
      variantId: query.variantId,
      ...(query.productId && { variant: { productId: query.productId } }),
      serialUnitId: query.serialUnitId,
      reason: query.reason,
      sourceType: query.sourceType,
      sourceId: query.sourceId,
      createdAt: {
        gte: query.from ? new Date(query.from) : undefined,
        lte: query.to ? new Date(query.to) : undefined,
      },
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        include: {
          branch: { select: branchRefSelect },
          variant: { select: stockVariantSelect },
          serialUnit: { select: { id: true, serial: true } },
          createdBy: { select: userRefSelect },
        },
        orderBy: { seq: order },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.stockMovement.count({ where }),
    ]);
    const numbers = await this.sourceNumbers(rows);
    const costs = this.support.costsVisible(user);
    return createPaginatedResult(
      rows.map((row) => ({
        id: row.id,
        branch: row.branch,
        variant: toStockVariant(row.variant),
        quantity: row.quantity,
        balance: row.balance,
        value: costs ? costText(row.value) : null,
        reason: row.reason,
        sourceType: row.sourceType,
        sourceId: row.sourceId,
        sourceLineId: row.sourceLineId,
        sourceNumber: numbers.get(row.sourceId) ?? null,
        serialUnit: row.serialUnit,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
      })),
      total,
      query.page,
      query.limit,
    );
  }

  async verify(): Promise<StockCheckDto> {
    const { levels, serials } = await checkStock(this.prisma);
    const rows = [...levels, ...serials];
    const [branches, variants] = rows.length
      ? await Promise.all([
          this.prisma.branch.findMany({
            where: { id: { in: [...new Set(rows.map((r) => r.branchId))] } },
            select: branchRefSelect,
          }),
          this.prisma.productVariant.findMany({
            where: { id: { in: [...new Set(rows.map((r) => r.variantId))] } },
            select: stockVariantSelect,
          }),
        ])
      : [[], []];
    const branchById = new Map(branches.map((b) => [b.id, b]));
    const variantById = new Map(variants.map((v) => [v.id, toStockVariant(v)]));
    const named = <T extends { branchId: string; variantId: string }>(
      row: T,
    ) => ({
      ...row,
      branch: branchById.get(row.branchId) ?? null,
      variant: variantById.get(row.variantId) ?? null,
    });
    return {
      ok: rows.length === 0,
      levels: levels.map(named),
      serials: serials.map(named),
      checkedAt: new Date(),
    };
  }

  /** Document numbers of the movements' sources (later steps add theirs). */
  private async sourceNumbers(
    rows: { sourceType: string; sourceId: string }[],
  ): Promise<Map<string, string>> {
    const ids = (type: string) => [
      ...new Set(
        rows.filter((r) => r.sourceType === type).map((r) => r.sourceId),
      ),
    ];
    const [transfers, adjustments, purchases, returns, sales, saleReturns] =
      await Promise.all([
        this.prisma.stockTransfer.findMany({
          where: { id: { in: ids(TRANSFER_SOURCE) } },
          select: { id: true, number: true },
        }),
        this.prisma.stockAdjustment.findMany({
          where: { id: { in: ids(ADJUSTMENT_SOURCE) } },
          select: { id: true, number: true },
        }),
        this.prisma.purchase.findMany({
          where: { id: { in: ids('PURCHASE') } },
          select: { id: true, number: true },
        }),
        this.prisma.purchaseReturn.findMany({
          where: { id: { in: ids('PURCHASE_RETURN') } },
          select: { id: true, number: true },
        }),
        this.prisma.sale.findMany({
          where: { id: { in: ids('SALE') } },
          select: { id: true, number: true },
        }),
        this.prisma.saleReturn.findMany({
          where: { id: { in: ids('SALE_RETURN') } },
          select: { id: true, number: true },
        }),
      ]);
    return new Map(
      [
        ...transfers,
        ...adjustments,
        ...purchases,
        ...returns,
        ...sales,
        ...saleReturns,
      ].map((d) => [d.id, d.number]),
    );
  }

  /** The branch asked for (if allowed), else the scope's. */
  private branchWhere(
    scope: BranchScope,
    branchId: string | undefined,
  ): { branchId?: string | { in: string[] } } {
    if (branchId) {
      if (!scope.canAccess(branchId)) {
        throw new ForbiddenException('You do not work in this branch.');
      }
      return { branchId };
    }
    return scope.where();
  }

  /** The branches to count, or null for every branch. */
  private branchIds(
    scope: BranchScope,
    branchId: string | undefined,
  ): string[] | null {
    const where = this.branchWhere(scope, branchId).branchId;
    if (where === undefined) return null;
    return typeof where === 'string' ? [where] : where.in;
  }
}
