import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';
import type { AuditSnapshot } from '../../audit/audit.service.js';
import { isUniqueViolation } from '../../catalog/prisma-errors.js';
import type {
  ProductSpecDto,
  ProductSpecInputDto,
  ProductSpecRowDto,
  SaveProductSpecsDto,
} from '../dto/product-spec.dto.js';
import {
  ProductContentSupport,
  type ProductRef,
} from '../product-content.shared.js';
import { specKey } from './spec-groups.service.js';

const include = {
  group: { select: { id: true, name: true } },
  item: { select: { id: true, name: true } },
} satisfies Prisma.ProductSpecInclude;

type Row = Prisma.ProductSpecGetPayload<{ include: typeof include }>;

const orderBy = [
  { sortOrder: 'asc' },
  { createdAt: 'asc' },
] satisfies Prisma.ProductSpecOrderByWithRelationInput[];

/**
 * A product's specification table: rows of group, item and details
 * (Laravel product_specifications), edited one by one or saved in bulk,
 * e.g. after a scrape.
 */
@Injectable()
export class ProductSpecsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: ProductContentSupport,
  ) {}

  async list(productId: string): Promise<ProductSpecDto[]> {
    await this.support.product(productId);
    const rows = await this.prisma.productSpec.findMany({
      where: { productId },
      include,
      orderBy,
    });
    return rows.map(toDto);
  }

  async create(
    productId: string,
    dto: ProductSpecInputDto,
  ): Promise<ProductSpecDto> {
    const product = await this.support.product(productId);
    const row = await this.prisma.$transaction(async (tx) => {
      await checkHeading(tx, dto.groupId, dto.itemId ?? null);
      const before = await this.snapshot(tx, productId);
      const last = await tx.productSpec.aggregate({
        where: { productId },
        _max: { sortOrder: true },
      });
      const created = await tx.productSpec.create({
        data: {
          productId,
          groupId: dto.groupId,
          itemId: dto.itemId ?? null,
          details: dto.details,
          sortOrder: (last._max.sortOrder ?? 0) + 1,
        },
        include,
      });
      await this.record(tx, product, before);
      return created;
    });
    this.support.changed(productId);
    return toDto(row);
  }

  async update(
    productId: string,
    specId: string,
    dto: ProductSpecInputDto,
  ): Promise<ProductSpecDto> {
    const product = await this.support.product(productId);
    const row = await this.prisma.$transaction(async (tx) => {
      await this.spec(tx, productId, specId);
      await checkHeading(tx, dto.groupId, dto.itemId ?? null);
      const before = await this.snapshot(tx, productId);
      const updated = await tx.productSpec.update({
        where: { id: specId },
        data: {
          groupId: dto.groupId,
          itemId: dto.itemId ?? null,
          details: dto.details,
        },
        include,
      });
      await this.record(tx, product, before);
      return updated;
    });
    this.support.changed(productId);
    return toDto(row);
  }

  async remove(productId: string, specId: string): Promise<void> {
    const product = await this.support.product(productId);
    await this.prisma.$transaction(async (tx) => {
      await this.spec(tx, productId, specId);
      const before = await this.snapshot(tx, productId);
      await tx.productSpec.delete({ where: { id: specId } });
      await this.record(tx, product, before);
    });
    this.support.changed(productId);
  }

  /**
   * Saves many rows at once. Groups and items may be named instead of
   * picked: a name no group (or item of the group) has, case aside, is
   * created (Laravel firstOrCreate). Replaces the table unless `append`.
   */
  async save(
    productId: string,
    dto: SaveProductSpecsDto,
  ): Promise<ProductSpecDto[]> {
    const product = await this.support.product(productId);
    try {
      await this.prisma.$transaction(async (tx) => {
        const before = await this.snapshot(tx, productId);
        const headings = new HeadingResolver(tx);
        const resolved: {
          groupId: string;
          itemId: string | null;
          details: string;
        }[] = [];
        for (const [index, row] of dto.specs.entries()) {
          resolved.push({
            ...(await headings.resolve(row, index + 1)),
            details: row.details,
          });
        }
        let start = 0;
        if (dto.append) {
          const last = await tx.productSpec.aggregate({
            where: { productId },
            _max: { sortOrder: true },
          });
          start = last._max.sortOrder ?? 0;
        } else {
          await tx.productSpec.deleteMany({ where: { productId } });
        }
        await tx.productSpec.createMany({
          data: resolved.map((row, index) => ({
            ...row,
            productId,
            sortOrder: start + index + 1,
          })),
        });
        await this.record(tx, product, before);
      });
    } catch (err) {
      // Another save created the same group or item at the same moment.
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          'Someone else saved specifications at the same time; try again.',
        );
      }
      throw err;
    }
    this.support.changed(productId);
    return this.list(productId);
  }

  private async spec(
    tx: Prisma.TransactionClient,
    productId: string,
    specId: string,
  ): Promise<void> {
    const found = await tx.productSpec.findFirst({
      where: { id: specId, productId },
      select: { id: true },
    });
    if (!found) {
      throw new NotFoundException(
        'This product has no such specification row.',
      );
    }
  }

  private async snapshot(
    tx: Prisma.TransactionClient,
    productId: string,
  ): Promise<AuditSnapshot> {
    const rows = await tx.productSpec.findMany({
      where: { productId },
      include,
      orderBy,
    });
    return {
      specifications: rows.map(
        (r) =>
          `${r.group.name}${r.item ? ` / ${r.item.name}` : ''}: ${r.details}`,
      ),
    };
  }

  private async record(
    tx: Prisma.TransactionClient,
    product: ProductRef,
    before: AuditSnapshot,
  ): Promise<void> {
    await this.support.recordChange(
      tx,
      product,
      before,
      await this.snapshot(tx, product.id),
    );
  }
}

