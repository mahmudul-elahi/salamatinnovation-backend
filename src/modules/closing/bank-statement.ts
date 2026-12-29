import type { RawValue } from '../../infrastructure/documents/excel-import.service.js';
import { Decimal } from 'decimal.js';

/** A line of the bank's file; above 0 when money came in. */
export interface StatementLine {
  date: string;
  description: string;
  amount: Decimal;
}

/** What the books say moved through the bank account in one entry. */
export interface BookedMove {
  entryId: string;
  date: string;
  /** Numbers people know it by. */
  codes: string[];
  amount: Decimal;
}

export type StatementStatus = 'MATCHED' | 'MISMATCH' | 'MISSING';

export interface MatchedLine extends StatementLine {
  status: StatementStatus;
  move: BookedMove | null;
}

const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];
/** A bank books a payment up to this many days from ours. */
export const NEAR_DAYS = 3;
const DAY_MS = 86_400_000;

/** What separates the columns: the mark most frequent in the first lines. */
export function csvDelimiter(text: string): string {
  const start = text.split('\n', 20).join('\n');
  const uses = (mark: string) => start.split(mark).length;
  return [',', ';', '\t', '|'].reduce((best, mark) =>
    uses(mark) > uses(best) ? mark : best,
  );
}

/**
 * YYYY-MM-DD out of a cell: a date cell, 2026-12-05, 05/12/2026 (day first,
 * as Bangladeshi banks write it) or 5 Dec 2026, a time after it left out;
 * null when it is no date.
 */
export function statementDay(value: RawValue): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : value.toISOString().slice(0, 10);
  }
  if (typeof value !== 'string') return null;
  const parts = value.trim().split(/[\s/.,T-]+/);
  if (parts.length < 3) return null;
  const [day, month, year] =
    parts[0]!.length === 4
      ? [parts[2]!, parts[1]!, parts[0]!]
      : /^[a-z]/i.test(parts[0]!)
        ? [parts[1]!, parts[0]!, parts[2]!]
        : [parts[0]!, parts[1]!, parts[2]!];
  const named = MONTHS.indexOf(month.slice(0, 3).toLowerCase());
  const m = named >= 0 ? named + 1 : Number(month);
  const y = Number(year.length === 2 ? `20${year}` : year);
  const d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d));
  const real =
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d;
  return real ? date.toISOString().slice(0, 10) : null;
}

