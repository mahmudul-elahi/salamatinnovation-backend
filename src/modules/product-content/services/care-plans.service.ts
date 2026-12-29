import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { PublicImagesService } from '../../../infrastructure/images/public-images.service.js';
import { imageChange, replaceImage } from '../../catalog/catalog-images.js';
import { isInUse, isUniqueViolation } from '../../catalog/prisma-errors.js';
import type {
  CarePlanDto,
  CarePlanListQueryDto,
  CreateCarePlanDto,
  UpdateCarePlanDto,
} from '../dto/care-plan.dto.js';
import { ProductContentSupport } from '../product-content.shared.js';

const include = {
  _count: { select: { products: true } },
} satisfies Prisma.CarePlanInclude;

const IMAGE = { field: 'imageFileId', label: 'Image', maxEdge: 480 } as const;

type Row = Prisma.CarePlanGetPayload<{ include: typeof include }>;

/**
 * Care packages sold with products, priced as a percentage of the item
 * (Laravel cares), and the plans each product offers (product_cares).
 */
@Injectable()
export class CarePlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly support: ProductContentSupport,
    private readonly images: PublicImagesService,
  ) {}

  async list(
    query: CarePlanListQueryDto,
  ): Promise<PaginatedResult<CarePlanDto>> {
    const search = query.search?.trim();
    const where: Prisma.CarePlanWhereInput = {
      isActive: query.isActive,
      ...(search && { name: { contains: search, mode: 'insensitive' } }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.carePlan.findMany({
        where,
        include,
        orderBy: { name: query.sortOrder === 'desc' ? 'desc' : 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.carePlan.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => this.toDto(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<CarePlanDto> {
    return this.toDto(await this.load(id));
  }

  async create(dto: CreateCarePlanDto): Promise<CarePlanDto> {
    checkPercent(dto.percent);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.carePlan.create({
          data: {
            name: dto.name,
            percent: dto.percent,
            description: dto.description ?? null,
            isActive: dto.isActive ?? true,
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.CarePlan,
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

  async update(id: string, dto: UpdateCarePlanDto): Promise<CarePlanDto> {
    const current = await this.load(id);
    if (dto.percent !== undefined) checkPercent(dto.percent);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const updated = await tx.carePlan.update({
          where: { id },
          data: {
            name: dto.name,
            percent: dto.percent,
            description: dto.description,
            isActive: dto.isActive,
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.CarePlan,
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

  /** Products stop offering it; refused once sales use it (step 18). */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.carePlan.delete({ where: { id } });
        await this.audit.record(
          {
            entityType: AuditEntity.CarePlan,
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
          'Sales use this care plan; hide it instead (isActive: false).',
        );
      }
      throw err;
    }
    await this.images.delete(current.imageFileId);
  }

  /** Sets the picture, or removes it (null). */
  async setImage(id: string, buffer: Buffer | null): Promise<CarePlanDto> {
    const current = await this.load(id);
    const row = await replaceImage(
      this.images,
      IMAGE,
      buffer,
      current.imageFileId,
      (imageFileId) =>
        this.prisma.$transaction(async (tx) => {
          const updated = await tx.carePlan.update({
            where: { id },
            data: { imageFileId },
            include,
          });
          await this.audit.record(
            {
              entityType: AuditEntity.CarePlan,
              entityId: id,
              entityLabel: updated.name,
              action: AuditAction.UPDATED,
              ...imageChange(IMAGE.label, current.imageFileId, imageFileId),
            },
            tx,
          );
          return updated;
        }),
    );
    return this.toDto(row);
  }

  async forProduct(productId: string): Promise<CarePlanDto[]> {
    await this.support.product(productId);
    return this.productPlans(productId);
  }

  /** Replaces the plans a product offers (Laravel products/{id}/care). */
  async setForProduct(
    productId: string,
    carePlanIds: string[],
  ): Promise<CarePlanDto[]> {
    const product = await this.support.product(productId);
    const found = await this.prisma.carePlan.findMany({
      where: { id: { in: carePlanIds } },
      select: { id: true },
    });
    const known = new Set(found.map((p) => p.id));
    const unknown = carePlanIds.find((id) => !known.has(id));
    if (unknown) {
      throw new BadRequestException(`Care plan ${unknown} not found.`);
    }
    await this.prisma.$transaction(async (tx) => {
      const before = await planNames(tx, productId);
      await tx.productCarePlan.deleteMany({ where: { productId } });
      await tx.productCarePlan.createMany({
        data: carePlanIds.map((carePlanId, index) => ({
          productId,
          carePlanId,
          sortOrder: index + 1,
        })),
      });
      await this.support.recordChange(
        tx,
        product,
        { carePlans: before },
        { carePlans: await planNames(tx, productId) },
      );
    });
    this.support.changed(productId);
    return this.productPlans(productId);
  }

  private async productPlans(productId: string): Promise<CarePlanDto[]> {
    const links = await this.prisma.productCarePlan.findMany({
      where: { productId },
      include: { carePlan: { include } },
      orderBy: { sortOrder: 'asc' },
    });
    return links.map((link) => this.toDto(link.carePlan));
  }

  private toDto(row: Row): CarePlanDto {
    return {
      id: row.id,
      name: row.name,
      percent: moneyText(row.percent)!,
      description: row.description,
      imageUrl: this.images.url(row.imageFileId),
      isActive: row.isActive,
      productCount: row._count.products,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.carePlan.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Care plan not found.');
    return row;
  }

  private async unique<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          'A care plan with this name already exists.',
        );
      }
      throw err;
    }
  }
}

/** Laravel took 1 to 100. */
function checkPercent(percent: string): void {
  if (new Decimal(percent).lt(1)) {
    throw new BadRequestException('percent must be from 1 to 100.');
  }
}

async function planNames(
  tx: Prisma.TransactionClient,
  productId: string,
): Promise<string[]> {
  const links = await tx.productCarePlan.findMany({
    where: { productId },
    include: { carePlan: { select: { name: true } } },
    orderBy: { sortOrder: 'asc' },
  });
  return links.map((link) => link.carePlan.name);
}

function snapshot(row: Row): AuditSnapshot {
  return {
    name: row.name,
    percent: `${moneyText(row.percent)}%`,
    description: row.description,
    isActive: row.isActive ? 'Yes' : 'No',
  };
}
