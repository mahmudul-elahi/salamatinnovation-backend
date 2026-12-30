import type { Prisma } from '@prisma/client';
import { fileLinkSelect } from '../files/files.service.js';
import { activeBranchesInclude } from '../users/users.service.js';
import { daysOffSelect } from './days-off.js';
import type { EmployeeDto } from './dto/employee.dto.js';
import { fromTimeColumn, WEEKDAYS } from './work-shift-time.js';

/** What every employee read loads: the account, its role and the lookups. */
export const employeeInclude = {
  user: {
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      isActive: true,
      deletedAt: true,
      role: {
        select: {
          id: true,
          name: true,
          permissions: { select: { permission: { select: { name: true } } } },
        },
      },
      branches: activeBranchesInclude,
    },
  },
  department: { select: { id: true, name: true } },
  designation: { select: { id: true, name: true } },
  status: { select: { id: true, label: true, code: true } },
  workShift: {
    select: {
      id: true,
      name: true,
      type: true,
      startTime: true,
      endTime: true,
    },
  },
  photo: { select: fileLinkSelect },
  // The last change; none starts in the future.
  daysOff: { ...daysOffSelect, orderBy: { startDate: 'desc' }, take: 1 },
  // The current status row: when the employee got their present status.
  jobHistory: {
    where: { type: 'STATUS', endDate: null },
    select: { startDate: true },
    take: 1,
  },
} satisfies Prisma.EmployeeInclude;

export type EmployeeRow = Prisma.EmployeeGetPayload<{
  include: typeof employeeInclude;
}>;

/** `EMP-0001`, `EMP-0042`, `EMP-12345`. */
export function formatEmployeeCode(employeeNo: number): string {
  return `EMP-${String(employeeNo).padStart(4, '0')}`;
}

/** `EMP-0042`, `emp42` or `42` as an employee number; null otherwise. */
export function parseEmployeeCode(search: string): number | null {
  const match = /^(?:emp-?)?0*(\d{1,9})$/i.exec(search.trim());
  return match ? Number(match[1]) : null;
}

/** How an employee is named in the audit log: "EMP-0004 Farhana Akter". */
export function employeeLabel(row: EmployeeRow): string {
  return `${formatEmployeeCode(row.employeeNo)} ${row.user.name}`;
}

export function toEmployeeDto(
  row: EmployeeRow,
  {
    showSalary,
    photoUrl,
    photoThumbUrl,
  }: {
    showSalary: boolean;
    /** Short-lived links to the photo file and its 128 px copy, made by the caller. */
    photoUrl: string | null;
    photoThumbUrl: string | null;
  },
): EmployeeDto {
  return {
    id: row.userId,
    code: formatEmployeeCode(row.employeeNo),
    name: row.user.name,
    photoUrl,
    photoThumbUrl,
    email: row.user.email,
    phone: row.user.phone,
    gender: row.gender,
    status: row.status,
    statusSince: row.jobHistory[0]
      ? row.jobHistory[0].startDate.toISOString().slice(0, 10)
      : null,
    workShift: row.workShift && {
      id: row.workShift.id,
      name: row.workShift.name,
      type: row.workShift.type,
      startTime: row.workShift.startTime
        ? fromTimeColumn(row.workShift.startTime)
        : null,
      endTime: row.workShift.endTime
        ? fromTimeColumn(row.workShift.endTime)
        : null,
    },
    ...ownDaysOff(row),
    joiningDate: row.joiningDate.toISOString().slice(0, 10),
    salary: showSalary && row.salary ? row.salary.toFixed(2) : null,
    designation: row.designation,
    department: row.department,
    role: row.user.role
      ? { id: row.user.role.id, name: row.user.role.name }
      : null,
    branches: row.user.branches.map((ub) => ub.branch),
    isActive: row.user.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function ownDaysOff({
  daysOff: [row],
}: EmployeeRow): Pick<EmployeeDto, 'weekendDays' | 'weekendDaysSince'> {
  return {
    weekendDays:
      !row || row.followsShift
        ? null
        : WEEKDAYS.filter((day) => row.weekendDays.includes(day)),
    weekendDaysSince: row ? row.startDate.toISOString().slice(0, 10) : null,
  };
}

/** The fields the change history tracks, as people read them. */
export const TRACKED_FIELDS = [
  'name',
  'email',
  'phone',
  'gender',
  'role',
  'status',
  'department',
  'designation',
  'workShift',
  'weekendDays',
  'joiningDate',
  'salary',
  'accountStatus',
  'branches',
  'photo',
] as const;

export type TrackedField = (typeof TRACKED_FIELDS)[number];
export type EmployeeSnapshot = Record<TrackedField, string | null>;

/**
 * Display values, not ids, so the history stays readable after a role is
 * renamed or a shift deleted.
 */
export function snapshotEmployee(row: EmployeeRow): EmployeeSnapshot {
  const shift = row.workShift;
  const { weekendDays, weekendDaysSince } = ownDaysOff(row);
  return {
    name: row.user.name,
    email: row.user.email,
    phone: row.user.phone,
    gender: row.gender,
    role: row.user.role?.name ?? null,
    status: row.status.label,
    department: row.department.name,
    designation: row.designation.name,
    workShift: shift
      ? shift.startTime && shift.endTime
        ? `${shift.name} (${fromTimeColumn(shift.startTime)}-${fromTimeColumn(shift.endTime)})`
        : `${shift.name} (hours per weekday)`
      : null,
    weekendDays: weekendDaysSince
      ? `${weekendDays ? weekendDays.join(', ') || 'None' : 'As the shift'} (from ${weekendDaysSince})`
      : null,
    joiningDate: row.joiningDate.toISOString().slice(0, 10),
    salary: row.salary ? row.salary.toFixed(2) : null,
    accountStatus: row.user.isActive ? 'Active' : 'Inactive',
    branches:
      row.user.branches
        .map((ub) => ub.branch.code)
        .sort()
        .join(', ') || null,
    // The file's id; each upload is a new file.
    photo: row.photoFileId ?? null,
  };
}