/** 1500, "1,500.00", "(1500)", "1500 Dr", "-1500"; null when it is no amount. */
export function statementAmount(value: RawValue): Decimal | null {
  if (typeof value === 'number') return new Decimal(value).toDecimalPlaces(4);
  if (typeof value !== 'string') return null;
  const digits = /\d[\d,]*(\.\d+)?|\.\d+/.exec(value)?.[0].replace(/,/g, '');
  if (!digits) return null;
  const out = /^\s*[-(]|-\s*$|\bdr\b/i.test(value);
  const amount = new Decimal(digits).toDecimalPlaces(4);
  return out ? amount.negated() : amount;
}

const HEADINGS = {
  date: /date/i,
  description: /descr|narrat|particular|detail|remark/i,
  out: /debit|withdraw|paid out|\bdr\b/i,
  in: /credit|deposit|paid in|\bcr\b/i,
  amount: /amount/i,
};

/**
 * The dated amounts of a statement. The heading row is the first one with a
 * date and an amount column (banks print the account above it); rows without
 * a date and an amount (opening balance, totals) are skipped. Null when
 * there is no such heading.
 */
export function readStatement(rows: RawValue[][]): StatementLine[] | null {
  const at = (cells: RawValue[], pattern: RegExp) =>
    cells.findIndex((cell) => typeof cell === 'string' && pattern.test(cell));
  const headingAt = rows.findIndex(
    (cells) =>
      at(cells, HEADINGS.date) >= 0 &&
      [HEADINGS.out, HEADINGS.in, HEADINGS.amount].some(
        (pattern) => at(cells, pattern) >= 0,
      ),
  );
  if (headingAt < 0) return null;
  const heading = rows[headingAt]!;
  const dateAt = at(heading, HEADINGS.date);
  const textAt = at(heading, HEADINGS.description);
  const outAt = at(heading, HEADINGS.out);
  const inAt = at(heading, HEADINGS.in);
  const amountAt = at(heading, HEADINGS.amount);
  const twoColumns = outAt >= 0 && inAt >= 0 && outAt !== inAt;
  const cell = (cells: RawValue[], index: number) =>
    index < 0 ? null : (cells[index] ?? null);

  return rows.slice(headingAt + 1).flatMap((cells) => {
    const date = statementDay(cell(cells, dateAt));
    if (!date) return [];
    const amount = twoColumns
      ? (statementAmount(cell(cells, inAt)) ?? new Decimal(0))
          .abs()
          .minus((statementAmount(cell(cells, outAt)) ?? new Decimal(0)).abs())
      : amountAt >= 0
        ? statementAmount(cell(cells, amountAt))
        : inAt >= 0
          ? statementAmount(cell(cells, inAt))?.abs()
          : statementAmount(cell(cells, outAt))?.abs().negated();
    if (!amount || amount.isZero()) return [];
    const text = cell(cells, textAt);
    return [
      {
        date,
        description: String(text ?? '').trim(),
        amount,
      },
    ];
  });
}

function groupBy<K>(
  moves: BookedMove[],
  key: (move: BookedMove) => K,
): Map<K, BookedMove[]> {
  const groups = new Map<K, BookedMove[]>();
  for (const move of moves) {
    const group = groups.get(key(move));
    if (group) group.push(move);
    else groups.set(key(move), [move]);
  }
  return groups;
}

const daysApart = (a: string, b: string) =>
  Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

/**
 * Finds each line in the books; an entry answers one line only.
 * MATCHED: the same amount within three days (the nearest).
 * MISMATCH: another amount, but its number is in the description, or it is
 * the only move that day in the same direction.
 * MISSING: not in the books.
 */
export function matchStatement(
  lines: StatementLine[],
  moves: BookedMove[],
): MatchedLine[] {
  const free = new Set(moves);
  const byAmount = groupBy(moves, (m) => m.amount.toFixed(4));
  const byDay = groupBy(moves, (m) => Date.parse(m.date));
  const near = (day: string) => {
    const found: BookedMove[] = [];
    for (let by = -NEAR_DAYS; by <= NEAR_DAYS; by++) {
      found.push(...(byDay.get(Date.parse(day) + by * DAY_MS) ?? []));
    }
    return found.filter((m) => free.has(m));
  };
  const named = (line: StatementLine, move: BookedMove) => {
    const words = line.description.toLowerCase();
    return move.codes.some(
      (code) => code.length > 3 && words.includes(code.toLowerCase()),
    );
  };
  const exact = lines.map((line) => {
    const found = (byAmount.get(line.amount.toFixed(4)) ?? [])
      .filter((m) => free.has(m) && daysApart(m.date, line.date) <= NEAR_DAYS)
      .sort(
        (a, b) =>
          Number(named(line, b)) - Number(named(line, a)) ||
          daysApart(a.date, line.date) - daysApart(b.date, line.date),
      )[0];
    if (found) free.delete(found);
    return found ?? null;
  });
  return lines.map((line, index) => {
    const same = exact[index];
    if (same) return { ...line, status: 'MATCHED', move: same };
    const left = near(line.date);
    const sameDay = left.filter(
      (m) =>
        m.date === line.date &&
        m.amount.isNegative() === line.amount.isNegative(),
    );
    const other =
      left.find((m) => named(line, m)) ??
      (sameDay.length === 1 ? sameDay[0]! : null);
    if (other) free.delete(other);
    return {
      ...line,
      status: other ? 'MISMATCH' : 'MISSING',
      move: other,
    };
  });
}
