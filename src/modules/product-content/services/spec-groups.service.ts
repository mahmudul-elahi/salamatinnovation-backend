import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { isInUse, isUniqueViolation } from '../../catalog/prisma-errors.js';
import type {
  CreateSpecGroupDto,
  SpecGroupDto,
  SpecGroupListQueryDto,
  SpecItemInputDto,
  UpdateSpecGroupDto,
} from '../dto/spec-group.dto.js';

/** One name per level: the parent (empty for a group) and the name, case aside. */
export const specKey = (parentId: string | null, name: string) =>
  `${parentId ?? ''}|${name.trim().toLowerCase()}`;

const include = {
  items: {
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { itemSpecs: true } } },
  },
  _count: { select: { specs: true } },
} satisfies Prisma.SpecGroupInclude;

type Row = Prisma.SpecGroupGetPayload<{ include: typeof include }>;

/**
 * Specification headings: groups ("Display") with their items ("Size",
 * "Resolution"), two levels deep (Laravel specification_groups).
 */
@Injectable()
export class SpecGroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: SpecGroupListQueryDto,
  ): Promise<PaginatedResult<SpecGroupDto>> {
    const search = query.search?.trim();
    const where: Prisma.SpecGroupWhereInput = {
      parentId: null,
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          {
            items: {
              some: { name: { contains: search, mode: 'insensitive' } },
            },
          },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.specGroup.findMany({
        where,
        include,
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.specGroup.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<SpecGroupDto> {
    return toDto(await this.load(id));
  }

  async create(dto: CreateSpecGroupDto): Promise<SpecGroupDto> {
    const items = dto.items ?? [];
    checkItems(items);
    if (items.some((item) => item.id)) {
      throw new BadRequestException('New items have no ID.');
    }
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const last = await tx.specGroup.aggregate({
          where: { parentId: null },
          _max: { sortOrder: true },
        });
        const group = await tx.specGroup.create({
          data: {
            name: dto.name,
            uniqueKey: specKey(null, dto.name),
            sortOrder: (last._max.sortOrder ?? 0) + 1,
          },
        });
        await tx.specGroup.createMany({
          data: items.map((item, index) => ({
            parentId: group.id,
            name: item.name,
            uniqueKey: specKey(group.id, item.name),
            sortOrder: index + 1,
          })),
        });
        const created = await tx.specGroup.findUniqueOrThrow({
          where: { id: group.id },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.SpecGroup,
            entityId: created.id,
            entityLabel: created.name,
            action: AuditAction.CREATED,
            after: snapshot(created),
          },
          tx,
        );
        return created;
      }),
    );
    return toDto(row);
  }

  async update(id: string, dto: UpdateSpecGroupDto): Promise<SpecGroupDto> {
    const current = await this.load(id);
    if (dto.items) checkItems(dto.items);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        if (dto.name !== undefined) {
          await tx.specGroup.update({
            where: { id },
            data: { name: dto.name, uniqueKey: specKey(null, dto.name) },
          });
        }
        if (dto.items) await syncItems(tx, current, dto.items);
        const updated = await tx.specGroup.findUniqueOrThrow({
          where: { id },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.SpecGroup,
            entityId: id,
            entityLabel: updated.name,
            action: AuditAction.UPDATED,
            before: snapshot(current),
            after: snapshot(updated),
          },
          tx,
        );
        return updated;
      }),
    );
    return toDto(row);
  }

  async reorder(ids: string[]): Promise<void> {
    const groups = await this.prisma.specGroup.findMany({
      where: { parentId: null },
      select: { id: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    const known = new Set(groups.map((g) => g.id));
    const unknown = ids.find((id) => !known.has(id));
    if (unknown) {
      throw new BadRequestException(`${unknown} is not a specification group.`);
    }
    const listed = new Set(ids);
    const order = [
      ...ids,
      ...groups.map((g) => g.id).filter((id) => !listed.has(id)),
    ];
    await this.prisma.$transaction(
      order.map((groupId, index) =>
        this.prisma.specGroup.update({
          where: { id: groupId },
          data: { sortOrder: index + 1 },
        }),
      ),
    );
  }

  /** A group with its items, while no product specification uses them. */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    const used =
      current._count.specs +
      current.items.reduce((sum, item) => sum + item._count.itemSpecs, 0);
    if (used > 0) {
      throw new ConflictException(
        `${used} product specification rows use this group; change them first.`,
      );
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.specGroup.delete({ where: { id } });
        await this.audit.record(
          {
            entityType: AuditEntity.SpecGroup,
            entityId: id,
            entityLabel: current.name,
            action: AuditAction.DELETED,
            before: snapshot(current),
          },
          tx,
        );
      });
    } catch (err) {
      if (isInUse(err)) {
        throw new ConflictException(
          'Product specifications use this group; change them first.',
        );
      }
      throw err;
    }
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.specGroup.findFirst({
      where: { id, parentId: null },
      include,
    });
    if (!row) throw new NotFoundException('Specification group not found.');
    return row;
  }

  private async unique<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          'A specification group with this name already exists.',
        );
      }
      throw err;
    }
  }
}