/** The group must be a group (not an item), and the item one of its items. */
async function checkHeading(
  tx: Prisma.TransactionClient,
  groupId: string,
  itemId: string | null,
  label = '',
): Promise<void> {
  const group = await tx.specGroup.findUnique({
    where: { id: groupId },
    select: { parentId: true },
  });
  if (!group || group.parentId !== null) {
    throw new BadRequestException(
      `${label}groupId ${groupId} is not a specification group.`,
    );
  }
  if (itemId === null) return;
  const item = await tx.specGroup.findUnique({
    where: { id: itemId },
    select: { parentId: true },
  });
  if (!item || item.parentId !== groupId) {
    throw new BadRequestException(
      `${label}itemId ${itemId} is not an item of this group.`,
    );
  }
}

/** Finds or creates the group and item of each bulk row, remembering them. */
class HeadingResolver {
  private readonly cache = new Map<string, string>();
  private nextGroupOrder: number | null = null;
  private readonly nextItemOrder = new Map<string, number>();

  constructor(private readonly tx: Prisma.TransactionClient) {}

  async resolve(
    row: ProductSpecRowDto,
    position: number,
  ): Promise<{ groupId: string; itemId: string | null }> {
    const label = `Row ${position}: `;
    let groupId: string;
    if (row.groupId) {
      groupId = row.groupId;
    } else if (row.group) {
      groupId = await this.findOrCreate(null, row.group);
    } else {
      throw new BadRequestException(`${label}groupId or group is required.`);
    }
    let itemId: string | null = null;
    if (row.itemId) {
      itemId = row.itemId;
    } else if (row.item) {
      itemId = await this.findOrCreate(groupId, row.item, label);
    }
    if (row.groupId || row.itemId) {
      await checkHeading(this.tx, groupId, itemId, label);
    }
    return { groupId, itemId };
  }

  private async findOrCreate(
    parentId: string | null,
    name: string,
    label = '',
  ): Promise<string> {
    const uniqueKey = specKey(parentId, name);
    const cached = this.cache.get(uniqueKey);
    if (cached) return cached;
    if (parentId !== null) {
      // The group may have been named by ID: it must be a group.
      await checkHeading(this.tx, parentId, null, label);
    }
    const existing = await this.tx.specGroup.findUnique({
      where: { uniqueKey },
      select: { id: true },
    });
    const id =
      existing?.id ??
      (
        await this.tx.specGroup.create({
          data: {
            parentId,
            name,
            uniqueKey,
            sortOrder: await this.nextOrder(parentId),
          },
          select: { id: true },
        })
      ).id;
    this.cache.set(uniqueKey, id);
    return id;
  }

  private async nextOrder(parentId: string | null): Promise<number> {
    if (parentId === null) {
      this.nextGroupOrder ??= await this.maxOrder(null);
      return ++this.nextGroupOrder;
    }
    const next =
      (this.nextItemOrder.get(parentId) ?? (await this.maxOrder(parentId))) + 1;
    this.nextItemOrder.set(parentId, next);
    return next;
  }

  private async maxOrder(parentId: string | null): Promise<number> {
    const last = await this.tx.specGroup.aggregate({
      where: { parentId },
      _max: { sortOrder: true },
    });
    return last._max.sortOrder ?? 0;
  }
}

function toDto(row: Row): ProductSpecDto {
  return {
    id: row.id,
    group: row.group,
    item: row.item,
    details: row.details,
    sortOrder: row.sortOrder,
  };
}
