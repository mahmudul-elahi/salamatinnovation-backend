import { BadRequestException } from '@nestjs/common';

/** 24-hour `HH:mm`, e.g. `08:00`, `22:30`. */
export const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const MINUTES_PER_DAY = 24 * 60;

/**
 * Prisma maps a TIME column to a Date on 1970-01-01 in UTC; only the time
 * part is stored. These convert between that and `HH:mm`.
 */
export function toTimeColumn(timeOfDay: string): Date {
  return new Date(`1970-01-01T${timeOfDay}:00.000Z`);
}

export function fromTimeColumn(value: Date): string {
  return value.toISOString().slice(11, 16);
}

function minutesOf(timeOfDay: string): number {
  const [hours, minutes] = timeOfDay.split(':').map(Number);
  return hours * 60 + minutes;
}

/** Length of a shift; an end before the start runs past midnight. */
export function shiftLength(
  startTime: string,
  endTime: string,
): { durationMinutes: number; crossesMidnight: boolean } {
  const start = minutesOf(startTime);
  const end = minutesOf(endTime);
  return {
    durationMinutes: (end - start + MINUTES_PER_DAY) % MINUTES_PER_DAY,
    crossesMidnight: end < start,
  };
}

export function assertShiftTimes(startTime: string, endTime: string): void {
  if (startTime === endTime) {
    throw new BadRequestException('startTime and endTime must differ.');
  }
}
