import { PrismaClient } from '@prisma/client';

export const DEMO_DEPARTMENTS = [
  { name: 'Sales', description: 'Front-of-store sales and checkout' },
  { name: 'Operations', description: 'Store management and daily operations' },
  { name: 'Inventory', description: 'Receiving, stock counts and transfers' },
  { name: 'Accounts', description: 'Finance, payroll and reporting' },
  {
    name: 'Human Resources',
    description: 'Hiring, staff records and payroll input',
  },
] as const;

export const DEMO_DESIGNATIONS = [
  { name: 'Store Manager', description: 'Runs a branch' },
  { name: 'Cashier', description: 'Operates the point of sale' },
  { name: 'Sales Associate', description: 'Assists customers on the floor' },
  { name: 'Inventory Clerk', description: 'Handles stock' },
  { name: 'Accountant', description: 'Keeps the books' },
  { name: 'HR Manager', description: 'Runs hiring and staff records' },
] as const;

/**
 * The default statuses. Also created by migration for existing databases, so
 * they are seeded everywhere, production included.
 */
export const DEFAULT_EMPLOYEE_STATUSES = [
  { label: 'Permanent', code: 'PERMANENT' },
  { label: 'Probation', code: 'PROBATION' },
] as const;

export const DEMO_WORK_SHIFTS = [
  {
    name: 'Showroom',
    startTime: '10:00',
    endTime: '21:00',
    description: 'On the showroom floor during opening hours',
  },
  {
    name: 'Morning',
    startTime: '08:00',
    endTime: '16:00',
    description: 'Opening shift',
  },
  {
    name: 'Evening',
    startTime: '14:00',
    endTime: '22:00',
    description: 'Closing shift',
  },
] as const;

export type DefaultEmployeeStatus =
  (typeof DEFAULT_EMPLOYEE_STATUSES)[number]['code'];
export type DemoWorkShift = (typeof DEMO_WORK_SHIFTS)[number]['name'];
export type DemoDepartment = (typeof DEMO_DEPARTMENTS)[number]['name'];
export type DemoDesignation = (typeof DEMO_DESIGNATIONS)[number]['name'];

export interface SeededOrgUnits {
  departments: Record<DemoDepartment, { id: string }>;
  designations: Record<DemoDesignation, { id: string }>;
  statuses: Record<DefaultEmployeeStatus, { id: string }>;
  workShifts: Record<DemoWorkShift, { id: string }>;
}

/**
 * Idempotent: creates the default employee statuses if missing (matched by
 * code). Runs in every environment; renamed labels are kept.
 */
export async function seedEmployeeStatuses(
  prisma: PrismaClient,
): Promise<SeededOrgUnits['statuses']> {
  const statuses = {} as SeededOrgUnits['statuses'];
  for (const { label, code } of DEFAULT_EMPLOYEE_STATUSES) {
    statuses[code] = await prisma.employeeStatus.upsert({
      where: { code },
      update: {},
      create: { label, code },
    });
  }
  return statuses;
}

/**
 * Idempotent: creates each demo department, designation and work shift if
 * missing (local development only).
 */
export async function seedOrgUnits(
  prisma: PrismaClient,
  statuses: SeededOrgUnits['statuses'],
): Promise<SeededOrgUnits> {
  console.log('[SEED] Seeding departments, designations and work shifts...');
  const departments = {} as SeededOrgUnits['departments'];
  for (const { name, description } of DEMO_DEPARTMENTS) {
    departments[name] = await prisma.department.upsert({
      where: { name },
      update: {},
      create: { name, description },
    });
  }
  const designations = {} as SeededOrgUnits['designations'];
  for (const { name, description } of DEMO_DESIGNATIONS) {
    designations[name] = await prisma.designation.upsert({
      where: { name },
      update: {},
      create: { name, description },
    });
  }
  const workShifts = {} as SeededOrgUnits['workShifts'];
  for (const { name, description, startTime, endTime } of DEMO_WORK_SHIFTS) {
    workShifts[name] = await prisma.workShift.upsert({
      where: { name },
      update: {},
      create: {
        name,
        description,
        // TIME columns: only the time of day is stored.
        startTime: new Date(`1970-01-01T${startTime}:00.000Z`),
        endTime: new Date(`1970-01-01T${endTime}:00.000Z`),
      },
    });
  }
  return { departments, designations, statuses, workShifts };
}
