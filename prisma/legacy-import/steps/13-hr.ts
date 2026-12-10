import { randomUUID } from 'node:crypto';
import {
  AttendanceStatus,
  LeaveAccrual,
  LeaveDuration,
  LeaveGrantKind,
  LeaveStatus,
  PunchBehavior,
  type Prisma,
} from '@prisma/client';
import { scheduledMinutes } from '../../../src/modules/attendance/attendance-rules.js';
import { toCalendarDate } from '../../../src/common/time/calendar-date.js';
import { toShiftHours } from '../../../src/modules/employees/services/work-shifts.service.js';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';

const STATUS: Record<string, AttendanceStatus> = {
  approved: AttendanceStatus.APPROVED,
  pending: AttendanceStatus.PENDING,
  rejected: AttendanceStatus.REJECTED,
  cancelled: AttendanceStatus.CANCELLED,
};
const BEHAVIOR: Record<string, PunchBehavior> = {
  early: PunchBehavior.EARLY,
  regular: PunchBehavior.REGULAR,
  late: PunchBehavior.LATE,
};
const LEAVE_STATUS: Record<string, LeaveStatus> = {
  pending: LeaveStatus.PENDING,
  approved: LeaveStatus.APPROVED,
  rejected: LeaveStatus.REJECTED,
  cancelled: LeaveStatus.CANCELLED,
};
const DURATION: Record<string, LeaveDuration> = {
  single_day: LeaveDuration.SINGLE_DAY,
  half_day: LeaveDuration.HALF_DAY,
  multi_day: LeaveDuration.MULTI_DAY,
  hours: LeaveDuration.HOURS,
};

const json = (v: unknown): Prisma.InputJsonValue | undefined => {
  if (typeof v !== 'string' || !v) return undefined;
  try {
    return JSON.parse(v) as Prisma.InputJsonValue;
  } catch {
    return { raw: v };
  }
};

/**
 * Attendance (Laravel keeps about six months: all of it comes in, with
 * each punch and break; selfies with the media step), leave types, the
 * monthly leave each employee was given (Laravel employee_leaves; here a
 * grant is never reduced: used leave is the approved requests), and the
 * leave requests. Shift assignments came with the employees.
 */
export const hrStep: ImportStep = {
  name: 'hr',
  description: 'attendance, leave types, leave grants and requests',
  async run(ctx) {
    await attendance(ctx);
    const types = await leaveTypes(ctx);
    await grants(ctx, types);
    await requests(ctx, types);
  },
};

