import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import type {
  CreateWarrantyTextDto,
  UpdateWarrantyTextDto,
  WarrantyTextDto,
  WarrantyTextListQueryDto,
} from '../dto/warranty-text.dto.js';
import { ProductContentSupport } from '../product-content.shared.js';

const include = {
  _count: { select: { products: { where: { deletedAt: null } } } },
} satisfies Prisma.WarrantyTextInclude;

type Row = Prisma.WarrantyTextGetPayload<{ include: typeof include }>;

/** Warranty texts many products share: one edit changes them all. */
@Injectable()
export class WarrantyTextsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly support: ProductContentSupport,
  ) {}

  async list(
    query: WarrantyTextListQueryDto,
  ): Promise<PaginatedResult<WarrantyTextDto>> {
    const search = query.search?.trim();
    const where: Prisma.WarrantyTextWhereInput = {
      isActive: query.isActive,
      ...(search && { text: { contains: search, mode: 'insensitive' } }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.warrantyText.findMany({
        where,
        include,
        orderBy: [{ createdAt: order }, { id: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.warrantyText.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<WarrantyTextDto> {
    return toDto(await this.load(id));
  }

  async create(dto: CreateWarrantyTextDto): Promise<WarrantyTextDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.warrantyText.create({ data: dto, include });
      await this.record(tx, AuditAction.CREATED, null, created);
      return created;
    });
    return toDto(row);
  }

  async update(
    id: string,
    dto: UpdateWarrantyTextDto,
  ): Promise<WarrantyTextDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      const updated = await tx.warrantyText.update({
        where: { id },
        data: { text: dto.text, isActive: dto.isActive },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, current, updated);
      return updated;
    });
    // The website's pages of these products show the old text.
    const products = await this.prisma.product.findMany({
      where: { warrantyTextId: id, deletedAt: null },
      select: { id: true },
    });
    for (const product of products) this.support.changed(product.id);
    return toDto(row);
  }

  /** Only while no product shows it; deleted products let go of it. */
  async remove(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // No product picks it meanwhile.
      await tx.$queryRaw`SELECT id FROM warranty_texts WHERE id = ${id} FOR UPDATE`;
      const current = await this.load(id, tx);
      const used = current._count.products;
      if (used > 0) {
        throw new ConflictException(
          `${used} ${used === 1 ? 'product uses' : 'products use'} this text; give them another one first.`,
        );
      }
      await tx.product.updateMany({
        where: { warrantyTextId: id },
        data: { warrantyTextId: null },
      });
      await tx.warrantyText.delete({ where: { id } });
      await this.record(tx, AuditAction.DELETED, current, null);
    });
  }

  private async load(
    id: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Row> {
    const row = await db.warrantyText.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException('Warranty text not found.');
    return row;
  }

  private async record(
    tx: Prisma.TransactionClient,
    action: AuditAction,
    before: Row | null,
    after: Row | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.WarrantyText,
        entityId: row.id,
        entityLabel: row.text.slice(0, 80),
        action,
        before: before && snapshot(before),
        after: after && snapshot(after),
      },
      tx,
    );
  }
}

const toDto = (row: Row): WarrantyTextDto => ({
  id: row.id,
  text: row.text,
  isActive: row.isActive,
  productCount: row._count.products,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const snapshot = (row: Row): AuditSnapshot => ({
  text: row.text,
  isActive: row.isActive ? 'Yes' : 'No',
});
