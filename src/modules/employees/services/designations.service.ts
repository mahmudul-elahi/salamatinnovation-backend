import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { toOrderBy } from '../../../common/pagination/order-by.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import {
  ORG_UNIT_SORT_FIELDS,
  type CreateOrgUnitDto,
  type OrgUnitDto,
  type OrgUnitListQueryDto,
  type UpdateOrgUnitDto,
} from '../dto/org-unit.dto.js';

/** Counts only employees whose account is not deleted. */
const include = {
  _count: { select: { employees: { where: { user: { deletedAt: null } } } } },
} satisfies Prisma.DesignationInclude;

type Row = Prisma.DesignationGetPayload<{ include: typeof include }>;

@Injectable()
export class DesignationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: OrgUnitListQueryDto): Promise<PaginatedResult<OrgUnitDto>> {
    const search = query.search?.trim();
    const where: Prisma.DesignationWhereInput = search
      ? { name: { contains: search, mode: 'insensitive' } }
      : {};
    const [rows, total] = await Promise.all([
      this.prisma.designation.findMany({
        where,
        include,
        orderBy: query.sortBy
          ? toOrderBy(query, ORG_UNIT_SORT_FIELDS, 'name')
          : { name: 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.designation.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<OrgUnitDto> {
    return toDto(await this.load(id));
  }

  async create(dto: CreateOrgUnitDto): Promise<OrgUnitDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.designation.create({ data: dto, include });
      await this.audit.record(
        {
          entityType: AuditEntity.Designation,
          entityId: created.id,
          entityLabel: created.name,
          action: AuditAction.CREATED,
          after: snapshot(created),
        },
        tx,
      );
      return created;
    });
    return toDto(row);
  }

  async update(id: string, dto: UpdateOrgUnitDto): Promise<OrgUnitDto> {
    const current = await this.load(id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.designation.update({
        where: { id },
        data: dto,
        include,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Designation,
          entityId: id,
          entityLabel: updated.name,
          action: AuditAction.UPDATED,
          before: snapshot(current),
          after: snapshot(updated),
        },
        tx,
      );
      return updated;
    });
    return toDto(row);
  }

  /** Deletes it if no employee (deleted ones included) refers to it. */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    const inUse = await this.prisma.employee.count({
      where: { designationId: id },
    });
    if (inUse > 0) {
      throw new ConflictException(
        `This designation is used by ${inUse} employee(s), including deleted ones. Move them to another designation first.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.designation.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.Designation,
          entityId: id,
          entityLabel: current.name,
          action: AuditAction.DELETED,
          before: snapshot(current),
        },
        tx,
      );
    });
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.designation.findUnique({
      where: { id },
      include,
    });
    if (!row) {
      throw new NotFoundException('Designation not found.');
    }
    return row;
  }
}

function toDto(row: Row): OrgUnitDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    employeeCount: row._count.employees,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: Row): AuditSnapshot {
  return { name: row.name, description: row.description };
}
