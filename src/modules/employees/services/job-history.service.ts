import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JobHistoryType, Prisma } from '@prisma/client';
import {
  previousDay,
  toCalendarDate,
  todayIn,
} from '../../../common/time/calendar-date.js';
import type { Env } from '../../../config/env.schema.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type {
  JobHistoryDto,
  JobHistoryEntryDto,
} from '../dto/employee-details.dto.js';
import {
  effectiveDate,
  joiningDateMoveError,
  planChange,
} from '../job-history-rules.js';

type Tx = Prisma.TransactionClient;

/** The value a job history row holds. */
export interface JobValue {
  /** Department, designation or status id; null for salary. */
  refId: string | null;
  /** Its name, kept on the row. */
  label: string | null;
  /** Salary only. */
  amount: Prisma.Decimal | null;
}

/** An employee's current job, as the Employee row and its lookups hold it. */
export interface JobState {
  joiningDate: Date;
  department: { id: string; name: string };
  designation: { id: string; name: string };
  status: { id: string; label: string };
  salary: Prisma.Decimal | null;
}

export const JOB_TYPE_NAMES: Record<JobHistoryType, string> = {
  DEPARTMENT: 'department',
  DESIGNATION: 'designation',
  STATUS: 'status',
  SALARY: 'salary',
};

/** The value of each type in a job state; salary may be unset (null). */
export function jobValues(
  state: JobState,
): Record<JobHistoryType, JobValue | null> {
  const ref = (id: string, label: string): JobValue => ({
    refId: id,
    label,
    amount: null,
  });
  return {
    DEPARTMENT: ref(state.department.id, state.department.name),
    DESIGNATION: ref(state.designation.id, state.designation.name),
    STATUS: ref(state.status.id, state.status.label),
    SALARY: state.salary
      ? { refId: null, label: null, amount: state.salary }
      : null,
  };
}

/** Whether a stored row holds the value. */
export function sameValue(
  row: { refId: string | null; amount: Prisma.Decimal | null },
  value: JobValue,
): boolean {
  if (value.amount !== null) {
    return (
      row.amount !== null && new Prisma.Decimal(row.amount).eq(value.amount)
    );
  }
  return row.refId === value.refId;
}

