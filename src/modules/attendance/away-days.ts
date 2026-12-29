import {
  AttendanceMarkCode,
  LeaveDuration,
  LeaveStatus,
  type PrismaClient,
} from '@prisma/client';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../common/time/calendar-date.js';
import {
  type HolidayOnDay,
  holidaysByDay,
  loadHolidays,
} from '../communications/holiday-dates.js';

/** Why someone need not work on a day. */
export interface AwayDay {
  /** A manager's word, over everything else here. */
  mark?: { code: 'A' | 'OFF' | 'H'; note: string | null };
  holiday?: HolidayOnDay;
  leave?: {
    name: string;
    isPaid: boolean;
    /** The whole day, half of it, or some seconds. */
    part: 'full' | 'half' | number;
  };
}

const MARKS = {
  [AttendanceMarkCode.ABSENT]: 'A',
  [AttendanceMarkCode.DAY_OFF]: 'OFF',
  [AttendanceMarkCode.HOLIDAY]: 'H',
} as const;

const minutes = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** Holidays, approved leave and marks of employees between two days. */
export async function loadAwayDays(
  db: Pick<PrismaClient, 'holiday' | 'leaveRequest' | 'attendanceMark'>,
  workers: readonly { userId: string; departmentId: string }[],
  from: string,
  to: string,
): Promise<Map<string, Map<string, AwayDay>>> {
  const employeeId = { in: workers.map((w) => w.userId) };
  const first = fromCalendarDate(from);
  const last = fromCalendarDate(to);
  const [holidays, leaves, marks] = await Promise.all([
    loadHolidays(db, from, to),
    db.leaveRequest.findMany({
      where: {
        employeeId,
        status: LeaveStatus.APPROVED,
        startDate: { lte: last },
        endDate: { gte: first },
      },
      include: { leaveType: { select: { name: true, isPaid: true } } },
    }),
    db.attendanceMark.findMany({
      where: { employeeId, date: { gte: first, lte: last } },
    }),
  ]);

  const result = new Map<string, Map<string, AwayDay>>();
  const at = (id: string, day: string): AwayDay => {
    const own = result.get(id)!;
    const away = own.get(day) ?? {};
    own.set(day, away);
    return away;
  };
  for (const { userId, departmentId } of workers) {
    result.set(userId, new Map());
    for (const [day, holiday] of holidaysByDay(
      holidays,
      from,
      to,
      departmentId,
    )) {
      at(userId, day).holiday = holiday;
    }
  }
  for (const leave of leaves) {
    const part =
      leave.duration === LeaveDuration.HOURS
        ? (minutes(leave.endTime!) - minutes(leave.startTime!)) * 60
        : leave.duration === LeaveDuration.HALF_DAY
          ? 'half'
          : 'full';
    for (
      let day = leave.startDate < first ? first : leave.startDate;
      day <= leave.endDate && day <= last;
      day = new Date(day.getTime() + 86_400_000)
    ) {
      at(leave.employeeId, toCalendarDate(day)).leave = {
        ...leave.leaveType,
        part,
      };
    }
  }
  for (const mark of marks) {
    at(mark.employeeId, toCalendarDate(mark.date)).mark = {
      code: MARKS[mark.code],
      note: mark.note,
    };
  }
  return result;
}
