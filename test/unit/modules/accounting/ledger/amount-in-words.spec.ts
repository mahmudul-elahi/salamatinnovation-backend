import { describe, expect, it } from 'vitest';
import { amountInWords } from '../../../../../src/modules/accounting/ledger/amount-in-words.js';

describe('amountInWords (Laravel numberToWords, Indian grouping)', () => {
  it.each([
    ['0', 'Zero Taka Only'],
    ['1', 'One Taka Only'],
    ['15', 'Fifteen Taka Only'],
    ['20', 'Twenty Taka Only'],
    ['99', 'Ninety Nine Taka Only'],
    ['100', 'One Hundred Taka Only'],
    ['1500', 'One Thousand Five Hundred Taka Only'],
    ['100000', 'One Lakh Taka Only'],
    ['120500', 'One Lakh Twenty Thousand Five Hundred Taka Only'],
    ['10000000', 'One Crore Taka Only'],
    [
      '12345678',
      'One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Taka Only',
    ],
    ['2500.50', 'Two Thousand Five Hundred Taka And Fifty Paisa Only'],
    ['0.05', 'Zero Taka And Five Paisa Only'],
  ])('%s → %s', (amount, words) => {
    expect(amountInWords(amount)).toBe(words);
  });

  it('counts crores past 999 the same way (Laravel could not)', () => {
    expect(amountInWords('12000000000')).toBe(
      'One Thousand Two Hundred Crore Taka Only',
    );
  });

  it('rounds to the paisa and drops the sign', () => {
    expect(amountInWords('10.005')).toBe('Ten Taka And One Paisa Only');
    expect(amountInWords('-75')).toBe('Seventy Five Taka Only');
  });
});