const recordedBySelect = {
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.EmployeeJobHistoryInclude;

/**
 * Dated job history: department, designation, status and salary over time.
 * The current row of each type always matches the
 * Employee row, so every write that changes those fields goes through here,
 * inside the same transaction and after the Employee row is updated (which
 * locks it, so two changes to one employee never interleave).
 */
@Injectable()
export class JobHistoryService {
  private readonly timeZone: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.timeZone = config.get('APP_TIMEZONE', { infer: true });
  }

  /** Today in the business's time zone (APP_TIMEZONE). */
  today(): Date {
    return todayIn(this.timeZone);
  }

  /** The first row of each type, from the joining date (new employees). */
  async start(
    tx: Tx,
    employeeId: string,
    state: JobState,
    actorId: string | null,
  ): Promise<void> {
    const values = jobValues(state);
    await tx.employeeJobHistory.createMany({
      data: (Object.keys(values) as JobHistoryType[])
        .filter((type) => values[type] !== null)
        .map((type) => ({
          employeeId,
          type,
          ...values[type]!,
          startDate: state.joiningDate,
          createdById: actorId,
        })),
    });
  }

  /**
   * Brings the history in line with the employee's current job after an
   * edit: every type whose current row no longer matches gets a change dated
   * today (or the current row's start, if that is later). A type with no
   * rows yet, such as a salary set for the first time, starts on the
   * joining date.
   */
  async sync(
    tx: Tx,
    employeeId: string,
    state: JobState,
    actorId: string | null,
  ): Promise<void> {
    const values = jobValues(state);
    const today = this.today();
    for (const type of Object.keys(values) as JobHistoryType[]) {
      const value = values[type];
      const current = await this.currentRow(tx, employeeId, type);
      if (current && value && sameValue(current, value)) continue;
      if (!current && !value) continue;

      const hasRows =
        current !== null ||
        (await tx.employeeJobHistory.count({ where: { employeeId, type } })) >
          0;
      const startDate = hasRows
        ? effectiveDate(today, current?.startDate ?? null)
        : state.joiningDate;
      await this.change(tx, employeeId, type, value, startDate, actorId);
    }
  }

  /** The current (open) row of one type, if any. */
  currentRow(tx: Tx, employeeId: string, type: JobHistoryType) {
    return tx.employeeJobHistory.findFirst({
      where: { employeeId, type, endDate: null },
      orderBy: { startDate: 'desc' },
    });
  }

  /**
   * Records `value` from `startDate` on, which must not be before the
   * current row's start. A null value (salary cleared) ends the chain.
   */
  async change(
    tx: Tx,
    employeeId: string,
    type: JobHistoryType,
    value: JobValue | null,
    startDate: Date,
    actorId: string | null,
    remarks: string | null = null,
  ): Promise<void> {
    const current = await this.currentRow(tx, employeeId, type);

    if (!value) {
      if (!current) return;
      if (current.startDate.getTime() >= startDate.getTime()) {
        await tx.employeeJobHistory.delete({ where: { id: current.id } });
      } else {
        await tx.employeeJobHistory.update({
          where: { id: current.id },
          data: { endDate: previousDay(startDate) },
        });
      }
      return;
    }

    const previous = current
      ? await tx.employeeJobHistory.findFirst({
          where: { employeeId, type, startDate: { lt: current.startDate } },
          orderBy: { startDate: 'desc' },
        })
      : null;
    const plan = planChange(
      current,
      previous && { ...previous, sameValue: sameValue(previous, value) },
      startDate,
    );

    switch (plan.kind) {
      case 'correct':
        await tx.employeeJobHistory.update({
          where: { id: plan.rowId },
          data: { ...value, remarks, createdById: actorId },
        });
        return;
      case 'reopen':
        await tx.employeeJobHistory.delete({ where: { id: plan.deleteId } });
        await tx.employeeJobHistory.update({
          where: { id: plan.reopenId },
          data: { endDate: null },
        });
        return;
      case 'append':
        await tx.employeeJobHistory.update({
          where: { id: plan.closeId },
          data: { endDate: previousDay(startDate) },
        });
        break;
      case 'start':
        break;
    }
    await tx.employeeJobHistory.create({
      data: {
        employeeId,
        type,
        ...value,
        startDate,
        remarks,
        createdById: actorId,
      },
    });
  }

  /**
   * Moves the first row of each type to a new joining date. 400 if a later
   * change of that type would then start on or before it.
   */
  async moveJoiningDate(
    tx: Tx,
    employeeId: string,
    joiningDate: Date,
  ): Promise<void> {
    for (const type of Object.values(JobHistoryType)) {
      const [first, second] = await tx.employeeJobHistory.findMany({
        where: { employeeId, type },
        orderBy: { startDate: 'asc' },
        take: 2,
      });
      if (!first) continue;
      const error = joiningDateMoveError(
        joiningDate,
        second?.startDate ?? null,
        JOB_TYPE_NAMES[type],
      );
      if (error) throw new BadRequestException(error);
      await tx.employeeJobHistory.update({
        where: { id: first.id },
        data: { startDate: joiningDate },
      });
    }
  }

  /**
   * Every row, newest first per type, with today's names of departments,
   * designations and statuses (the stored name if one was deleted).
   * Salaries are null without salaries:read.
   */
  async list(employeeId: string, showSalary: boolean): Promise<JobHistoryDto> {
    const rows = await this.prisma.employeeJobHistory.findMany({
      where: {
        employeeId,
        ...(!showSalary && { type: { not: JobHistoryType.SALARY } }),
      },
      include: recordedBySelect,
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    });
    const names = await this.currentNames(rows);

    const entries = (type: JobHistoryType): JobHistoryEntryDto[] =>
      rows
        .filter((row) => row.type === type)
        .map((row) => ({
          id: row.id,
          refId: row.refId,
          name: row.refId ? (names.get(row.refId) ?? row.label) : null,
          amount: row.amount ? row.amount.toFixed(2) : null,
          startDate: toCalendarDate(row.startDate),
          endDate: row.endDate ? toCalendarDate(row.endDate) : null,
          remarks: row.remarks,
          isCurrent: row.endDate === null,
          recordedBy: row.createdBy,
          createdAt: row.createdAt,
        }));

    return {
      departments: entries(JobHistoryType.DEPARTMENT),
      designations: entries(JobHistoryType.DESIGNATION),
      statuses: entries(JobHistoryType.STATUS),
      salaries: showSalary ? entries(JobHistoryType.SALARY) : null,
    };
  }

  private async currentNames(
    rows: { type: JobHistoryType; refId: string | null }[],
  ): Promise<Map<string, string>> {
    const ids = (type: JobHistoryType) => [
      ...new Set(
        rows
          .filter((row) => row.type === type && row.refId)
          .map((row) => row.refId!),
      ),
    ];
    const [departments, designations, statuses] = await Promise.all([
      this.prisma.department.findMany({
        where: { id: { in: ids(JobHistoryType.DEPARTMENT) } },
        select: { id: true, name: true },
      }),
      this.prisma.designation.findMany({
        where: { id: { in: ids(JobHistoryType.DESIGNATION) } },
        select: { id: true, name: true },
      }),
      this.prisma.employeeStatus.findMany({
        where: { id: { in: ids(JobHistoryType.STATUS) } },
        select: { id: true, label: true },
      }),
    ]);
    return new Map([
      ...departments.map((d) => [d.id, d.name] as const),
      ...designations.map((d) => [d.id, d.name] as const),
      ...statuses.map((s) => [s.id, s.label] as const),
    ]);
  }
}
