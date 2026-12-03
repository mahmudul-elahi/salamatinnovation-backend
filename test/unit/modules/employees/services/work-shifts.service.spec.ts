import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { WorkShiftsService } from '../../../../../src/modules/employees/services/work-shifts.service.js';
import type { PrismaService } from '../../../../../src/database/prisma.service.js';

const now = new Date('2026-01-01T00:00:00Z');
const time = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);

/** A shift as the service loads it. */
const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'shift-1',
  name: 'Night',
  type: 'REGULAR',
  description: null,
  startTime: time('08:00'),
  endTime: time('16:00'),
  weekendDays: ['FRIDAY'],
  days: [] as { weekday: string; startTime: Date; endTime: Date }[],
  breaks: [{ breakTime: { id: 'b1', name: 'Lunch', durationMinutes: 30 } }],
  departments: [{ department: { id: 'd1', name: 'Sales' } }],
  createdAt: now,
  updatedAt: now,
  _count: { employees: 2 },
  ...overrides,
});

describe('WorkShiftsService', () => {
  let prisma: Record<string, any>;
  let audit: { record: ReturnType<typeof vi.fn> };
  let service: WorkShiftsService;

  beforeEach(() => {
    prisma = {
      workShift: {
        findUnique: vi.fn().mockResolvedValue(row()),
        findUniqueOrThrow: vi.fn().mockResolvedValue(row()),
        // Echoes what was written, so responses show the stored shape.
        create: vi.fn(async ({ data }) =>
          row({
            type: data.type,
            startTime: data.startTime,
            endTime: data.endTime,
            weekendDays: data.weekendDays,
            days: data.days.create,
          }),
        ),
        update: vi.fn(),
      },
      workShiftDay: { deleteMany: vi.fn(), createMany: vi.fn() },
      workShiftBreak: { deleteMany: vi.fn(), createMany: vi.fn() },
      departmentWorkShift: { deleteMany: vi.fn(), createMany: vi.fn() },
      breakTime: { count: vi.fn(async ({ where }) => where.id.in.length) },
      department: { count: vi.fn(async ({ where }) => where.id.in.length) },
      $transaction: vi.fn(async (fn) => fn(prisma)),
    };
    audit = { record: vi.fn() };
    service = new WorkShiftsService(
      prisma as unknown as PrismaService,
      audit as never,
    );
  });

  describe('regular shifts', () => {
    it('store HH:mm as TIME values and return the day and week length', async () => {
      const shift = await service.create({
        name: 'Night',
        startTime: '22:00',
        endTime: '06:00',
        weekendDays: ['FRIDAY'],
      });

      expect(prisma.workShift.create.mock.calls[0][0].data).toMatchObject({
        type: 'REGULAR',
        startTime: time('22:00'),
        endTime: time('06:00'),
        weekendDays: ['FRIDAY'],
      });
      expect(shift).toMatchObject({
        type: 'REGULAR',
        startTime: '22:00',
        endTime: '06:00',
        durationMinutes: 480,
        crossesMidnight: true,
        // Six working days of eight hours.
        weeklyMinutes: 6 * 480,
        days: [],
        employeeCount: 2,
      });
    });

    it('need both times, different from each other, and no days', async () => {
      for (const dto of [
        { name: 'X', startTime: '09:00', endTime: '09:00' },
        { name: 'X', startTime: '09:00' },
        {
          name: 'X',
          startTime: '09:00',
          endTime: '17:00',
          days: [{ weekday: 'MONDAY', startTime: '09:00', endTime: '17:00' }],
        },
      ]) {
        await expect(service.create(dto as never)).rejects.toBeInstanceOf(
          BadRequestException,
        );
      }
      expect(prisma.workShift.create).not.toHaveBeenCalled();
    });

    it('check a partial update against the stored other end', async () => {
      // Stored 08:00-16:00: moving only the start to 16:00 would make it empty.
      await expect(
        service.update('shift-1', { startTime: '16:00' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.workShift.update).not.toHaveBeenCalled();

      await service.update('shift-1', { endTime: '17:00' });
      expect(prisma.workShift.update.mock.calls[0][0].data).toMatchObject({
        type: 'REGULAR',
        startTime: time('08:00'),
        endTime: time('17:00'),
      });
    });
  });

  describe('scheduled shifts', () => {
    const days = [
      { weekday: 'MONDAY', startTime: '10:00', endTime: '18:00' },
      { weekday: 'SUNDAY', startTime: '09:00', endTime: '13:00' },
    ] as const;

    it('keep hours per weekday, Sunday first, and none on the shift', async () => {
      const shift = await service.create({
        name: 'Showroom',
        type: 'SCHEDULED',
        days: [...days],
      } as never);

      const data = prisma.workShift.create.mock.calls[0][0].data;
      expect(data).toMatchObject({
        type: 'SCHEDULED',
        startTime: null,
        endTime: null,
      });
      expect(data.days.create).toEqual([
        { weekday: 'MONDAY', startTime: time('10:00'), endTime: time('18:00') },
        { weekday: 'SUNDAY', startTime: time('09:00'), endTime: time('13:00') },
      ]);
      expect(shift).toMatchObject({
        startTime: null,
        durationMinutes: null,
        crossesMidnight: null,
        weeklyMinutes: 8 * 60 + 4 * 60,
      });
      expect(shift.days.map((d) => d.weekday)).toEqual(['SUNDAY', 'MONDAY']);
    });

    it('refuse missing days, a weekday twice, a weekend workday and shift times', async () => {
      const bad = [
        { name: 'X', type: 'SCHEDULED' },
        { name: 'X', type: 'SCHEDULED', days: [] },
        { name: 'X', type: 'SCHEDULED', days: [days[0], days[0]] },
        {
          name: 'X',
          type: 'SCHEDULED',
          days: [days[0]],
          weekendDays: ['MONDAY'],
        },
        {
          name: 'X',
          type: 'SCHEDULED',
          days: [days[0]],
          startTime: '09:00',
        },
      ];
      for (const dto of bad) {
        await expect(service.create(dto as never)).rejects.toBeInstanceOf(
          BadRequestException,
        );
      }
    });

    it('need days when a regular shift becomes scheduled', async () => {
      await expect(
        service.update('shift-1', { type: 'SCHEDULED' } as never),
      ).rejects.toThrow(/needs days/);

      await service.update('shift-1', {
        type: 'SCHEDULED',
        days: [days[0]],
      } as never);
      expect(prisma.workShift.update.mock.calls[0][0].data).toMatchObject({
        type: 'SCHEDULED',
        startTime: null,
        endTime: null,
      });
      expect(prisma.workShiftDay.createMany.mock.calls[0][0].data).toEqual([
        {
          workShiftId: 'shift-1',
          weekday: 'MONDAY',
          startTime: time('10:00'),
          endTime: time('18:00'),
        },
      ]);
    });
  });

  it('replaces breaks and departments only when they are sent, after checking them', async () => {
    await service.update('shift-1', { name: 'Renamed' });
    expect(prisma.workShiftBreak.deleteMany).not.toHaveBeenCalled();
    expect(prisma.departmentWorkShift.deleteMany).not.toHaveBeenCalled();

    await service.update('shift-1', {
      breakTimeIds: ['b2'],
      departmentIds: [],
    });
    expect(prisma.workShiftBreak.createMany.mock.calls[0][0].data).toEqual([
      { workShiftId: 'shift-1', breakTimeId: 'b2' },
    ]);
    expect(prisma.departmentWorkShift.deleteMany).toHaveBeenCalled();

    prisma.breakTime.count.mockResolvedValueOnce(0);
    await expect(
      service.update('shift-1', { breakTimeIds: ['missing'] }),
    ).rejects.toThrow(/Break time not found/);
  });

  it('audits creation with readable values', async () => {
    await service.create({
      name: 'Night',
      startTime: '22:00',
      endTime: '06:00',
      weekendDays: ['FRIDAY'],
    });
    expect(audit.record.mock.calls[0][0]).toMatchObject({
      entityType: 'WorkShift',
      action: 'CREATED',
      after: {
        name: 'Night',
        type: 'Regular',
        startTime: '22:00',
        endTime: '06:00',
        weekendDays: ['Friday'],
        breakTimes: ['Lunch'],
        departments: ['Sales'],
      },
    });
  });
});
