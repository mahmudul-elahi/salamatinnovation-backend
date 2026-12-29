import {
  BadRequestException,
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
  BREAK_TIME_SORT_FIELDS,
  type BreakTimeDto,
  type BreakTimeListQueryDto,
  type CreateBreakTimeDto,
  type UpdateBreakTimeDto,
} from '../dto/break-time.dto.js';
import {
  assertShiftTimes,
  fromTimeColumn,
  shiftLength,
  toTimeColumn,
} from '../work-shift-time.js';

const MAX_MINUTES = 480;

const include = {
  _count: { select: { shifts: true } },
} satisfies Prisma.BreakTimeInclude;

type Row = Prisma.BreakTimeGetPayload<{ include: typeof include }>;

/**
 * Named breaks (Lunch, 30 minutes; Prayer, 15 minutes) that work shifts
 * offer. Deleting one removes it from those shifts.
 */
@Injectable()
export class BreakTimesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: BreakTimeListQueryDto,
  ): Promise<PaginatedResult<BreakTimeDto>> {
    const search = query.search?.trim();
    const where: Prisma.BreakTimeWhereInput = search
      ? { name: { contains: search, mode: 'insensitive' } }
      : {};
    const [rows, total] = await Promise.all([
      this.prisma.breakTime.findMany({
        where,
        include,
        orderBy: query.sortBy
          ? toOrderBy(query, BREAK_TIME_SORT_FIELDS, 'name')
          : { name: 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.breakTime.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<BreakTimeDto> {
    return toDto(await this.load(id));
  }

  async create(dto: CreateBreakTimeDto): Promise<BreakTimeDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.breakTime.create({
        data: { name: dto.name, ...times(dto, null) },
        include,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.BreakTime,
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

  async update(id: string, dto: UpdateBreakTimeDto): Promise<BreakTimeDto> {
    const current = await this.load(id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.breakTime.update({
        where: { id },
        data: { name: dto.name, ...times(dto, current) },
        include,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.BreakTime,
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

  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.breakTime.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.BreakTime,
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
    const row = await this.prisma.breakTime.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Break time not found.');
    return row;
  }
}

/** A fixed break has both times, and is as long as they say. */
function times(dto: UpdateBreakTimeDto, current: Row | null) {
  const kept = (
    sent: string | null | undefined,
    was: Date | null | undefined,
  ) => (sent === undefined ? (was ? fromTimeColumn(was) : null) : sent);
  const startTime = kept(dto.startTime, current?.startTime);
  const endTime = kept(dto.endTime, current?.endTime);
  if (!startTime && !endTime) {
    return {
      startTime: null,
      endTime: null,
      durationMinutes: dto.durationMinutes ?? current!.durationMinutes,
    };
  }
  if (!startTime || !endTime) {
    throw new BadRequestException('Send both startTime and endTime, or none.');
  }
  assertShiftTimes(startTime, endTime);
  const { durationMinutes } = shiftLength(startTime, endTime);
  if (durationMinutes > MAX_MINUTES) {
    throw new BadRequestException('A break lasts at most 8 hours.');
  }
  if (dto.durationMinutes && dto.durationMinutes !== durationMinutes) {
    throw new BadRequestException(
      `From ${startTime} to ${endTime} is ${durationMinutes} minutes, not ${dto.durationMinutes}; leave durationMinutes out.`,
    );
  }
  return {
    startTime: toTimeColumn(startTime),
    endTime: toTimeColumn(endTime),
    durationMinutes,
  };
}

function toDto(row: Row): BreakTimeDto {
  return {
    id: row.id,
    name: row.name,
    durationMinutes: row.durationMinutes,
    startTime: row.startTime && fromTimeColumn(row.startTime),
    endTime: row.endTime && fromTimeColumn(row.endTime),
    workShiftCount: row._count.shifts,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function snapshot(row: Row): AuditSnapshot {
  return {
    name: row.name,
    durationMinutes: String(row.durationMinutes),
    startTime: row.startTime && fromTimeColumn(row.startTime),
    endTime: row.endTime && fromTimeColumn(row.endTime),
  };
}
