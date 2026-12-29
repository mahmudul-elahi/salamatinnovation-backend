import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  type Prisma,
  type Weekday,
  WorkShiftType,
} from '@prisma/client';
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
  type WorkShiftDayDto,
  type WorkShiftDto,
  type WorkShiftListQueryDto,
} from '../dto/work-shift.dto.js';
import {
  assertShiftTimes,
  fromTimeColumn,
  type ShiftHours,
  shiftLength,
  toTimeColumn,
  WEEKDAYS,
  weeklyMinutes,
} from '../work-shift-time.js';

/** What every read loads; counts only employees not deleted. */
const include = {
  days: true,
  breaks: {
    include: {
      breakTime: {
        select: {
          id: true,
          name: true,
          durationMinutes: true,
          startTime: true,
          endTime: true,
        },
      },
    },
  },
  departments: {
    include: { department: { select: { id: true, name: true } } },
  },
  _count: { select: { employees: { where: { user: { deletedAt: null } } } } },
} satisfies Prisma.WorkShiftInclude;

type Row = Prisma.WorkShiftGetPayload<{ include: typeof include }>;

/** The settled hours of a shift after create or update. */
interface Hours {
  type: WorkShiftType;
  startTime: string | null;
  endTime: string | null;
  days: WorkShiftDayDto[] | null;
}

const byWeekday = (a: { weekday: Weekday }, b: { weekday: Weekday }) =>
  WEEKDAYS.indexOf(a.weekday) - WEEKDAYS.indexOf(b.weekday);

/**
 * Work shifts: REGULAR (one set of hours every working day) or SCHEDULED
 * (hours per weekday), with weekend days, the breaks their staff may take,
 * and the departments that work them by default.
 */
