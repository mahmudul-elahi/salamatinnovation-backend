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
 * The price filter chips of the storefronts (shared by every store). Ranges
 * may touch but not overlap; each shows how many products it holds now.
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
    const row = await this.inTransaction(async (tx) => {
      await this.checkBounds(tx, data, null);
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
    await this.inTransaction(async (tx) => {
      const current = await this.load(id, tx);
      const next = {
        minPrice: dto.minPrice ?? current.minPrice.toString(),
        maxPrice:
          dto.maxPrice === undefined
            ? (current.maxPrice?.toString() ?? null)
            : dto.maxPrice,
      };
      await this.checkBounds(tx, next, id);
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
    await this.inTransaction(async (tx) => {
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

  /**
   * Serializable, so two saves at once cannot both pass the overlap check;
   * the loser is retried once and then sees the winner's range.
   */
  private async inTransaction<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(work, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (err) {
        const conflict =
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2034';
        if (!conflict || attempt >= 2) throw err;
      }
    }
  }

  /** The maximum is above the minimum, and no other range overlaps. */
  private async checkBounds(
    tx: Prisma.TransactionClient,
    range: { minPrice: string; maxPrice: string | null },
    ownId: string | null,
  ): Promise<void> {
    const min = new Decimal(range.minPrice);
    const max = range.maxPrice === null ? null : new Decimal(range.maxPrice);
    if (max && max.lte(min)) {
      throw new BadRequestException('maxPrice must be above minPrice.');
    }
    const others = await tx.priceRange.findMany({
      where: ownId ? { id: { not: ownId } } : {},
      select: { label: true, minPrice: true, maxPrice: true },
    });
    const clash = others.find((other) => {
      const otherMin = new Decimal(other.minPrice.toString());
      const otherMax =
        other.maxPrice === null ? null : new Decimal(other.maxPrice.toString());
      // Touching ends (one's max is the other's min) are allowed.
      const startsBeforeOtherEnds = otherMax === null || min.lt(otherMax);
      const endsAfterOtherStarts = max === null || max.gt(otherMin);
      return startsBeforeOtherEnds && endsAfterOtherStarts;
    });
    if (clash) {
      throw new BadRequestException(
        `The range overlaps "${clash.label}" (${moneyText(clash.minPrice)}–${moneyText(clash.maxPrice) ?? 'and above'}).`,
      );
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
