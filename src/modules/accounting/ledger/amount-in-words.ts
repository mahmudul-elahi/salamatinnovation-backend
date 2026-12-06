import { Decimal } from 'decimal.js';

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

/** 1-999 in words, e.g. "Five Hundred Twenty One". */
function belowThousand(n: number): string[] {
  const words: string[] = [];
  if (n >= 100) {
    words.push(ONES[Math.floor(n / 100)], 'Hundred');
    n %= 100;
  }
  if (n >= 20) {
    words.push(TENS[Math.floor(n / 10)]);
    n %= 10;
  }
  if (n > 0) words.push(ONES[n]);
  return words;
}

/** A whole number in the Indian system: crore, lakh, thousand, hundred. */
function whole(n: bigint): string[] {
  const words: string[] = [];
  const crore = n / 10_000_000n;
  if (crore > 0n) {
    // Above 999 crore the crores themselves are counted the same way.
    words.push(...whole(crore), 'Crore');
    n %= 10_000_000n;
  }
  const lakh = n / 100_000n;
  if (lakh > 0n) {
    words.push(...belowThousand(Number(lakh)), 'Lakh');
    n %= 100_000n;
  }
  const thousand = n / 1_000n;
  if (thousand > 0n) {
    words.push(...belowThousand(Number(thousand)), 'Thousand');
    n %= 1_000n;
  }
  if (n > 0n) words.push(...belowThousand(Number(n)));
  return words;
}

/**
 * An amount as vouchers print it (Laravel numberToWords):
 * "One Lakh Twenty Thousand Five Hundred Taka And Fifty Paisa Only".
 * Rounded to the paisa; negative amounts are written without their sign.
 */
export function amountInWords(value: Decimal.Value): string {
  const [taka, paisa] = new Decimal(value)
    .abs()
    .toFixed(2, Decimal.ROUND_HALF_UP)
    .split('.');
  const takaWords = whole(BigInt(taka));
  const words = [...(takaWords.length ? takaWords : ['Zero']), 'Taka'];
  const cents = Number(paisa);
  if (cents > 0) words.push('And', ...belowThousand(cents), 'Paisa');
  return `${words.join(' ')} Only`;
}