@Injectable()
export class WorkShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Ordered by start time (scheduled shifts last) unless sortBy says otherwise. */
  async list(
    query: WorkShiftListQueryDto,
  ): Promise<PaginatedResult<WorkShiftDto>> {
    const search = query.search?.trim();
    const where: Prisma.WorkShiftWhereInput = {
      type: query.type,
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { code: { contains: search, mode: 'insensitive' } },
        ],
      }),
      ...(query.departmentId && {
        departments: { some: { departmentId: query.departmentId } },
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.workShift.findMany({
        where,
        include,
        orderBy: query.sortBy
          ? toOrderBy(query, WORK_SHIFT_SORT_FIELDS, 'startTime')
          : [{ startTime: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }],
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
    const hours = settleHours(dto, null);
    assertWeekend(hours, dto.weekendDays ?? []);
    await this.assertReferences(dto);

    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workShift.create({
        data: {
          name: dto.name,
          description: dto.description,
          ...dayRules(dto, null),
          type: hours.type,
          startTime: hours.startTime ? toTimeColumn(hours.startTime) : null,
          endTime: hours.endTime ? toTimeColumn(hours.endTime) : null,
          weekendDays: dto.weekendDays ?? [],
          days: { create: dayRows(hours.days) },
          breaks: {
            create: (dto.breakTimeIds ?? []).map((breakTimeId) => ({
              breakTimeId,
            })),
          },
          departments: {
            create: (dto.departmentIds ?? []).map((departmentId) => ({
              departmentId,
            })),
          },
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
    const hours = settleHours(dto, current);
    const rules = dayRules(dto, current);
    assertWeekend(hours, dto.weekendDays ?? current.weekendDays);
    await this.assertReferences(dto);

    const row = await this.prisma.$transaction(async (tx) => {
      await tx.workShift.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
          ...rules,
          type: hours.type,
          startTime: hours.startTime ? toTimeColumn(hours.startTime) : null,
          endTime: hours.endTime ? toTimeColumn(hours.endTime) : null,
          weekendDays: dto.weekendDays,
        },
      });
      if (hours.days !== null || hours.type === WorkShiftType.REGULAR) {
        await tx.workShiftDay.deleteMany({ where: { workShiftId: id } });
        await tx.workShiftDay.createMany({
          data: dayRows(hours.days).map((day) => ({
            workShiftId: id,
            ...day,
          })),
        });
      }
      if (dto.breakTimeIds) {
        await tx.workShiftBreak.deleteMany({ where: { workShiftId: id } });
        await tx.workShiftBreak.createMany({
          data: dto.breakTimeIds.map((breakTimeId) => ({
            workShiftId: id,
            breakTimeId,
          })),
        });
      }
      if (dto.departmentIds) {
        await tx.departmentWorkShift.deleteMany({ where: { workShiftId: id } });
        await tx.departmentWorkShift.createMany({
          data: dto.departmentIds.map((departmentId) => ({
            workShiftId: id,
            departmentId,
          })),
        });
      }
      const updated = await tx.workShift.findUniqueOrThrow({
        where: { id },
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

  /**
   * Deletes it if no employee (deleted ones included) has it as their own
   * shift. Department links and break links go with it.
   */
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
    const swaps = await this.prisma.shiftSwap.count({
      where: { OR: [{ employeeShiftId: id }, { otherShiftId: id }] },
    });
    if (swaps > 0) {
      throw new ConflictException(
        `This work shift is part of ${swaps} shift swap(s) and cannot be deleted.`,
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

  private async assertReferences(dto: UpdateWorkShiftDto): Promise<void> {
    if (dto.breakTimeIds?.length) {
      const found = await this.prisma.breakTime.count({
        where: { id: { in: dto.breakTimeIds } },
      });
      if (found !== dto.breakTimeIds.length) {
        throw new BadRequestException('Break time not found.');
      }
    }
    if (dto.departmentIds?.length) {
      const found = await this.prisma.department.count({
        where: { id: { in: dto.departmentIds } },
      });
      if (found !== dto.departmentIds.length) {
        throw new BadRequestException('Department not found.');
      }
    }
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

/**
 * The shift's type and hours after the change: a REGULAR shift needs a
 * start and an end (that differ), a SCHEDULED one at least one day, each
 * weekday once. Hours of the other type are refused rather than ignored.
 */
function settleHours(dto: UpdateWorkShiftDto, current: Row | null): Hours {
  const type = dto.type ?? current?.type ?? WorkShiftType.REGULAR;
  if (type === WorkShiftType.REGULAR) {
    if (dto.days !== undefined) {
      throw new BadRequestException(
        'days are for SCHEDULED shifts; a REGULAR shift has startTime and endTime.',
      );
    }
    const keep = current?.type === WorkShiftType.REGULAR ? current : null;
    const startTime =
      dto.startTime ??
      (keep?.startTime ? fromTimeColumn(keep.startTime) : null);
    const endTime =
      dto.endTime ?? (keep?.endTime ? fromTimeColumn(keep.endTime) : null);
    if (!startTime || !endTime) {
      throw new BadRequestException(
        'A REGULAR shift needs startTime and endTime.',
      );
    }
    assertShiftTimes(startTime, endTime);
    return { type, startTime, endTime, days: [] };
  }

  if (dto.startTime !== undefined || dto.endTime !== undefined) {
    throw new BadRequestException(
      'startTime and endTime are for REGULAR shifts; a SCHEDULED shift has days.',
    );
  }
  const switching = current?.type !== WorkShiftType.SCHEDULED;
  if (dto.days === undefined) {
    if (switching) {
      throw new BadRequestException(
        'A SCHEDULED shift needs days: the hours of each working weekday.',
      );
    }
    return { type, startTime: null, endTime: null, days: null };
  }
  if (dto.days.length === 0) {
    throw new BadRequestException(
      'A SCHEDULED shift needs at least one working day.',
    );
  }
  const seen = new Set<Weekday>();
  for (const day of dto.days) {
    if (seen.has(day.weekday)) {
      throw new BadRequestException(`${day.weekday} is listed twice.`);
    }
    seen.add(day.weekday);
    assertShiftTimes(day.startTime, day.endTime);
  }
  return { type, startTime: null, endTime: null, days: dto.days };
}

/**
 * The fields that say what a day counts as. A half day must be shorter
 * than a whole one, whichever of the two is sent.
 */
function dayRules(dto: UpdateWorkShiftDto, current: Row | null) {
  const kept = (
    sent: number | null | undefined,
    was: Prisma.Decimal | null | undefined,
  ) => (sent === undefined ? (was?.toNumber() ?? null) : sent);
  const half = kept(dto.halfDayHours, current?.halfDayHours);
  const full = kept(dto.fullDayHours, current?.fullDayHours);
  if (half !== null && full !== null && half >= full) {
    throw new BadRequestException(
      'halfDayHours must be less than fullDayHours.',
    );
  }
  const { code, graceMinutes, halfDayHours, fullDayHours } = dto;
  return { code, graceMinutes, halfDayHours, fullDayHours };
}

/** A weekday can't be both a day off and a scheduled working day. */
function assertWeekend(hours: Hours, weekendDays: readonly Weekday[]): void {
  const clash = (hours.days ?? []).find((day) =>
    weekendDays.includes(day.weekday),
  );
  if (clash) {
    throw new BadRequestException(
      `${clash.weekday} is a weekend day, so it can't have working hours.`,
    );
  }
}

function dayRows(days: WorkShiftDayDto[] | null) {
  return (days ?? []).map((day) => ({
    weekday: day.weekday,
    startTime: toTimeColumn(day.startTime),
    endTime: toTimeColumn(day.endTime),
  }));
}

/** The shift as the time helpers read it. */
export function toShiftHours(row: {
  type: WorkShiftType;
  startTime: Date | null;
  endTime: Date | null;
  weekendDays: Weekday[];
  days: { weekday: Weekday; startTime: Date; endTime: Date }[];
}): ShiftHours {
  return {
    type: row.type,
    startTime: row.startTime ? fromTimeColumn(row.startTime) : null,
    endTime: row.endTime ? fromTimeColumn(row.endTime) : null,
    weekendDays: row.weekendDays,
    days: row.days.map((day) => ({
      weekday: day.weekday,
      startTime: fromTimeColumn(day.startTime),
      endTime: fromTimeColumn(day.endTime),
    })),
  };
}

function toWorkShiftDto(row: Row): WorkShiftDto {
  const hours = toShiftHours(row);
  const length =
    hours.startTime && hours.endTime
      ? shiftLength(hours.startTime, hours.endTime)
      : null;
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    graceMinutes: row.graceMinutes,
    halfDayHours: row.halfDayHours?.toNumber() ?? null,
    fullDayHours: row.fullDayHours?.toNumber() ?? null,
    type: row.type,
    startTime: hours.startTime,
    endTime: hours.endTime,
    durationMinutes: length?.durationMinutes ?? null,
    crossesMidnight: length?.crossesMidnight ?? null,
    days: [...hours.days]
      .sort(byWeekday)
      .map((day) => ({ ...day, ...shiftLength(day.startTime, day.endTime) })),
    weekendDays: [...row.weekendDays].sort(
      (a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b),
    ),
    weeklyMinutes: weeklyMinutes(hours),
    breakTimes: row.breaks
      .map(({ breakTime }) => ({
        ...breakTime,
        startTime: breakTime.startTime && fromTimeColumn(breakTime.startTime),
        endTime: breakTime.endTime && fromTimeColumn(breakTime.endTime),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    departments: row.departments
      .map((d) => d.department)
      .sort((a, b) => a.name.localeCompare(b.name)),
    description: row.description,
    employeeCount: row._count.employees,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const title = (day: string) => day[0] + day.slice(1).toLowerCase();

/** Readable values for the audit log, e.g. "Sunday 10:00-18:00, Monday 10:00-18:00". */
function snapshot(row: Row): AuditSnapshot {
  const hours = toShiftHours(row);
  return {
    name: row.name,
    code: row.code,
    graceMinutes: row.graceMinutes,
    halfDayHours: row.halfDayHours?.toString() ?? null,
    fullDayHours: row.fullDayHours?.toString() ?? null,
    type: row.type === WorkShiftType.REGULAR ? 'Regular' : 'Scheduled',
    startTime: hours.startTime,
    endTime: hours.endTime,
    days:
      [...hours.days]
        .sort(byWeekday)
        .map((d) => `${title(d.weekday)} ${d.startTime}-${d.endTime}`)
        .join(', ') || null,
    weekendDays: [...row.weekendDays]
      .sort((a, b) => WEEKDAYS.indexOf(a) - WEEKDAYS.indexOf(b))
      .map(title),
    breakTimes: row.breaks.map((b) => b.breakTime.name),
    departments: row.departments.map((d) => d.department.name),
    description: row.description,
  };
}
