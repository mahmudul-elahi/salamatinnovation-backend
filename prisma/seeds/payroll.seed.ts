import {
  PayBase,
  PayBasis,
  PayComponentKind,
  PayslipItemType,
  type PrismaClient,
} from '@prisma/client';
import {
  lastPeriod,
  periodName,
} from '../../src/modules/payroll/payroll-period.js';

/**
 * Demo payroll for local development: allowances and deductions, and a
 * draft payrun of the cashier for last month. A draft posts nothing. Each
 * part is skipped once its table has rows.
 */
export async function seedPayroll(prisma: PrismaClient): Promise<void> {
  console.log('[SEED] Seeding demo payroll...');
  if ((await prisma.payComponent.count()) === 0) {
    await prisma.payComponent.createMany({
      data: [
        {
          name: 'Mobile allowance',
          kind: PayComponentKind.ALLOWANCE,
          amount: 500,
        },
        {
          name: 'Provident fund',
          kind: PayComponentKind.STATUTORY,
          base: PayBase.PERCENT_BASIC,
          amount: 5,
        },
        { name: 'Salary advance', kind: PayComponentKind.DEDUCTION },
      ],
    });
  }
  const cashier = await prisma.employee.findFirst({
    where: { user: { email: 'cashier@salamatinnovation.com' } },
    include: {
      department: true,
      user: {
        include: {
          branches: { orderBy: { branch: { code: 'asc' } }, take: 1 },
        },
      },
    },
  });
  const branchId = cashier?.user.branches[0]?.branchId;
  if (!cashier?.salary || !branchId || (await prisma.payrun.count()) > 0) {
    return;
  }
  const period = lastPeriod('MONTHLY', new Date().toISOString().slice(0, 10));
  const dates = {
    periodStart: new Date(period.from),
    periodEnd: new Date(period.to),
  };
  const amount = cashier.salary;
  const days = dates.periodEnd.getUTCDate();
  await prisma.payrun.create({
    data: {
      ...dates,
      name: `Payroll ${periodName(period)}`,
      basis: PayBasis.NONE,
      considerOvertime: false,
      payslips: {
        create: {
          ...dates,
          employeeId: cashier.userId,
          branchId,
          department: cashier.department.name,
          basicSalary: amount,
          netSalary: amount,
          work: {
            days,
            paidDays: 0,
            attendedDays: 0,
            absentDays: 0,
            lateDays: 0,
            scheduledMinutes: 0,
            countedMinutes: 0,
            overtimeMinutes: 0,
          },
          items: {
            create: {
              type: PayslipItemType.BASIC,
              label: 'Basic salary',
              amount,
            },
          },
        },
      },
    },
  });
}
