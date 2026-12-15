import { describe, expect, it } from 'vitest';
import { mainMethod } from '../../../../src/modules/accounting/dto/common.dto.js';

const cash = { id: 'cash', name: 'Cash' };
const bkash = { id: 'bkash', name: 'bKash' };

describe('mainMethod', () => {
  it('picks the method that moved the most, summed per method', () => {
    expect(
      mainMethod([
        { amount: '600', paymentMethod: cash },
        { amount: '500', paymentMethod: bkash },
        { amount: '200', paymentMethod: bkash },
      ]),
    ).toBe(bkash);
  });

  it('keeps the first on a tie and skips moves without a method', () => {
    expect(
      mainMethod([
        { amount: '100', paymentMethod: null },
        { amount: '50', paymentMethod: cash },
        { amount: '50', paymentMethod: bkash },
      ]),
    ).toBe(cash);
  });

  it('is null when nothing was paid', () => {
    expect(mainMethod([])).toBeNull();
  });
});
