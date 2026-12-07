import { Decimal } from 'decimal.js';
import {
  mostRefundable,
  shareOf,
} from '../../../../src/modules/sales/return-math.js';

const D = (value: number | string) => new Decimal(value);

describe('shareOf', () => {
  it('adds up to the whole line in any steps', () => {
    const parts = [0, 1, 2].map((returned) =>
      shareOf(D(200), { quantity: 3, returned }, 1).toFixed(2),
    );
    expect(parts).toEqual(['66.67', '66.66', '66.67']);
  });
});

describe('mostRefundable', () => {
  it('is what was paid for one unit', () => {
    expect(
      mostRefundable(D(1590), { quantity: 1, returned: 0 }, 1).toFixed(2),
    ).toBe('1590.00');
  });

  it('lets a price per unit round up', () => {
    expect(
      mostRefundable(D(200), { quantity: 3, returned: 0 }, 3).gte(
        D('66.67').times(3),
      ),
    ).toBe(true);
  });
});
