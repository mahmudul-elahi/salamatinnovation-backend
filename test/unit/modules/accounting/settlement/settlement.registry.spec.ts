import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import {
  paymentStatusFor,
  type SettlementSource,
  SettlementRegistry,
} from '../../../../../src/modules/accounting/settlement/settlement.registry.js';

describe('paymentStatusFor (Laravel recalculation)', () => {
  it.each([
    ['1000', '0', 'DUE'],
    ['1000', '-1', 'DUE'],
    ['1000', '0.01', 'PARTIALLY_PAID'],
    ['1000', '999.99', 'PARTIALLY_PAID'],
    ['1000', '1000', 'PAID'],
    ['1000', '1200', 'PAID'],
  ])('total %s, paid %s → %s', (total, paid, status) => {
    expect(paymentStatusFor(new Decimal(total), new Decimal(paid))).toBe(
      status,
    );
  });
});

describe('SettlementRegistry', () => {
  const source = (type: string, side: 'RECEIVABLE' | 'PAYABLE') =>
    ({
      type,
      side,
      label: type.toLowerCase(),
      lockOpen: () => Promise.resolve([]),
      lock: () => Promise.resolve([]),
      setPaid: () => Promise.resolve(),
    }) satisfies SettlementSource;

  it('lists the sources of a side and refuses a type twice', () => {
    const registry = new SettlementRegistry();
    registry.register(
      source('SALE', 'RECEIVABLE'),
      source('PURCHASE', 'PAYABLE'),
      source('OPENING_DUE', 'RECEIVABLE'),
    );
    expect(registry.forSide('RECEIVABLE').map((s) => s.type)).toEqual([
      'OPENING_DUE',
      'SALE',
    ]);
    expect(registry.get('PURCHASE')?.side).toBe('PAYABLE');
    expect(() => registry.register(source('SALE', 'RECEIVABLE'))).toThrow(
      /registered twice/,
    );
    registry.unregister('SALE');
    expect(registry.get('SALE')).toBeUndefined();
  });
});
