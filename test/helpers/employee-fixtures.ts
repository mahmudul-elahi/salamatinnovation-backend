import { Prisma } from '@prisma/client';
import type { EmployeeRow } from '../../src/modules/employees/employee-row.js';

const time = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);

/** An employee as `employeeInclude` loads it, for unit tests. */
export function makeEmployeeRow(
  overrides: Partial<EmployeeRow> = {},
): EmployeeRow {
  const now = new Date('2026-01-01T00:00:00Z');
  return {
    userId: 'emp-1',
    employeeNo: 7,
    gender: 'FEMALE',
    statusId: 'status-probation',
    workShiftId: 'shift-1',
    photoFileId: null,
    photo: null,
    joiningDate: new Date('2026-09-01T00:00:00Z'),
    salary: new Prisma.Decimal('22000'),
    designationId: 'des-1',
    departmentId: 'dep-1',
    createdAt: now,
    updatedAt: now,
    designation: { id: 'des-1', name: 'Cashier' },
    department: { id: 'dep-1', name: 'Sales' },
    status: { id: 'status-probation', label: 'Probation', code: 'PROBATION' },
    daysOff: [],
    jobHistory: [{ startDate: new Date('2026-09-01T00:00:00Z') }],
    workShift: {
      id: 'shift-1',
      name: 'Morning',
      type: 'REGULAR',
      startTime: time('08:00'),
      endTime: time('16:00'),
    },
    user: {
      id: 'emp-1',
      name: 'Nusrat Jahan',
      email: 'nusrat@example.com',
      phone: null,
      isActive: true,
      deletedAt: null,
      role: { id: 'role-cashier', name: 'Cashier', permissions: [] },
      branches: [
        { branch: { id: 'b2', code: 'GUL-01', name: 'Gulshan' } },
        { branch: { id: 'b1', code: 'DHN-01', name: 'Dhanmondi' } },
      ],
    },
    ...overrides,
  } as EmployeeRow;
}
