import { describe, expect, it } from 'vitest';
import { maskIdNumber } from '../../../../../src/modules/employees/services/employee-details.service.js';

describe('maskIdNumber', () => {
  it.each([
    ['1990123456789', '••••6789'],
    ['123', '••••123'],
    [null, null],
    ['', null],
  ])('masks %j as %j', (value, masked) => {
    expect(maskIdNumber(value)).toBe(masked);
  });
});
