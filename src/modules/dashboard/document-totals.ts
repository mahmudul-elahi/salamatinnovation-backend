import { Prisma } from '@prisma/client';
import {
  AccountingSupport,
  type BranchFilter,
} from '../accounting/services/accounting-support.js';
import type { DateRange } from './date-range.js';

type Db = Pick<Prisma.TransactionClient, '$queryRaw'>;

export interface DocumentTotal {
  count: number;
  total: string;
}

const TABLES = {
  sales: ['sales', 'grandTotal'],
  saleReturns: ['sale_returns', 'grandTotal'],
  purchases: ['purchases', 'grandTotal'],
  purchaseReturns: ['purchase_returns', 'grandTotal'],
  expenses: ['money_entries', 'amount', 'EXPENSE'],
  incomes: ['money_entries', 'amount', 'INCOME'],
  deposits: ['money_entries', 'amount', 'DIRECTOR_DEPOSIT'],
  withdrawals: ['money_entries', 'amount', 'DIRECTOR_WITHDRAWAL'],
} as const;

export type DocumentGroup = keyof typeof TABLES;
export type DocumentTotals = Record<DocumentGroup, DocumentTotal>;

/** The rows of `alias` (a document or journal table) in the range and branches. */
export const inRange = (
  alias: string,
  range: DateRange,
  branches: BranchFilter,
): Prisma.Sql => {
  const date = Prisma.raw(`${alias}.date`);
  return Prisma.join(
    [
      AccountingSupport.sql(branches, alias),
      ...(range.from ? [Prisma.sql`${date} >= ${range.from}`] : []),
      ...(range.to ? [Prisma.sql`${date} <= ${range.to}`] : []),
    ],
    ' AND ',
  );
};

/** How many documents of each kind, and their totals: what the reports add up to. */
export async function documentTotals(
  db: Db,
  range: DateRange,
  branches: BranchFilter,
): Promise<DocumentTotals> {
  const rows = await db.$queryRaw<
    { name: DocumentGroup; count: number; total: string }[]
  >(
    Prisma.join(
      Object.entries(TABLES).map(
        ([name, [table, amount, kind]]) => Prisma.sql`
          SELECT ${name}::text AS name, COUNT(*)::int AS count,
            ROUND(COALESCE(SUM(d.${Prisma.raw(`"${amount}"`)}), 0), 2)::text AS total
          FROM ${Prisma.raw(table)} d
          WHERE d."deletedAt" IS NULL AND ${inRange('d', range, branches)}
            ${kind ? Prisma.sql`AND d.kind::text = ${kind}` : Prisma.empty}`,
      ),
      ' UNION ALL ',
    ),
  );
  return Object.fromEntries(
    rows.map(({ name, count, total }) => [name, { count, total }]),
  ) as DocumentTotals;
}
