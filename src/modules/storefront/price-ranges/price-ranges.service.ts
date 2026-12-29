import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, Prisma, type PriceRange } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import type { AuditSnapshot } from '../../audit/audit.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { Catalogue } from '../catalogue/catalogue.service.js';
import type {
  CreatePriceRangeDto,
  PriceRangeDto,
  PriceRangeQueryDto,
  ShopPriceRangeDto,
  UpdatePriceRangeDto,
} from './price-range.dto.js';

const ORDER = [
  { sortOrder: 'asc' },
  { minPrice: 'asc' },
] satisfies Prisma.PriceRangeOrderByWithRelationInput[];

/**
 * The price filter chips of the storefronts (shared by every store). They are
 * only filters, so they may overlap; each shows how many products it holds.
 */
@Injectable()
export class PriceRangesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly catalogue: Catalogue,
  ) {}

  async list(query: PriceRangeQueryDto): Promise<PriceRangeDto[]> {
    const rows = await this.prisma.priceRange.findMany({
      where: { isActive: query.isActive },
      orderBy: ORDER,
      take: query.limit,
    });
    return this.withCounts(rows);
  }

  /** The active ranges, for the storefront. */
  async shop(): Promise<ShopPriceRangeDto[]> {
    const rows = await this.prisma.priceRange.findMany({
      where: { isActive: true },
      orderBy: ORDER,
    });
    return (await this.withCounts(rows)).map(
      ({ id, label, minPrice, maxPrice, productCount }) => ({
        id,
        label,
        minPrice,
        maxPrice,
        productCount,
      }),
    );
  }

  async get(id: string): Promise<PriceRangeDto> {
    const [dto] = await this.withCounts([await this.load(id)]);
    return dto!;
  }

  async create(dto: CreatePriceRangeDto): Promise<PriceRangeDto> {
    const data = {
      label: dto.label,
      minPrice: dto.minPrice,
      maxPrice: dto.maxPrice ?? null,
      isActive: dto.isActive ?? true,
      sortOrder: dto.sortOrder ?? 0,
    };
    const row = await this.prisma.$transaction(async (tx) => {
      this.checkBounds(data);
      const created = await tx.priceRange.create({ data });
      await this.audit.record(
        {
          entityType: AuditEntity.PriceRange,
          entityId: created.id,
          entityLabel: created.label,
          action: AuditAction.CREATED,
          after: snapshot(created),
        },
        tx,
      );
      return created;
    });
    return this.get(row.id);
  }

  async update(id: string, dto: UpdatePriceRangeDto): Promise<PriceRangeDto> {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      const next = {
        minPrice: dto.minPrice ?? current.minPrice.toString(),
        maxPrice:
          dto.maxPrice === undefined
            ? (current.maxPrice?.toString() ?? null)
            : dto.maxPrice,
      };
      this.checkBounds(next);
      const updated = await tx.priceRange.update({
        where: { id },
        data: {
          label: dto.label,
          minPrice: dto.minPrice,
          maxPrice: dto.maxPrice,
          isActive: dto.isActive,
          sortOrder: dto.sortOrder,
        },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.PriceRange,
          entityId: id,
          entityLabel: updated.label,
          action: AuditAction.UPDATED,
          before: snapshot(current),
          after: snapshot(updated),
        },
        tx,
      );
    });
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      await tx.priceRange.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.PriceRange,
          entityId: id,
          entityLabel: current.label,
          action: AuditAction.DELETED,
          before: snapshot(current),
        },
        tx,
      );
    });
  }

  // ----------------------------------------------------------------- helpers

  private checkBounds(range: {
    minPrice: string;
    maxPrice: string | null;
  }): void {
    if (
      range.maxPrice !== null &&
      new Decimal(range.maxPrice).lte(range.minPrice)
    ) {
      throw new BadRequestException('maxPrice must be above minPrice.');
    }
  }

  private async load(
    id: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<PriceRange> {
    const row = await db.priceRange.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('No price range with this ID.');
    return row;
  }

  private async withCounts(rows: PriceRange[]): Promise<PriceRangeDto[]> {
    const counts = await this.catalogue.priceCounts(
      rows.map((row) => ({
        min: Number(row.minPrice),
        max: row.maxPrice === null ? null : Number(row.maxPrice),
      })),
    );
    return rows.map((row, i) => ({
      id: row.id,
      label: row.label,
      minPrice: moneyText(row.minPrice)!,
      maxPrice: moneyText(row.maxPrice),
      isActive: row.isActive,
      sortOrder: row.sortOrder,
      productCount: counts[i]!,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  }
}

const snapshot = (row: PriceRange): AuditSnapshot => ({
  label: row.label,
  minPrice: moneyText(row.minPrice),
  maxPrice: moneyText(row.maxPrice),
  isActive: row.isActive,
  sortOrder: row.sortOrder,
});
