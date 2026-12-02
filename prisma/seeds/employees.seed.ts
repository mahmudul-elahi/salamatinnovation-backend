import { PrismaClient, type Gender } from '@prisma/client';
import { hash } from '@node-rs/bcrypt';
import type { SeededRoles } from './roles.seed.js';
import type { DemoBranchCode, SeededBranches } from './branches.seed.js';
import type {
  DefaultEmployeeStatus,
  DemoDepartment,
  DemoDesignation,
  DemoWorkShift,
  SeededOrgUnits,
} from './org-units.seed.js';

interface EmployeeSeed {
  email: string;
  password: string;
  name: string;
  phone: string;
  role: keyof SeededRoles;
  branches: DemoBranchCode[];
  gender: Gender;
  status: DefaultEmployeeStatus;
  workShift?: DemoWorkShift;
  joiningDate: string;
  salary: string;
  department: DemoDepartment;
  designation: DemoDesignation;
}

/** Demo staff; the super admin is created by super-admin.seed.ts. */
export const DEMO_EMPLOYEES: EmployeeSeed[] = [
  {
    email: 'manager@salamatinnovation.com',
    password: 'Manager@123456',
    name: 'Karim Hossain',
    phone: '+8801700000001',
    role: 'Store Manager',
    branches: ['GUL-01', 'DHN-01'],
    gender: 'MALE',
    status: 'PERMANENT',
    workShift: 'Morning',
    joiningDate: '2024-03-01',
    salary: '55000.00',
    department: 'Operations',
    designation: 'Store Manager',
  },
  {
    email: 'cashier@salamatinnovation.com',
    password: 'Cashier@123456',
    name: 'Nusrat Jahan',
    phone: '+8801700000002',
    role: 'Cashier',
    branches: ['GUL-01'],
    gender: 'FEMALE',
    status: 'PROBATION',
    workShift: 'Showroom',
    joiningDate: '2026-09-01',
    salary: '22000.00',
    department: 'Sales',
    designation: 'Cashier',
  },
  {
    email: 'accountant@salamatinnovation.com',
    password: 'Accountant@123456',
    name: 'Tanvir Ahmed',
    phone: '+8801700000003',
    role: 'Accountant',
    // Home branch; the Accountant role works in every branch anyway.
    branches: ['GUL-01'],
    gender: 'MALE',
    status: 'PERMANENT',
    joiningDate: '2023-07-15',
    salary: '60000.00',
    department: 'Accounts',
    designation: 'Accountant',
  },
  {
    email: 'hr@salamatinnovation.com',
    password: 'Hr@1234567',
    name: 'Farhana Akter',
    phone: '+8801700000004',
    role: 'HR Manager',
    // Home branch; the HR Manager role works in every branch anyway.
    branches: ['GUL-01'],
    gender: 'FEMALE',
    status: 'PERMANENT',
    workShift: 'Morning',
    joiningDate: '2023-01-10',
    salary: '65000.00',
    department: 'Human Resources',
    designation: 'HR Manager',
  },
];

/**
 * Idempotent: creates the demo employees (account + HR profile) if missing,
 * and adds missing branch assignments and profiles. Existing data is left as
 * it is, since it is managed at runtime.
 */
export async function seedEmployees(
  prisma: PrismaClient,
  roles: SeededRoles,
  branches: SeededBranches,
  { departments, designations, statuses, workShifts }: SeededOrgUnits,
) {
  console.log('[SEED] Seeding demo employees...');

  for (const seed of DEMO_EMPLOYEES) {
    const user = await prisma.user.upsert({
      where: { email: seed.email },
      update: {},
      create: {
        email: seed.email,
        name: seed.name,
        phone: seed.phone,
        password: await hash(seed.password),
        roleId: roles[seed.role].id,
      },
    });

    await prisma.userBranch.createMany({
      data: seed.branches.map((code) => ({
        userId: user.id,
        branchId: branches[code].id,
      })),
      skipDuplicates: true,
    });

    await prisma.employee.upsert({
      where: { userId: user.id },
      update: {},
      create: {
        userId: user.id,
        gender: seed.gender,
        statusId: statuses[seed.status].id,
        workShiftId: seed.workShift ? workShifts[seed.workShift].id : null,
        joiningDate: new Date(`${seed.joiningDate}T00:00:00.000Z`),
        salary: seed.salary,
        departmentId: departments[seed.department].id,
        designationId: designations[seed.designation].id,
      },
    });
    await seedJobHistory(prisma, user.id);
    console.log(
      `[SEED] Employee seeded: ${user.email} (branches: ${seed.branches.join(', ')})`,
    );
  }
}

/**
 * Gives an employee without job history its first rows (current
 * department, designation, status and salary from the joining date), as the
 * API does for a new employee.
 */
async function seedJobHistory(prisma: PrismaClient, employeeId: string) {
  if ((await prisma.employeeJobHistory.count({ where: { employeeId } })) > 0) {
    return;
  }
  const employee = await prisma.employee.findUniqueOrThrow({
    where: { userId: employeeId },
    include: { department: true, designation: true, status: true },
  });
  const startDate = employee.joiningDate;
  await prisma.employeeJobHistory.createMany({
    data: [
      {
        employeeId,
        type: 'DEPARTMENT',
        refId: employee.departmentId,
        label: employee.department.name,
        startDate,
      },
      {
        employeeId,
        type: 'DESIGNATION',
        refId: employee.designationId,
        label: employee.designation.name,
        startDate,
      },
      {
        employeeId,
        type: 'STATUS',
        refId: employee.statusId,
        label: employee.status.label,
        startDate,
      },
      ...(employee.salary
        ? [
            {
              employeeId,
              type: 'SALARY' as const,
              amount: employee.salary,
              startDate,
            },
          ]
        : []),
    ],
  });
}
