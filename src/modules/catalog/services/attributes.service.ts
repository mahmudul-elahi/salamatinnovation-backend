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
import type {
  AttributeDto,
  AttributeListQueryDto,
  AttributeValueInputDto,
  CreateAttributeDto,
  UpdateAttributeDto,
} from '../dto/attribute.dto.js';
import { PublicImagesService } from '../../../infrastructure/images/public-images.service.js';
import { imageChange, replaceImage } from '../catalog-images.js';
import { isInUse, isUniqueViolation } from '../prisma-errors.js';
import { refreshVariantNames } from '../variant-names.js';

const include = {
  values: {
    orderBy: [{ sortOrder: 'asc' }, { value: 'asc' }],
    include: {
      _count: { select: { variants: true, images: true, videos: true } },
    },
  },
  _count: { select: { products: true } },
} satisfies Prisma.AttributeInclude;

type Row = Prisma.AttributeGetPayload<{ include: typeof include }>;

/** "Color" and "Colour" are colour attributes unless told otherwise. */
const looksLikeColor = (name: string) => /^colou?rs?$/i.test(name.trim());

/** Colour, storage, RAM…: what a product's variants differ by. */
@Injectable()
export class AttributesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
  ) {}

  async list(
    query: AttributeListQueryDto,
  ): Promise<PaginatedResult<AttributeDto>> {
    const search = query.search?.trim();
    const where: Prisma.AttributeWhereInput = {
      isActive: query.isActive,
      isColor: query.isColor,
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          {
            values: {
              some: { value: { contains: search, mode: 'insensitive' } },
            },
          },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.attribute.findMany({
        where,
        include,
        orderBy: { name: query.sortOrder === 'desc' ? 'desc' : 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.attribute.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => this.toDto(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<AttributeDto> {
    return this.toDto(await this.load(id));
  }

  async create(dto: CreateAttributeDto): Promise<AttributeDto> {
    checkValues(dto.values);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.attribute.create({
          data: {
            name: dto.name,
            isColor: dto.isColor ?? looksLikeColor(dto.name),
            isActive: dto.isActive ?? true,
            values: {
              create: dto.values.map((value, index) => ({
                value: value.value,
                colorHex: value.colorHex ?? null,
                sortOrder: index + 1,
              })),
            },
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Attribute,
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
    return this.toDto(row);
  }

  /**
   * Edits the attribute; `values` replaces the list. Values are matched by
   * ID, else by their text; renaming one renames the variants that have it.
   */
  async update(id: string, dto: UpdateAttributeDto): Promise<AttributeDto> {
    const current = await this.load(id);
    if (dto.values) checkValues(dto.values);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        if (dto.values) await this.syncValues(tx, current, dto.values);
        const updated = await tx.attribute.update({
          where: { id },
          data: {
            name: dto.name,
            isColor: dto.isColor,
            isActive: dto.isActive,
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Attribute,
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
    return this.toDto(row);
  }

  /** Only while no product uses it. */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    if (current._count.products > 0) {
      throw new ConflictException(
        `${current._count.products} products use this attribute; hide it instead (isActive: false).`,
      );
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.attribute.delete({ where: { id } });
        await this.audit.record(
          {
            entityType: AuditEntity.Attribute,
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
          'Variants or product images use values of this attribute; hide it instead (isActive: false).',
        );
      }
      throw err;
    }
  }

  /** Sets the picture of a value, or removes it (null). */
  async setValueImage(
    id: string,
    valueId: string,
    buffer: Buffer | null,
  ): Promise<AttributeDto> {
    const current = await this.load(id);
    const value = current.values.find((v) => v.id === valueId);
    if (!value) throw new NotFoundException('Attribute value not found.');
    const label = `${value.value} image`;
    await replaceImage(
      this.images,
      { field: 'imageFileId', label: 'Value image', maxEdge: 480 },
      buffer,
      value.imageFileId,
      (imageFileId) =>
        this.prisma.$transaction(async (tx) => {
          await tx.attributeValue.update({
            where: { id: valueId },
            data: { imageFileId },
          });
          await this.audit.record(
            {
              entityType: AuditEntity.Attribute,
              entityId: id,
              entityLabel: current.name,
              action: AuditAction.UPDATED,
              ...imageChange(label, value.imageFileId, imageFileId),
            },
            tx,
          );
        }),
    );
    return this.findById(id);
  }

  private toDto(row: Row): AttributeDto {
    return {
      id: row.id,
      name: row.name,
      isColor: row.isColor,
      isActive: row.isActive,
      values: row.values.map((v) => ({
        id: v.id,
        value: v.value,
        colorHex: v.colorHex,
        imageUrl: this.images.url(v.imageFileId),
        sortOrder: v.sortOrder,
        variantCount: v._count.variants,
      })),
      productCount: row._count.products,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async syncValues(
    tx: Prisma.TransactionClient,
    current: Row,
    inputs: AttributeValueInputDto[],
  ): Promise<void> {
    const byId = new Map(current.values.map((v) => [v.id, v]));
    const byText = new Map(current.values.map((v) => [v.value, v]));
    // Values named by ID are taken first; a row without an ID only matches,
    // by its text, a value no other row took.
    const kept = new Set<string>();
    for (const input of inputs) {
      if (!input.id) continue;
      if (!byId.has(input.id)) {
        throw new BadRequestException(
          `Value ${input.id} is not a value of this attribute.`,
        );
      }
      kept.add(input.id);
    }
    const matched = inputs.map((input) => {
      if (input.id) return { input, existing: byId.get(input.id) };
      const candidate = byText.get(input.value);
      const existing =
        candidate && !kept.has(candidate.id) ? candidate : undefined;
      if (existing) kept.add(existing.id);
      return { input, existing };
    });
    const removed = current.values.filter((v) => !kept.has(v.id));
    const used = removed.filter(
      (v) => v._count.variants + v._count.images + v._count.videos > 0,
    );
    if (used.length > 0) {
      throw new ConflictException(
        `Variants or product images use ${used.map((v) => `"${v.value}"`).join(', ')}; keep these values.`,
      );
    }
    if (removed.length > 0) {
      await tx.attributeValue.deleteMany({
        where: { id: { in: removed.map((v) => v.id) } },
      });
    }
    // Free the texts first, so two values can swap names.
    for (const { existing } of matched) {
      if (existing) {
        await tx.attributeValue.update({
          where: { id: existing.id },
          data: { value: `~${existing.id}` },
        });
      }
    }
    const renamed: string[] = [];
    for (const [index, { input, existing }] of matched.entries()) {
      const data = {
        value: input.value,
        colorHex: input.colorHex ?? null,
        sortOrder: index + 1,
      };
      if (existing) {
        await tx.attributeValue.update({ where: { id: existing.id }, data });
        if (existing.value !== input.value) renamed.push(existing.id);
      } else {
        await tx.attributeValue.create({
          data: { ...data, attributeId: current.id },
        });
      }
    }
    if (renamed.length > 0) {
      const variants = await tx.variantAttributeValue.findMany({
        where: { attributeValueId: { in: renamed } },
        select: { variantId: true },
      });
      await refreshVariantNames(
        tx,
        variants.map((v) => v.variantId),
      );
    }
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.attribute.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Attribute not found.');
    return row;
  }

  private async unique<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          'An attribute with this name already exists.',
        );
      }
      throw err;
    }
  }
}

/** Each value once (case aside) and each ID once. */
function checkValues(values: AttributeValueInputDto[]): void {
  const texts = new Set<string>();
  const ids = new Set<string>();
  for (const value of values) {
    const key = value.value.toLowerCase();
    if (texts.has(key)) {
      throw new BadRequestException(`"${value.value}" is listed twice.`);
    }
    texts.add(key);
    if (value.id) {
      if (ids.has(value.id)) {
        throw new BadRequestException(`Value ${value.id} is listed twice.`);
      }
      ids.add(value.id);
    }
  }
}

function snapshot(row: Row): AuditSnapshot {
  return {
    name: row.name,
    isColor: row.isColor ? 'Yes' : 'No',
    isActive: row.isActive ? 'Yes' : 'No',
    values: row.values.map((v) =>
      v.colorHex ? `${v.value} (${v.colorHex})` : v.value,
    ),
  };
}
