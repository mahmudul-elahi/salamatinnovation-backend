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
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { branchRefSelect } from '../../accounting/dto/common.dto.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import {
  accessScope,
  listScope,
  searchFilter,
} from '../../employees/services/employees.service.js';
import { COUNTED } from '../attendance-month.js';
import {
  scheduledMinutes,
  sessionsProblem,
  typedTimes,
} from '../attendance-rules.js';
import type {
  AttendanceDto,
  AttendanceQueryDto,
  BreakQueryDto,
  CreateAttendanceDto,
  EmployeeBreakDto,
  FloorBreakDto,
  MarkDayDto,
  SessionInputDto,
  UpdateAttendanceDto,
} from '../dto/attendance.dto.js';
import {
  AttendanceSupport,
  breakTimeRef,
  breakTimeSelect,
  dayInclude,
  type DayRow,
  employeeName,
  employeeRef,
  employeeRefSelect,
  hoursOf,
  shiftOfDay,
  type ShiftRow,
} from './attendance-support.js';
import { PunchesService } from './punches.service.js';

type Tx = Prisma.TransactionClient;

const breakInclude = {
  breakTime: { select: breakTimeSelect },
  day: {
    select: {
      employee: { select: employeeRefSelect },
      branch: { select: branchRefSelect },
    },
  },
} satisfies Prisma.AttendanceBreakInclude;

