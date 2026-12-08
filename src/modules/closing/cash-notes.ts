import { Decimal } from 'decimal.js';

/** Taka notes and coins. */
export const NOTES = [1000, 500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

/** How many of each: { "1000": 12, "500": 3 }. */
export type CashNotes = Record<string, number>;

/** What is wrong with a tally from a request, or null. */
export function notesProblem(notes: Record<string, unknown>): string | null {
  for (const [note, count] of Object.entries(notes)) {
    if (!NOTES.some((n) => String(n) === note)) {
      return `cashNotes: ${note} is not a note; use ${NOTES.join(', ')}.`;
    }
    if (!Number.isInteger(count) || Number(count) < 0 || Number(count) > 1e6) {
      return `cashNotes: the number of ${note} notes must be a whole number from 0.`;
    }
  }
  return null;
}

export const notesTotal = (notes: CashNotes): Decimal =>
  Object.entries(notes).reduce(
    (sum, [note, count]) => sum.plus(new Decimal(note).times(count)),
    new Decimal(0),
  );
