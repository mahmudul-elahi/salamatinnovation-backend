import { describe, expect, it } from 'vitest';
import { normalizePhone } from '../../../../src/common/validation/phone.js';

describe('normalizePhone', () => {
  it.each([
    '01712345678',
    '+8801712345678',
    '8801712345678',
    '008801712345678',
    '017-1234 5678',
    '1712345678',
  ])('reads %s as +8801712345678', (raw) => {
    expect(normalizePhone(raw)).toBe('+8801712345678');
  });

  it('keeps foreign numbers in their own country', () => {
    expect(normalizePhone('+44 20 7946 0958')).toBe('+442079460958');
  });

  it.each(['', 'abc', '0171', '+88017123'])('refuses %j', (raw) => {
    expect(normalizePhone(raw)).toBeNull();
  });
});