/** Attendance as managers see and change it. */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: AttendanceSupport,
    private readonly punches: PunchesService,
    private readonly audit: AuditService,
  ) {}

  async list(
    scope: BranchScope,
    query: AttendanceQueryDto,
  ): Promise<PaginatedResult<AttendanceDto>> {
    const { from, to } = AccountingSupport.period(query);
    const where: Prisma.AttendanceDayWhereInput = {
      employeeId: query.employeeId,
      status: query.status,
      behavior: query.behavior,
      date: { gte: from ?? undefined, lte: to ?? undefined },
      employee: {
        AND: [listScope(scope), searchFilter(query.search)],
        departmentId: query.departmentId,
      },
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.attendanceDay.findMany({
        where,
        include: dayInclude,
        orderBy: [{ date: order }, { employee: { employeeNo: 'asc' } }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.attendanceDay.count({ where }),
    ]);
    return createPaginatedResult(
      await Promise.all(rows.map((row) => this.support.toDto(row))),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(scope: BranchScope, id: string): Promise<AttendanceDto> {
    return this.support.toDto(await this.load(scope, id));
  }

  async create(
    actor: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateAttendanceDto,
  ): Promise<AttendanceDto> {
    const worker = await this.support.manageable(actor, scope, dto.employeeId);
    if (dto.date < toCalendarDate(worker.joiningDate)) {
      throw new BadRequestException('date is before the employee joined.');
    }
    if (!dto.sessions?.length) {
      throw new BadRequestException('sessions: add at least one.');
    }
    const shift = dto.workShiftId
      ? await this.support.asWorked(
          this.prisma,
          dto.employeeId,
          await this.shift(dto.workShiftId),
          dto.date,
        )
      : await this.support.shiftOn(this.prisma, worker, dto.date);
    const branch =
      worker.user.branches.find((b) => b.branch.id === scope.branchId)
        ?.branch ??
      worker.user.branches[0]?.branch ??
      null;
    const zone = await this.support.zoneOf(branch);

    return this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, dto.employeeId);
      if (await this.support.day(tx, dto.employeeId, dto.date)) {
        throw new ConflictException(
          'There is attendance for this day already; change that instead.',
        );
      }
      const first = typedTimes(
        hoursOf(shift),
        dto.date,
        zone,
        dto.sessions![0],
      ).inAt!;
      const { id } = await this.support.openDay(tx, {
        employeeId: dto.employeeId,
        date: dto.date,
        branchId: branch?.id ?? null,
        shift,
        behavior: await this.support.behavior(shift, dto.date, zone, first),
      });
      return this.apply(tx, id, null, dto);
    });
  }

  async update(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateAttendanceDto,
  ): Promise<AttendanceDto> {
    const { employeeId } = await this.load(scope, id);
    await this.support.manageable(actor, scope, employeeId);
    if (dto.sessions?.length === 0) {
      throw new BadRequestException(
        'sessions: keep at least one, or delete the day.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, employeeId);
      const before = await this.row(tx, id);
      return this.apply(tx, id, before, dto);
    });
  }

  async remove(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    const { employeeId } = await this.load(scope, id);
    await this.support.manageable(actor, scope, employeeId);
    await this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, employeeId);
      const before = await this.row(tx, id);
      await tx.attendanceDay.delete({ where: { id } });
      await this.support.record(tx, before, null);
    });
  }

  /** Overrides what a day without attendance counts as; null removes it. */
  async mark(
    actor: AuthenticatedUser,
    scope: BranchScope,
    employeeId: string,
    date: string,
    dto: MarkDayDto | null,
  ): Promise<void> {
    const worker = await this.support.manageable(actor, scope, employeeId);
    const key = { employeeId, date: fromCalendarDate(date) };
    const where = { employeeId_date: key };
    await this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, employeeId);
      const day = await this.support.day(tx, employeeId, date);
      if (dto && day && COUNTED.includes(day.status)) {
        throw new ConflictException(
          'They worked on this day. Change, reject or delete that attendance instead.',
        );
      }
      const before = await tx.attendanceMark.findUnique({ where });
      const data = dto && { code: dto.code, note: dto.note ?? null };
      if (data) {
        await tx.attendanceMark.upsert({
          where,
          update: data,
          create: { ...key, ...data },
        });
      } else if (before) {
        await tx.attendanceMark.delete({ where });
      } else {
        return;
      }
      await this.audit.record(
        {
          entityType: AuditEntity.AttendanceMark,
          entityId: `${employeeId}:${date}`,
          entityLabel: `${employeeName(worker)} ${date}`,
          action: !before
            ? AuditAction.CREATED
            : data
              ? AuditAction.UPDATED
              : AuditAction.DELETED,
          ...(before && { before: { code: before.code, note: before.note } }),
          ...(data && { after: data }),
        },
        tx,
      );
    });
  }

  // ---------------------------------------------------------------- breaks

  async breaks(
    scope: BranchScope,
    query: BreakQueryDto,
  ): Promise<PaginatedResult<EmployeeBreakDto>> {
    const where: Prisma.AttendanceBreakWhereInput = {
      endedAt: query.active ? null : undefined,
      day: {
        date: query.date ? fromCalendarDate(query.date) : undefined,
        employee: { AND: [listScope(scope), searchFilter(query.search)] },
      },
    };
    const [rows, total] = await Promise.all([
      this.prisma.attendanceBreak.findMany({
        where,
        include: breakInclude,
        orderBy: { startedAt: 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.attendanceBreak.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toBreakDto),
      total,
      query.page,
      query.limit,
    );
  }

  async startBreak(
    actor: AuthenticatedUser,
    scope: BranchScope,
    dto: FloorBreakDto,
  ): Promise<EmployeeBreakDto> {
    await this.support.manageable(actor, scope, dto.employeeId);
    return this.breakById(
      await this.punches.startBreak(dto.employeeId, dto.breakTimeId),
    );
  }

  async endBreak(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<EmployeeBreakDto> {
    const row = await this.prisma.attendanceBreak.findFirst({
      where: { id, day: { employee: accessScope(scope) } },
      include: breakInclude,
    });
    if (!row) throw new NotFoundException('Break not found.');
    if (row.endedAt) throw new ConflictException('The break has ended.');
    const employeeId = row.day.employee.userId;
    await this.support.manageable(actor, scope, employeeId);
    return this.breakById(await this.punches.endBreak(employeeId, id));
  }

  private async breakById(id: string): Promise<EmployeeBreakDto> {
    return toBreakDto(
      await this.prisma.attendanceBreak.findUniqueOrThrow({
        where: { id },
        include: breakInclude,
      }),
    );
  }

  // --------------------------------------------------------------- shared

  /** Writes the fields sent; `before` is null for a day just opened. */
  private async apply(
    tx: Tx,
    id: string,
    before: DayRow | null,
    dto: UpdateAttendanceDto,
  ): Promise<AttendanceDto> {
    const row = before ?? (await this.row(tx, id));
    const date = toCalendarDate(row.date);
    const zone = await this.support.zoneOf(row.branch);
    const shift = dto.workShiftId
      ? await this.support.asWorked(
          tx,
          row.employeeId,
          await this.shift(dto.workShiftId),
          date,
        )
      : shiftOfDay(row);
    if (dto.sessions) {
      await this.writeSessions(tx, row, shift, zone, dto.sessions);
    }
    const first = await tx.attendanceSession.findFirst({
      where: { dayId: id },
      orderBy: { inAt: 'asc' },
    });
    const moved =
      shift?.id !== row.workShift?.id ||
      first?.inAt.getTime() !== row.sessions[0]?.inAt.getTime();
    await tx.attendanceDay.update({
      where: { id },
      data: {
        workShiftId: shift?.id ?? null,
        scheduledMinutes: dto.workShiftId
          ? scheduledMinutes(hoursOf(shift), date)
          : undefined,
        behavior:
          dto.behavior ??
          (first && moved
            ? await this.support.behavior(shift, date, zone, first.inAt)
            : undefined),
        status: dto.status,
        note: dto.note,
      },
    });
    const after = await this.row(tx, id);
    await this.support.record(tx, before, after);
    return this.support.toDto(after);
  }

  private async writeSessions(
    tx: Tx,
    row: DayRow,
    shift: ShiftRow | null,
    zone: string,
    inputs: SessionInputDto[],
  ): Promise<void> {
    const date = toCalendarDate(row.date);
    const kept = new Map(row.sessions.map((s) => [s.id, s]));
    const ids = inputs.flatMap(({ id }) => id ?? []);
    if (
      new Set(ids).size !== ids.length ||
      ids.some((sessionId) => !kept.has(sessionId))
    ) {
      throw new BadRequestException(
        'sessions: an id is not of this day, or sent twice.',
      );
    }
    const sessions = inputs.map((input) => {
      const { inAt, outAt } = typedTimes(hoursOf(shift), date, zone, input);
      const old = input.id ? kept.get(input.id) : undefined;
      return {
        id: input.id,
        workFromHome: input.workFromHome,
        // The same minute keeps the punch's own seconds.
        inAt: sameMinute(old?.inAt, inAt!),
        outAt: outAt && sameMinute(old?.outAt, outAt),
      };
    });
    const problem = sessionsProblem(sessions, new Date());
    if (problem) throw new BadRequestException(problem);
    await tx.attendanceSession.deleteMany({
      where: { dayId: row.id, id: { notIn: ids } },
    });
    for (const { id, ...data } of sessions) {
      await (id
        ? tx.attendanceSession.update({ where: { id }, data })
        : tx.attendanceSession.create({ data: { ...data, dayId: row.id } }));
    }
  }

  private async shift(id: string): Promise<ShiftRow> {
    const shift = await this.prisma.workShift.findUnique({
      where: { id },
      include: dayInclude.workShift.include,
    });
    if (!shift) throw new BadRequestException('Work shift not found.');
    return shift;
  }

  private async row(tx: Tx, id: string): Promise<DayRow> {
    const row = await tx.attendanceDay.findUnique({
      where: { id },
      include: dayInclude,
    });
    if (!row) throw new NotFoundException('Attendance not found.');
    return row;
  }

  /** A day of an employee in the user's branches; else 404. */
  private async load(scope: BranchScope, id: string): Promise<DayRow> {
    const row = await this.prisma.attendanceDay.findFirst({
      where: { id, employee: accessScope(scope) },
      include: dayInclude,
    });
    if (!row) throw new NotFoundException('Attendance not found.');
    return row;
  }
}

const sameMinute = (old: Date | null | undefined, typed: Date): Date =>
  old && Math.floor(+old / 60_000) === Math.floor(+typed / 60_000)
    ? old
    : typed;

const toBreakDto = (
  row: Prisma.AttendanceBreakGetPayload<{ include: typeof breakInclude }>,
): EmployeeBreakDto => ({
  id: row.id,
  breakTime: row.breakTime && breakTimeRef(row.breakTime),
  startedAt: row.startedAt,
  endedAt: row.endedAt,
  employee: employeeRef(row.day.employee),
  branch: row.day.branch,
});
