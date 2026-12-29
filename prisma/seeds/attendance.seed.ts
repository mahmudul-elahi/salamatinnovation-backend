import {
  CorrectionType,
  type PrismaClient,
  PunchBehavior,
} from '@prisma/client';
import {
  localClock,
  wallClock,
} from '../../src/modules/attendance/attendance-rules.js';

const ZONE = 'Asia/Dhaka';
const LUNCH = 'Lunch';

/** The last days of the demo cashier (Showroom shift, 10:00 to 21:00). */
const DAYS = [
  { ago: 3, in: '09:52', out: '21:04', behavior: PunchBehavior.EARLY },
  { ago: 2, in: '10:06', out: '21:30', behavior: PunchBehavior.REGULAR },
  // Forgot to punch out: the correction asks for it.
  { ago: 1, in: '10:27', out: null, behavior: PunchBehavior.LATE },
];

/**
 * Demo attendance for local development: three days of the cashier, their
 * lunch breaks and a waiting correction, skipped once there is any; and a
 * shift swap with the manager that waits for an answer.
 */
export async function seedAttendance(prisma: PrismaClient): Promise<void> {
  await seedShiftSwap(prisma);
  const [cashier, shift, branch, existing] = await Promise.all([
    prisma.user.findUnique({
      where: { email: 'cashier@salamatinnovation.com' },
      select: { id: true, employee: { select: { userId: true } } },
    }),
    prisma.workShift.findFirst({ where: { name: 'Showroom' } }),
    prisma.branch.findUnique({ where: { code: 'GUL-01' } }),
    prisma.attendanceDay.count(),
  ]);
  if (!cashier?.employee || !shift || !branch) {
    console.log('[SEED] Demo cashier or shift missing; skipping attendance.');
    return;
  }
  if (existing > 0) return;
  console.log('[SEED] Seeding demo attendance...');
  const employeeId = cashier.id;

  await prisma.$transaction(async (tx) => {
    const lunch =
      (await tx.breakTime.findFirst({ where: { name: LUNCH } })) ??
      (await tx.breakTime.create({
        data: { name: LUNCH, durationMinutes: 45 },
      }));
    await tx.workShiftBreak.createMany({
      data: [{ workShiftId: shift.id, breakTimeId: lunch.id }],
      skipDuplicates: true,
    });
    for (const day of DAYS) {
      const { day: date } = localClock(
        ZONE,
        new Date(Date.now() - day.ago * 86_400_000),
      );
      const at = (time: string) => wallClock(ZONE, date, time);
      const { sessions } = await tx.attendanceDay.create({
        data: {
          employeeId,
          date: new Date(`${date}T00:00:00Z`),
          branchId: branch.id,
          workShiftId: shift.id,
          scheduledMinutes: 11 * 60,
          behavior: day.behavior,
          sessions: {
            create: { inAt: at(day.in), outAt: day.out && at(day.out) },
          },
          breaks: {
            create: {
              breakTimeId: lunch.id,
              startedAt: at('14:00'),
              endedAt: at('14:40'),
            },
          },
        },
        include: { sessions: true },
      });
      if (!day.out) {
        await tx.attendanceCorrection.create({
          data: {
            employeeId,
            date: new Date(`${date}T00:00:00Z`),
            type: CorrectionType.MISSING_PUNCH,
            sessionId: sessions[0].id,
            outAt: at('21:05'),
            note: 'Forgot to punch out after closing.',
          },
        });
      }
    }
  });
}

async function seedShiftSwap(prisma: PrismaClient): Promise<void> {
  if ((await prisma.shiftSwap.count()) > 0) return;
  const byEmail = (email: string) =>
    prisma.employee.findFirst({
      where: { user: { email } },
      select: { userId: true, workShiftId: true },
    });
  const [cashier, manager] = await Promise.all([
    byEmail('cashier@salamatinnovation.com'),
    byEmail('manager@salamatinnovation.com'),
  ]);
  if (!cashier?.workShiftId || !manager?.workShiftId) return;
  if (cashier.workShiftId === manager.workShiftId) return;
  const { day } = localClock(ZONE, new Date(Date.now() + 4 * 86_400_000));
  await prisma.shiftSwap.create({
    data: {
      date: new Date(`${day}T00:00:00Z`),
      employeeId: cashier.userId,
      employeeShiftId: cashier.workShiftId,
      otherEmployeeId: manager.userId,
      otherShiftId: manager.workShiftId,
      reason: 'My sister gets married that evening.',
      requestedById: cashier.userId,
    },
  });
}
