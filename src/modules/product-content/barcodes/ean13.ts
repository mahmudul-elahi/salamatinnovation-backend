import { randomInt } from 'node:crypto';

/** The check digit of 12 EAN-13 digits (weights 1, 3, 1, 3…). */
export function ean13CheckDigit(body: string): number {
  if (!/^\d{12}$/.test(body)) {
    throw new Error('An EAN-13 body is 12 digits.');
  }
  const sum = body
    .split('')
    .reduce(
      (total, digit, index) =>
        total + Number(digit) * (index % 2 === 0 ? 1 : 3),
      0,
    );
  return (10 - (sum % 10)) % 10;
}

/** 13 digits whose last one is the right check digit. */
export function isEan13(code: string): boolean {
  return (
    /^\d{13}$/.test(code) &&
    ean13CheckDigit(code.slice(0, 12)) === Number(code[12])
  );
}

/**
 * Prefix of the barcodes made here: GS1 keeps 200-299 for numbers used
 * inside one company, so they never clash with a maker's barcode.
 */
export const IN_STORE_PREFIX = '200';

/** A random in-store EAN-13: the prefix, 9 random digits, the check digit. */
export function randomInStoreEan13(): string {
  const body = `${IN_STORE_PREFIX}${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  return `${body}${ean13CheckDigit(body)}`;
}
