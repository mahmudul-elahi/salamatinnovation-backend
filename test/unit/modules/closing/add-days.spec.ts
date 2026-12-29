import { addDays } from '../../../../src/modules/closing/day-closings.service.js';
import type { DayDto } from '../../../../src/modules/closing/dto/day-closing.dto.js';

const cash = { id: 'cash', name: 'Cash', type: 'CASH' as const };
const tender = (counted: string | null) => ({
  methodCount: 1,
  expected: '100.00',
  counted,
  difference: counted && '-10.00',
});

function day(overrides: Partial<DayDto>, counted: string | null): DayDto {
  const branch = { id: 'a', code: 'A', name: 'A' } as DayDto['branch'];
  return {
    branch,
    branches: [{ branch: branch!, status: 'OPEN', lockedThrough: null }],
    date: '2026-12-08',
    status: 'OPEN',
    note: 'mine',
    preparedBy: null,
    preparedAt: null,
    approvedBy: null,
    approvedAt: null,
    lockedThrough: null,
    isLocked: false,
    changedSinceCount: false,
    methods: [
      {
        paymentMethod: cash,
        opening: '40.10',
        moneyIn: '60.20',
        moneyOut: '0.30',
        expected: '100.00',
        counted,
        difference: counted && '-10.00',
      },
    ],
    tenders: { cash: tender(counted), bkash: tender(null), pos: tender(null) },
    cashNotes: null,
    flows: [
      { type: 'SALE', label: 'Sale', moneyIn: '60.20', moneyOut: '0.00' },
    ],
    documents: {} as DayDto['documents'],
    ...overrides,
  };
}

describe('addDays', () => {
  const sum = addDays([
    day(
      {
        status: 'LOCKED',
        isLocked: true,
        lockedThrough: '2026-12-10',
        cashNotes: { '50': 1, '20': 2 },
      },
      '90.00',
    ),
    day(
      {
        status: 'SUBMITTED',
        lockedThrough: '2026-12-07',
        cashNotes: { '50': 2 },
      },
      null,
    ),
  ]);

  it('adds up a method the branches share, as one line', () => {
    expect(sum.methods).toEqual([
      {
        paymentMethod: cash,
        opening: '80.20',
        moneyIn: '120.40',
        moneyOut: '0.60',
        expected: '200.00',
        counted: '90.00',
        difference: '-10.00',
      },
    ]);
    expect(sum.tenders.cash).toEqual({
      methodCount: 1,
      expected: '200.00',
      counted: '90.00',
      difference: '-10.00',
    });
    expect(sum.tenders.pos.counted).toBeNull();
    expect(sum.flows).toMatchObject([{ moneyIn: '120.40' }]);
    expect(sum.cashNotes).toEqual({ '50': 3, '20': 2 });
  });

  it('is as far as the branch furthest behind', () => {
    expect(sum).toMatchObject({
      branch: null,
      status: 'SUBMITTED',
      isLocked: false,
      lockedThrough: '2026-12-07',
      note: null,
    });
    expect(sum.branches).toHaveLength(2);
  });
});