/** Each name once (case aside) and each ID once. */
function checkItems(items: SpecItemInputDto[]): void {
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const item of items) {
    const key = item.name.toLowerCase();
    if (names.has(key)) {
      throw new BadRequestException(`"${item.name}" is listed twice.`);
    }
    names.add(key);
    if (item.id) {
      if (ids.has(item.id)) {
        throw new BadRequestException(`Item ${item.id} is listed twice.`);
      }
      ids.add(item.id);
    }
  }
}

/**
 * Replaces a group's items: rows with an ID keep that item, rows without
 * one take an unclaimed item of the same name (case aside), others are new;
 * items left out are deleted unless a product specification uses them.
 */
async function syncItems(
  tx: Prisma.TransactionClient,
  current: Row,
  inputs: SpecItemInputDto[],
): Promise<void> {
  const byId = new Map(current.items.map((item) => [item.id, item]));
  const kept = new Set<string>();
  for (const input of inputs) {
    if (!input.id) continue;
    if (!byId.has(input.id)) {
      throw new BadRequestException(
        `Item ${input.id} is not an item of this group.`,
      );
    }
    kept.add(input.id);
  }
  const matched = inputs.map((input) => {
    if (input.id) return { input, existing: byId.get(input.id) };
    const existing = current.items.find(
      (item) =>
        !kept.has(item.id) &&
        item.name.toLowerCase() === input.name.toLowerCase(),
    );
    if (existing) kept.add(existing.id);
    return { input, existing };
  });
  const removed = current.items.filter((item) => !kept.has(item.id));
  const used = removed.filter((item) => item._count.itemSpecs > 0);
  if (used.length > 0) {
    throw new ConflictException(
      `Product specifications use ${used.map((i) => `"${i.name}"`).join(', ')}; keep these items.`,
    );
  }
  if (removed.length > 0) {
    await tx.specGroup.deleteMany({
      where: { id: { in: removed.map((item) => item.id) } },
    });
  }
  // Free the names first, so two items can swap them.
  for (const { existing } of matched) {
    if (existing) {
      await tx.specGroup.update({
        where: { id: existing.id },
        data: { uniqueKey: `~${existing.id}` },
      });
    }
  }
  for (const [index, { input, existing }] of matched.entries()) {
    const data = {
      name: input.name,
      uniqueKey: specKey(current.id, input.name),
      sortOrder: index + 1,
    };
    if (existing) {
      await tx.specGroup.update({ where: { id: existing.id }, data });
    } else {
      await tx.specGroup.create({ data: { ...data, parentId: current.id } });
    }
  }
}

function toDto(row: Row): SpecGroupDto {
  return {
    id: row.id,
    name: row.name,
    sortOrder: row.sortOrder,
    items: row.items.map((item) => ({
      id: item.id,
      name: item.name,
      sortOrder: item.sortOrder,
      specCount: item._count.itemSpecs,
    })),
    specCount: row._count.specs,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: Row): AuditSnapshot {
  return { name: row.name, items: row.items.map((item) => item.name) };
}
