import { ConflictException } from '@nestjs/common';
import { DayClosingStatus, type Prisma } from '@prisma/client';
import { toCalendarDate } from '../../../common/time/calendar-date.js';

type Db = Prisma.TransactionClient;

const key = (branchId: string) => `day-closing:${branchId}`;

/** The last day the branch locked; nothing can be posted up to it. */
export async function lockedThrough(
  db: Db,
  branchId: string,
): Promise<Date | null> {
  const last = await db.dayClosing.findFirst({
    where: { branchId, status: DayClosingStatus.LOCKED },
    orderBy: { date: 'desc' },
    select: { date: true },
  });
  return last?.date ?? null;
}

/**
 * Refuses a posting dated on or before the branch's last locked day. The
 * shared lock makes a day being locked wait for postings under way, and
 * postings wait for it.
 */
export async function assertDayOpen(
  tx: Db,
  branchId: string,
  date: Date,
): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key(branchId)}, 0))::text`;
  const locked = await lockedThrough(tx, branchId);
  if (locked && date <= locked) {
    throw new ConflictException(
      `The books of this branch are closed up to ${toCalendarDate(locked)}, so nothing dated ${toCalendarDate(date)} can be added or changed. Record a correction on a later date, or ask for the day to be reopened.`,
    );
  }
}

/** Keeps postings to the branch out until the transaction ends. */
export async function holdPostings(tx: Db, branchId: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key(branchId)}, 0))::text`;
}
