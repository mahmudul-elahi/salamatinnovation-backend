import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { WorkShiftsService } from '../../../../../src/modules/employees/services/work-shifts.service.js';
import type { PrismaService } from '../../../../../src/database/prisma.service.js';

const now = new Date('2026-01-01T00:00:00Z');
const time = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);
const row = (start: string, end: string) => ({
  id: 'shift-1',
  name: 'Night',
  description: null,
  startTime: time(start),
  endTime: time(end),
  createdAt: now,
  updatedAt: now,
  _count: { employees: 2 },
});

describe('WorkShiftsService', () => {
  let workShift: Record<string, ReturnType<typeof vi.fn>>;
  let audit: { record: ReturnType<typeof vi.fn> };
  let service: WorkShiftsService;

  beforeEach(() => {
    workShift = {
      findUnique: vi.fn().mockResolvedValue(row('08:00', '16:00')),
      create: vi.fn(async ({ data }) => ({
        ...row('00:00', '00:01'),
        startTime: data.startTime,
        endTime: data.endTime,
      })),
      update: vi.fn().mockResolvedValue(row('22:00', '06:00')),
    };
    const prisma = {
      workShift,
      $transaction: vi.fn(async (fn) => fn(prisma)),
    };
    audit = { record: vi.fn() };
    service = new WorkShiftsService(
      prisma as unknown as PrismaService,
      audit as never,
    );
  });

  it('stores HH:mm as TIME values and returns them with the length', async () => {
    const shift = await service.create({
      name: 'Night',
      startTime: '22:00',
      endTime: '06:00',
    });

    expect(workShift.create.mock.calls[0][0].data).toMatchObject({
      startTime: time('22:00'),
      endTime: time('06:00'),
    });
    expect(shift).toMatchObject({
      startTime: '22:00',
      endTime: '06:00',
      durationMinutes: 480,
      crossesMidnight: true,
      employeeCount: 2,
    });
  });

  it('rejects equal start and end times', async () => {
    await expect(
      service.create({ name: 'X', startTime: '09:00', endTime: '09:00' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('checks a partial update against the stored other end', async () => {
    // Stored 08:00-16:00: moving only the start to 16:00 would make it empty.
    await expect(
      service.update('shift-1', { startTime: '16:00' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(workShift.update).not.toHaveBeenCalled();

    await service.update('shift-1', { endTime: '17:00' });
    expect(workShift.update.mock.calls[0][0].data).toEqual({
      name: undefined,
      description: undefined,
      startTime: undefined,
      endTime: time('17:00'),
    });
  });

  it('audits creation with readable times', async () => {
    await service.create({
      name: 'Night',
      startTime: '22:00',
      endTime: '06:00',
    });
    expect(audit.record.mock.calls[0][0]).toMatchObject({
      entityType: 'WorkShift',
      action: 'CREATED',
      after: { name: 'Night', startTime: '22:00', endTime: '06:00' },
    });
  });
});
