import { describe, expect, it } from 'vitest';
import {
  ean13CheckDigit,
  IN_STORE_PREFIX,
  isEan13,
  randomInStoreEan13,
} from '../../../../../src/modules/product-content/barcodes/ean13.js';

describe('EAN-13', () => {
  it.each([
    ['400638133393', 1],
    ['590123412345', 7],
    ['880123000001', 1],
    ['000000000000', 0],
  ])('the check digit of %s is %i', (body, digit) => {
    expect(ean13CheckDigit(body)).toBe(digit);
  });

  it('refuses a body that is not 12 digits', () => {
    expect(() => ean13CheckDigit('12345')).toThrow();
    expect(() => ean13CheckDigit('40063813339a')).toThrow();
  });

  it('recognises valid codes only', () => {
    expect(isEan13('4006381333931')).toBe(true);
    expect(isEan13('4006381333932')).toBe(false);
    expect(isEan13('SAM-S24-8-256')).toBe(false);
    expect(isEan13('400638133393')).toBe(false);
  });

  it('makes valid in-store numbers', () => {
    for (let i = 0; i < 200; i++) {
      const code = randomInStoreEan13();
      expect(code).toMatch(new RegExp(`^${IN_STORE_PREFIX}\\d{10}$`));
      expect(isEan13(code)).toBe(true);
    }
  });
});
