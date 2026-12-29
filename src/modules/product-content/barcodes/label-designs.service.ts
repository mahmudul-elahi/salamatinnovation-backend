import {
  BadRequestException,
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
import { isUniqueViolation } from '../../catalog/prisma-errors.js';
import type {
  CreateLabelDesignDto,
  LabelDesignDto,
  LabelDesignQueryDto,
  LabelFieldDto,
  UpdateLabelDesignDto,
} from '../dto/label-design.dto.js';

const include = {
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.BarcodeLabelDesignInclude;

type Row = Prisma.BarcodeLabelDesignGetPayload<{ include: typeof include }>;

/** Layouts saved in the label designer; the browser draws and prints them. */
@Injectable()
export class LabelDesignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: LabelDesignQueryDto,
  ): Promise<PaginatedResult<LabelDesignDto>> {
    const search = query.search?.trim();
    const where: Prisma.BarcodeLabelDesignWhereInput = search
      ? { name: { contains: search, mode: 'insensitive' } }
      : {};
    const [rows, total] = await Promise.all([
      this.prisma.barcodeLabelDesign.findMany({
        where,
        include,
        orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.barcodeLabelDesign.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<LabelDesignDto> {
    return toDto(await this.load(id));
  }

  create(actorId: string, dto: CreateLabelDesignDto): Promise<LabelDesignDto> {
    checkInside(dto);
    return this.save(async (tx) => {
      const row = await tx.barcodeLabelDesign.create({
        data: {
          ...columns(dto),
          createdById: actorId,
        } as Prisma.BarcodeLabelDesignUncheckedCreateInput,
        include,
      });
      await this.record(tx, AuditAction.CREATED, null, row);
      return row;
    });
  }

  update(id: string, dto: UpdateLabelDesignDto): Promise<LabelDesignDto> {
    return this.save(async (tx) => {
      const current = await this.load(id, tx);
      checkInside({ ...toDto(current), ...dto });
      const row = await tx.barcodeLabelDesign.update({
        where: { id },
        data: columns(dto),
        include,
      });
      await this.record(tx, AuditAction.UPDATED, current, row);
      return row;
    });
  }

  async remove(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      await tx.barcodeLabelDesign.delete({ where: { id } });
      await this.record(tx, AuditAction.DELETED, current, null);
    });
  }

  /** At most one design is the default. */
  private async save(
    write: (tx: Prisma.TransactionClient) => Promise<Row>,
  ): Promise<LabelDesignDto> {
    try {
      return toDto(
        await this.prisma.$transaction(async (tx) => {
          const row = await write(tx);
          if (row.isDefault) {
            await tx.barcodeLabelDesign.updateMany({
              where: { isDefault: true, id: { not: row.id } },
              data: { isDefault: false },
            });
          }
          return row;
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('A label design with this name exists.');
      }
      throw err;
    }
  }

  private async load(
    id: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<Row> {
    const row = await db.barcodeLabelDesign.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Label design not found.');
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
        entityType: AuditEntity.BarcodeLabelDesign,
        entityId: row.id,
        entityLabel: row.name,
        action,
        before: before && snapshot(before),
        after: after && snapshot(after),
      },
      tx,
    );
  }
}

const columns = (dto: UpdateLabelDesignDto) => ({
  name: dto.name,
  widthMm: dto.widthMm,
  heightMm: dto.heightMm,
  isDefault: dto.isDefault,
  fields: dto.fields as Prisma.InputJsonValue | undefined,
});

function checkInside(design: {
  widthMm: number;
  heightMm: number;
  fields: LabelFieldDto[];
}): void {
  // Hundredths of a millimetre: 0.1 + 0.2 is not above 0.3.
  const over = (start: number, size: number, edge: number) =>
    Math.round(start * 100) + Math.round(size * 100) > Math.round(edge * 100);
  for (const [index, field] of design.fields.entries()) {
    if (
      over(field.x, field.width, design.widthMm) ||
      over(field.y, field.height, design.heightMm)
    ) {
      throw new BadRequestException(
        `fields.${index} (${field.key}) is not inside the ${design.widthMm} x ${design.heightMm} mm label.`,
      );
    }
    if (field.key === 'TEXT' && !field.text) {
      throw new BadRequestException(`fields.${index}: TEXT needs text.`);
    }
  }
}

const toDto = (row: Row): LabelDesignDto => ({
  id: row.id,
  name: row.name,
  widthMm: row.widthMm.toNumber(),
  heightMm: row.heightMm.toNumber(),
  fields: row.fields as unknown as LabelFieldDto[],
  isDefault: row.isDefault,
  createdBy: row.createdBy,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const snapshot = (row: Row): AuditSnapshot => ({
  name: row.name,
  size: `${row.widthMm.toString()} x ${row.heightMm.toString()} mm`,
  fields: (row.fields as unknown as LabelFieldDto[]).map(
    (f) =>
      `${f.key}${f.text ? ` "${f.text}"` : ''} at ${f.x}, ${f.y} (${f.width} x ${f.height})`,
  ),
  isDefault: row.isDefault ? 'Yes' : 'No',
});
