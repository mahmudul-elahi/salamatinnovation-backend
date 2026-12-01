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
  WORK_SHIFT_SORT_FIELDS,
  type CreateWorkShiftDto,
  type UpdateWorkShiftDto,
  type WorkShiftDto,
  type WorkShiftListQueryDto,
} from '../dto/work-shift.dto.js';
import {
  assertShiftTimes,
  fromTimeColumn,
  shiftLength,
  toTimeColumn,
} from '../work-shift-time.js';

/** Counts only employees whose account is not deleted. */
const include = {
  _count: { select: { employees: { where: { user: { deletedAt: null } } } } },
} satisfies Prisma.WorkShiftInclude;

type Row = Prisma.WorkShiftGetPayload<{ include: typeof include }>;

@Injectable()
export class WorkShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Ordered by start time unless sortBy says otherwise. */
  async list(
    query: WorkShiftListQueryDto,
  ): Promise<PaginatedResult<WorkShiftDto>> {
    const search = query.search?.trim();
    const where: Prisma.WorkShiftWhereInput = search
      ? { name: { contains: search, mode: 'insensitive' } }
      : {};
    const [rows, total] = await Promise.all([
      this.prisma.workShift.findMany({
        where,
        include,
        orderBy: query.sortBy
          ? toOrderBy(query, WORK_SHIFT_SORT_FIELDS, 'startTime')
          : [{ startTime: 'asc' }, { name: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.workShift.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toWorkShiftDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<WorkShiftDto> {
    return toWorkShiftDto(await this.load(id));
  }

  async create(dto: CreateWorkShiftDto): Promise<WorkShiftDto> {
    assertShiftTimes(dto.startTime, dto.endTime);
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workShift.create({
        data: {
          name: dto.name,
          description: dto.description,
          startTime: toTimeColumn(dto.startTime),
          endTime: toTimeColumn(dto.endTime),
        },
        include,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.WorkShift,
          entityId: created.id,
          entityLabel: created.name,
          action: AuditAction.CREATED,
          after: snapshot(created),
        },
        tx,
      );
      return created;
    });
    return toWorkShiftDto(row);
  }

  async update(id: string, dto: UpdateWorkShiftDto): Promise<WorkShiftDto> {
    const current = await this.load(id);
    assertShiftTimes(
      dto.startTime ?? fromTimeColumn(current.startTime),
      dto.endTime ?? fromTimeColumn(current.endTime),
    );
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.workShift.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
          startTime: dto.startTime ? toTimeColumn(dto.startTime) : undefined,
          endTime: dto.endTime ? toTimeColumn(dto.endTime) : undefined,
        },
        include,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.WorkShift,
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
    return toWorkShiftDto(row);
  }

  /** Deletes it if no employee (deleted ones included) refers to it. */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    const inUse = await this.prisma.employee.count({
      where: { workShiftId: id },
    });
    if (inUse > 0) {
      throw new ConflictException(
        `This work shift is used by ${inUse} employee(s), including deleted ones. Move them to another work shift first.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.workShift.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.WorkShift,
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
    const row = await this.prisma.workShift.findUnique({
      where: { id },
      include,
    });
    if (!row) {
      throw new NotFoundException('Work shift not found.');
    }
    return row;
  }
}

function toWorkShiftDto(row: Row): WorkShiftDto {
  const startTime = fromTimeColumn(row.startTime);
  const endTime = fromTimeColumn(row.endTime);
  return {
    id: row.id,
    name: row.name,
    startTime,
    endTime,
    ...shiftLength(startTime, endTime),
    description: row.description,
    employeeCount: row._count.employees,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: Row): AuditSnapshot {
  return {
    name: row.name,
    startTime: fromTimeColumn(row.startTime),
    endTime: fromTimeColumn(row.endTime),
    description: row.description,
  };
}
