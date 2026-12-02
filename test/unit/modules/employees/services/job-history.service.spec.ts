import { beforeEach, describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Prisma, type JobHistoryType } from '@prisma/client';
import { fromCalendarDate as d } from '../../../../../src/common/time/calendar-date.js';
import {
  JobHistoryService,
  type JobState,
} from '../../../../../src/modules/employees/services/job-history.service.js';

interface Row {
  id: string;
  employeeId: string;
  type: JobHistoryType;
  refId: string | null;
  label: string | null;
  amount: Prisma.Decimal | null;
  startDate: Date;
  endDate: Date | null;
  createdById: string | null;
}

/** Just enough of `tx.employeeJobHistory` for the service, in memory. */
class FakeHistory {
  rows: Row[] = [];
  private next = 1;

  private matches(row: Row, where: Record<string, unknown>) {
    return Object.entries(where).every(([key, value]) => {
      const field = row[key as keyof Row];
      if (value && typeof value === 'object' && 'lt' in value) {
        return field instanceof Date && field < (value.lt as Date);
      }
      return field === value;
    });
  }

  private sorted(rows: Row[], dir: 'asc' | 'desc') {
    return [...rows].sort((a, b) =>
      dir === 'asc'
        ? a.startDate.getTime() - b.startDate.getTime()
        : b.startDate.getTime() - a.startDate.getTime(),
    );
  }

  findFirst = async ({ where, orderBy }: any) =>
    this.sorted(
      this.rows.filter((r) => this.matches(r, where)),
      orderBy?.startDate ?? 'desc',
    )[0] ?? null;

  findMany = async ({ where, orderBy, take }: any) =>
    this.sorted(
      this.rows.filter((r) => this.matches(r, where)),
      orderBy?.startDate ?? 'asc',
    ).slice(0, take ?? Infinity);

  count = async ({ where }: any) =>
    this.rows.filter((r) => this.matches(r, where)).length;

  create = async ({ data }: any) => {
    const row = {
      refId: null,
      label: null,
      amount: null,
      endDate: null,
      createdById: null,
      ...data,
      id: `row-${this.next++}`,
    };
    this.rows.push(row);
    return row;
  };

  createMany = async ({ data }: any) => {
    for (const row of data) await this.create({ data: row });
  };

  update = async ({ where, data }: any) => {
    const row = this.rows.find((r) => r.id === where.id)!;
    Object.assign(row, data);
    return row;
  };

  delete = async ({ where }: any) => {
    this.rows = this.rows.filter((r) => r.id !== where.id);
  };

  /** [startDate, endDate, refId or amount] of one type, oldest first. */
  chain(type: JobHistoryType) {
    return this.sorted(
      this.rows.filter((r) => r.type === type),
      'asc',
    ).map((r) => [
      r.startDate.toISOString().slice(0, 10),
      r.endDate?.toISOString().slice(0, 10) ?? null,
      r.refId ?? r.amount?.toFixed(2) ?? null,
    ]);
  }
}

const state = (overrides: Partial<JobState> = {}): JobState => ({
  joiningDate: d('2026-01-15'),
  department: { id: 'sales', name: 'Sales' },
  designation: { id: 'cashier', name: 'Cashier' },
  status: { id: 'probation', label: 'Probation' },
  salary: new Prisma.Decimal('20000'),
  ...overrides,
});

