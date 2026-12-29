import {
  AssetAction,
  AssetStatus,
  EventType,
  LeaveAccrual,
  LeaveDuration,
  type PrismaClient,
} from '@prisma/client';

const day = (offset: number) =>
  new Date(
    `${new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`,
  );

/**
 * Demo leave, holidays, an event, an announcement and an asset for local
 * development. Each part is skipped once its table has rows; the nightly job
 * (or POST /leave/grant) grants the leave.
 */
export async function seedHr(prisma: PrismaClient): Promise<void> {
  const [admin, cashier] = await Promise.all([
    prisma.user.findFirst({ where: { isSuperAdmin: true } }),
    prisma.employee.findFirst({
      where: { user: { email: 'cashier@salamatinnovation.com' } },
    }),
  ]);
  console.log('[SEED] Seeding demo leave, holidays and assets...');

  if ((await prisma.leaveType.count()) === 0) {
    await prisma.leaveType.createMany({
      data: [
        {
          name: 'Casual leave',
          isPaid: true,
          accrual: LeaveAccrual.YEARLY,
          days: 10,
          prorate: true,
        },
        {
          name: 'Sick leave',
          isPaid: true,
          accrual: LeaveAccrual.YEARLY,
          days: 14,
          carryForward: true,
        },
        { name: 'Unpaid leave', isPaid: false, days: 0 },
      ],
    });
  }
  const sick = await prisma.leaveType.findUnique({
    where: { name: 'Sick leave' },
  });
  if (cashier && sick && (await prisma.leaveRequest.count()) === 0) {
    await prisma.leaveRequest.create({
      data: {
        employeeId: cashier.userId,
        leaveTypeId: sick.id,
        duration: LeaveDuration.SINGLE_DAY,
        startDate: day(5),
        endDate: day(5),
        days: 1,
        note: 'Dentist appointment.',
      },
    });
  }

  if ((await prisma.holiday.count()) === 0) {
    const holiday = (name: string, date: string) => ({
      name,
      startDate: new Date(`${date}T00:00:00Z`),
      endDate: new Date(`${date}T00:00:00Z`),
      repeatsYearly: true,
    });
    await prisma.holiday.createMany({
      data: [
        holiday('International Mother Language Day', '2026-02-21'),
        holiday('Independence Day', '2026-03-26'),
        holiday('May Day', '2026-05-01'),
        holiday('Victory Day', '2026-12-16'),
      ],
    });
  }

  if ((await prisma.companyEvent.count()) === 0) {
    const startsAt = new Date(day(7).getTime() + 4 * 3_600_000);
    await prisma.companyEvent.create({
      data: {
        type: EventType.TRAINING,
        title: 'New phone line-up training',
        startsAt,
        endsAt: new Date(startsAt.getTime() + 2 * 3_600_000),
        location: 'Gulshan showroom',
        capacity: 20,
        mealOptions: ['Chicken', 'Beef', 'Vegetarian'],
        rsvps: cashier
          ? { create: { employeeId: cashier.userId, mealChoice: 'Chicken' } }
          : undefined,
        notifiedAt: new Date(),
        createdById: admin?.id,
      },
    });
  }
  if ((await prisma.announcement.count()) === 0) {
    await prisma.announcement.create({
      data: {
        title: 'Attendance is now online',
        description: 'Punch in and out from your own account.',
        publishDate: day(0),
        acknowledgementRequired: true,
        notifiedAt: new Date(),
        createdById: admin?.id,
      },
    });
  }

  if (cashier && (await prisma.assetCategory.count()) === 0) {
    await prisma.assetCategory.create({
      data: {
        name: 'Tablets',
        prefix: 'TAB-',
        lastNumber: 1,
        lifespanMonths: 36,
        assets: {
          create: {
            code: 'TAB-0001',
            name: 'Galaxy Tab A9 (counter)',
            purchaseDate: day(-180),
            purchaseCost: 24000,
            status: AssetStatus.ASSIGNED,
            holderId: cashier.userId,
            history: {
              create: [
                {
                  action: AssetAction.PURCHASED,
                  date: day(-180),
                  cost: 24000,
                  createdById: admin?.id,
                  createdAt: day(-180),
                },
                {
                  action: AssetAction.ASSIGNED,
                  date: day(-30),
                  employeeId: cashier.userId,
                  createdById: admin?.id,
                  createdAt: day(-30),
                },
              ],
            },
          },
        },
      },
    });
  }
}
