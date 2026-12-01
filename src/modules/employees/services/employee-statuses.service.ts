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
  EMPLOYEE_STATUS_SORT_FIELDS,
  type CreateEmployeeStatusDto,
  type EmployeeStatusDto,
  type EmployeeStatusListQueryDto,
  type UpdateEmployeeStatusDto,
} from '../dto/employee-status.dto.js';

/** Counts only employees whose account is not deleted. */
const include = {
  _count: { select: { employees: { where: { user: { deletedAt: null } } } } },
} satisfies Prisma.EmployeeStatusInclude;

type Row = Prisma.EmployeeStatusGetPayload<{ include: typeof include }>;

@Injectable()
export class EmployeeStatusesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: EmployeeStatusListQueryDto,
  ): Promise<PaginatedResult<EmployeeStatusDto>> {
    const search = query.search?.trim();
    const where: Prisma.EmployeeStatusWhereInput = search
      ? {
          OR: [
            { label: { contains: search, mode: 'insensitive' } },
            { code: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};
    const [rows, total] = await Promise.all([
      this.prisma.employeeStatus.findMany({
        where,
        include,
        orderBy: query.sortBy
          ? toOrderBy(query, EMPLOYEE_STATUS_SORT_FIELDS, 'label')
          : { label: 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.employeeStatus.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<EmployeeStatusDto> {
    return toDto(await this.load(id));
  }

  async create(dto: CreateEmployeeStatusDto): Promise<EmployeeStatusDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.employeeStatus.create({ data: dto, include });
      await this.audit.record(
        {
          entityType: AuditEntity.EmployeeStatus,
          entityId: created.id,
          entityLabel: created.label,
          action: AuditAction.CREATED,
          after: snapshot(created),
        },
        tx,
      );
      return created;
    });
    return toDto(row);
  }

  async update(
    id: string,
    dto: UpdateEmployeeStatusDto,
  ): Promise<EmployeeStatusDto> {
    const current = await this.load(id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.employeeStatus.update({
        where: { id },
        data: dto,
        include,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.EmployeeStatus,
          entityId: id,
          entityLabel: updated.label,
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

  /** Deletes it if no employee (deleted ones included) has it. */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    const inUse = await this.prisma.employee.count({ where: { statusId: id } });
    if (inUse > 0) {
      throw new ConflictException(
        `This status is used by ${inUse} employee(s), including deleted ones. Give them another status first.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.employeeStatus.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.EmployeeStatus,
          entityId: id,
          entityLabel: current.label,
          action: AuditAction.DELETED,
          before: snapshot(current),
        },
        tx,
      );
    });
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.employeeStatus.findUnique({
      where: { id },
      include,
    });
    if (!row) {
      throw new NotFoundException('Employee status not found.');
    }
    return row;
  }
}

function toDto(row: Row): EmployeeStatusDto {
  return {
    id: row.id,
    label: row.label,
    code: row.code,
    employeeCount: row._count.employees,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: Row): AuditSnapshot {
  return { label: row.label, code: row.code };
}