describe('JobHistoryService', () => {
  let history: FakeHistory;
  let tx: Prisma.TransactionClient;
  let service: JobHistoryService;
  /** What "today" is for the service in each test. */
  let today: Date;

  beforeEach(async () => {
    history = new FakeHistory();
    tx = { employeeJobHistory: history } as never;
    service = new JobHistoryService(
      {} as never,
      {
        get: () => 'Asia/Dhaka',
      } as never,
    );
    today = d('2026-12-02');
    service.today = () => today;
    await service.start(tx, 'emp', state(), 'hr');
  });

  it('starts every type on the joining date', () => {
    for (const type of ['DEPARTMENT', 'DESIGNATION', 'STATUS'] as const) {
      expect(history.chain(type)).toHaveLength(1);
    }
    expect(history.chain('SALARY')).toEqual([['2026-01-15', null, '20000.00']]);
  });

  it('leaves out a salary that is not set', async () => {
    history.rows = [];
    await service.start(tx, 'emp', state({ salary: null }), 'hr');
    expect(history.chain('SALARY')).toEqual([]);
  });

  describe('sync after an edit', () => {
    it('changes only the types whose value changed, from today', async () => {
      await service.sync(
        tx,
        'emp',
        state({ department: { id: 'accounts', name: 'Accounts' } }),
        'hr',
      );
      expect(history.chain('DEPARTMENT')).toEqual([
        ['2026-01-15', '2026-12-01', 'sales'],
        ['2026-12-02', null, 'accounts'],
      ]);
      expect(history.chain('DESIGNATION')).toHaveLength(1);
      expect(history.chain('SALARY')).toHaveLength(1);
    });

    it('treats 20000 and 20000.00 as the same salary', async () => {
      await service.sync(
        tx,
        'emp',
        state({ salary: new Prisma.Decimal('20000.00') }),
        'hr',
      );
      expect(history.chain('SALARY')).toHaveLength(1);
    });

    it('corrects a change made earlier the same day', async () => {
      const accounts = { id: 'accounts', name: 'Accounts' };
      await service.sync(tx, 'emp', state({ department: accounts }), 'hr');
      await service.sync(
        tx,
        'emp',
        state({ department: { id: 'it', name: 'IT' } }),
        'hr',
      );
      expect(history.chain('DEPARTMENT')).toEqual([
        ['2026-01-15', '2026-12-01', 'sales'],
        ['2026-12-02', null, 'it'],
      ]);
    });

    it('undoes a same-day change that goes back to the old value', async () => {
      await service.sync(
        tx,
        'emp',
        state({ department: { id: 'accounts', name: 'Accounts' } }),
        'hr',
      );
      await service.sync(tx, 'emp', state(), 'hr');
      expect(history.chain('DEPARTMENT')).toEqual([
        ['2026-01-15', null, 'sales'],
      ]);
    });

    it('ends the salary when it is cleared, and starts it again later', async () => {
      await service.sync(tx, 'emp', state({ salary: null }), 'hr');
      expect(history.chain('SALARY')).toEqual([
        ['2026-01-15', '2026-12-01', '20000.00'],
      ]);
      today = d('2026-12-10');
      await service.sync(
        tx,
        'emp',
        state({ salary: new Prisma.Decimal('22000') }),
        'hr',
      );
      expect(history.chain('SALARY')).toEqual([
        ['2026-01-15', '2026-12-01', '20000.00'],
        ['2026-12-10', null, '22000.00'],
      ]);
    });

    it('starts a first salary on the joining date', async () => {
      history.rows = [];
      await service.start(tx, 'emp', state({ salary: null }), 'hr');
      await service.sync(tx, 'emp', state(), 'hr');
      expect(history.chain('SALARY')).toEqual([
        ['2026-01-15', null, '20000.00'],
      ]);
    });

    it('takes effect on the joining date for someone who has not joined yet', async () => {
      history.rows = [];
      const future = { joiningDate: d('2027-01-01') };
      await service.start(tx, 'emp', state(future), 'hr');
      await service.sync(
        tx,
        'emp',
        state({ ...future, department: { id: 'it', name: 'IT' } }),
        'hr',
      );
      expect(history.chain('DEPARTMENT')).toEqual([['2027-01-01', null, 'it']]);
    });
  });

  describe('moveJoiningDate', () => {
    it('moves the first row of every type', async () => {
      await service.moveJoiningDate(tx, 'emp', d('2026-01-01'));
      expect(history.chain('STATUS')[0][0]).toBe('2026-01-01');
      expect(history.chain('SALARY')[0][0]).toBe('2026-01-01');
    });

    it('refuses to move past a later change', async () => {
      await service.change(
        tx,
        'emp',
        'DESIGNATION',
        { refId: 'manager', label: 'Manager', amount: null },
        d('2026-06-01'),
        'hr',
      );
      await expect(
        service.moveJoiningDate(tx, 'emp', d('2026-06-01')),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
