import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { fromCalendarDate } from '../../../common/time/calendar-date.js';
import {
  daysOffDateError,
  daysOffOn,
  daysOffSelect,
  sameDaysOff,
} from '../days-off.js';
import type { WeekdayName } from '../work-shift-time.js';
import { JobHistoryService } from './job-history.service.js';

type Tx = Prisma.TransactionClient;

/** Runs in the transaction that changes someone's days off from a day on. */
export type DaysOffChanged = (
  tx: Tx,
  employeeId: string,
  from: Date,
) => Promise<void>;

/**
 * The weekly days off of employees, kept over time. Attendance registers on
 * start-up to bring the days already worked in line, so this module does
 * not depend on it.
 */
@Injectable()
export class DaysOffService {
  private readonly listeners: DaysOffChanged[] = [];

  constructor(private readonly jobHistory: JobHistoryService) {}

  onChange(listener: DaysOffChanged): void {
    this.listeners.push(listener);
  }

  /**
   * Sets the days off from a day on (default today, or the joining date of
   * someone who has not started); null gives those of the shift. What was
   * set for that day and later goes. The employee row must be locked.
   */
  async set(
    tx: Tx,
    employee: { userId: string; joiningDate: Date },
    weekendDays: readonly WeekdayName[] | null,
    from: string | undefined,
    actorId: string,
  ): Promise<void> {
    const { userId: employeeId, joiningDate } = employee;
    const today = this.jobHistory.today();
    const startDate = from
      ? fromCalendarDate(from)
      : joiningDate > today
        ? joiningDate
        : today;
    const error = daysOffDateError(startDate, joiningDate, today);
    if (error) throw new BadRequestException(error);

    const rows = await tx.employeeDaysOff.findMany({
      where: { employeeId },
      ...daysOffSelect,
    });
    const earlier = rows.filter((row) => row.startDate < startDate);
    const before = daysOffOn(earlier, '9999-12-31');
    const later = rows.slice(earlier.length);
    // The panel sends the whole form: nothing new is no change.
    if (!from && sameDaysOff(daysOffOn(rows, '9999-12-31'), weekendDays)) {
      return;
    }
    if (later.length === 0 && sameDaysOff(before, weekendDays)) return;

    await tx.employeeDaysOff.deleteMany({
      where: { employeeId, startDate: { gte: startDate } },
    });
    if (!sameDaysOff(before, weekendDays)) {
      await tx.employeeDaysOff.create({
        data: {
          employeeId,
          startDate,
          followsShift: weekendDays === null,
          weekendDays: [...(weekendDays ?? [])],
          createdById: actorId,
        },
      });
    }
    for (const listener of this.listeners) {
      await listener(tx, employeeId, startDate);
    }
  }

  /** Days off set from the joining date on follow it to an earlier one. */
  async moveJoiningDate(
    tx: Tx,
    employeeId: string,
    from: Date,
    to: Date,
  ): Promise<void> {
    if (to >= from) return;
    await tx.employeeDaysOff.updateMany({
      where: { employeeId, startDate: from },
      data: { startDate: to },
    });
  }
}