async function attendance({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('attendances');
  const users = await ids.of('users');
  const shifts = await ids.of('work_shifts');
  const breakTimes = await ids.of('break_times');
  const hours = new Map(
    (await prisma.workShift.findMany({ include: { days: true } })).map((s) => [
      s.id,
      toShiftHours(s),
    ]),
  );
  const employees = new Set(
    (await prisma.employee.findMany({ select: { userId: true } })).map(
      (e) => e.userId,
    ),
  );
  const sessionsOf = new Map<number, Record<string, any>[]>();
  for (const d of await legacy.rows<Record<string, any>>(
    'SELECT * FROM attendance_details ORDER BY id',
  )) {
    sessionsOf.set(d.attendance_id, [
      ...(sessionsOf.get(d.attendance_id) ?? []),
      d,
    ]);
  }
  const breaksOf = new Map<number, Record<string, any>[]>();
  for (const b of await legacy.rows<Record<string, any>>(
    'SELECT * FROM attendance_breaks ORDER BY id',
  )) {
    breaksOf.set(b.attendance_id, [
      ...(breaksOf.get(b.attendance_id) ?? []),
      b,
    ]);
  }
  const days: Prisma.AttendanceDayCreateManyInput[] = [];
  const sessions: Prisma.AttendanceSessionCreateManyInput[] = [];
  // Laravel attendance_details → sessions, for the selfies (media step).
  const sessionPairs: [number, string][] = [];
  const breaks: Prisma.AttendanceBreakCreateManyInput[] = [];
  const pairs: [number, string][] = [];
  for (const a of await legacy.rows<Record<string, any>>(
    'SELECT * FROM attendances ORDER BY id',
  )) {
    if (done.has(String(a.id))) continue;
    const employeeId = users.get(String(a.user_id));
    if (!employeeId || !employees.has(employeeId)) {
      report.problem(
        'Attendance of someone not an employee here: skipped',
        `attendances #${a.id}`,
      );
      continue;
    }
    const day = date(a.in_date)!;
    const workShiftId = a.work_shift_id
      ? (shifts.get(String(a.work_shift_id)) ?? null)
      : null;
    const id = randomUUID();
    days.push({
      id,
      employeeId,
      date: day,
      workShiftId,
      scheduledMinutes: scheduledMinutes(
        workShiftId ? (hours.get(workShiftId) ?? null) : null,
        toCalendarDate(day),
      ),
      status: STATUS[a.status] ?? AttendanceStatus.APPROVED,
      behavior: BEHAVIOR[a.behavior] ?? PunchBehavior.REGULAR,
      createdAt: date(a.created_at) ?? undefined,
    });
    for (const s of sessionsOf.get(a.id) ?? []) {
      const inAt = date(s.in_time);
      if (!inAt) continue;
      const sessionId = randomUUID();
      sessionPairs.push([s.id, sessionId]);
      sessions.push({
        id: sessionId,
        dayId: id,
        inAt,
        outAt: date(s.out_time),
        workFromHome: s.work_from_home === 1,
        inMeta: json(s.in_ip_data),
        outMeta: json(s.out_ip_data),
        inNote: text(s.in_note, 500),
        outNote: text(s.out_note, 500),
      });
    }
    for (const b of breaksOf.get(a.id) ?? []) {
      const startedAt = date(b.started_at);
      if (!startedAt) continue;
      breaks.push({
        dayId: id,
        breakTimeId: b.break_time_id
          ? (breakTimes.get(String(b.break_time_id)) ?? null)
          : null,
        startedAt,
        endedAt: date(b.ended_at),
      });
    }
    pairs.push([a.id, id]);
  }
  for (let i = 0; i < days.length; i += 1000) {
    await prisma.attendanceDay.createMany({ data: days.slice(i, i + 1000) });
  }
  for (let i = 0; i < sessions.length; i += 1000) {
    await prisma.attendanceSession.createMany({
      data: sessions.slice(i, i + 1000),
    });
  }
  await prisma.attendanceBreak.createMany({ data: breaks });
  await ids.setMany('attendances', pairs);
  await ids.setMany('attendance_details', sessionPairs);
  report.count('attendance days', days.length);
  report.count('attendance punches', sessions.length);
  report.count('attendance breaks', breaks.length);
}

async function leaveTypes({ prisma, legacy, ids, report }: ImportContext) {
  const map = await ids.of('leave_types');
  for (const t of await legacy.rows<{
    id: number;
    name: string;
    type: string;
    day: string;
    enable: number;
  }>('SELECT * FROM leave_types ORDER BY id')) {
    if (map.has(String(t.id))) continue;
    const name = text(t.name, 100) ?? `Leave ${t.id}`;
    const row = await prisma.leaveType.upsert({
      where: { name },
      create: {
        name,
        isPaid: t.type === 'paid',
        accrual: LeaveAccrual.MONTHLY,
        days: String(t.day ?? 0),
        isEnabled: t.enable === 1,
      },
      update: {},
    });
    await ids.set('leave_types', t.id, row.id);
    report.count('leave types');
  }
  return map;
}

/** Laravel's monthly rows: the type's days for that month (never reduced here). */
async function grants(
  { prisma, legacy, ids, report }: ImportContext,
  types: Map<string, string>,
) {
  const users = await ids.of('users');
  const perMonth = new Map(
    (
      await legacy.rows<{ id: number; day: string }>(
        'SELECT id, day FROM leave_types',
      )
    ).map((t) => [String(t.id), String(t.day ?? 0)]),
  );
  const data: Prisma.LeaveGrantCreateManyInput[] = [];
  for (const g of await legacy.rows<{
    employee_id: number;
    leave_type_id: number;
    start_date: Date;
  }>(
    'SELECT employee_id, leave_type_id, start_date FROM employee_leaves ORDER BY id',
  )) {
    const employeeId = users.get(String(g.employee_id));
    const leaveTypeId = types.get(String(g.leave_type_id));
    const periodStart = date(g.start_date);
    if (!employeeId || !leaveTypeId || !periodStart) continue;
    data.push({
      employeeId,
      leaveTypeId,
      kind: LeaveGrantKind.ACCRUAL,
      periodStart,
      days: perMonth.get(String(g.leave_type_id)) ?? '0',
      note: 'Old system',
    });
  }
  const { count } = await prisma.leaveGrant.createMany({
    data,
    skipDuplicates: true,
  });
  report.count('leave grants', count);
}

async function requests(
  { prisma, legacy, ids, report }: ImportContext,
  types: Map<string, string>,
) {
  const done = await ids.of('leave_requests');
  const users = await ids.of('users');
  for (const r of await legacy.rows<Record<string, any>>(
    'SELECT * FROM leave_requests ORDER BY id',
  )) {
    if (done.has(String(r.id))) continue;
    const employeeId = users.get(String(r.user_id));
    const leaveTypeId = types.get(String(r.leave_type_id));
    const duration = DURATION[r.leave_duration] ?? LeaveDuration.SINGLE_DAY;
    const startDate = date(r.start_date) ?? date(r.date);
    const endDate = date(r.end_date) ?? startDate;
    if (!employeeId || !leaveTypeId || !startDate || !endDate) {
      report.problem(
        'Leave request of someone or a type not imported: skipped',
        `#${r.id}`,
      );
      continue;
    }
    // Half days and hours take half a day (the app's rule); whole days count each day.
    const whole =
      Math.round((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1;
    const days =
      duration === LeaveDuration.HALF_DAY || duration === LeaveDuration.HOURS
        ? '0.5'
        : String(Math.max(1, whole));
    const row = await prisma.leaveRequest.create({
      data: {
        employeeId,
        leaveTypeId,
        duration,
        startDate,
        endDate,
        startTime: text(r.start_time, 5),
        endTime: text(r.end_time, 5),
        days,
        note: text(r.note, 1000),
        status: LEAVE_STATUS[r.status] ?? LeaveStatus.PENDING,
        createdAt: date(r.created_at) ?? undefined,
      },
    });
    await ids.set('leave_requests', r.id, row.id);
    report.count('leave requests');
  }
}
