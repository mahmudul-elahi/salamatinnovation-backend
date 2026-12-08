import { DocPaymentStatus, MoneyEntryKind, Prisma } from '@prisma/client';
import { fromCalendarDate } from '../../../common/time/calendar-date.js';
import { sourceLabel } from '../../accounting/ledger/journal-sources.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import {
  count,
  date,
  money,
  type ReportDefinition,
  status,
  text,
} from '../report-definition.js';
import { PERIOD } from '../report-filters.js';
import { contains, inPeriod, isIn, where } from '../report-sql.js';

const NEWEST: ReportDefinition['order'] = [
  ['date', 'desc'],
  ['sequence', 'desc'],
];

const expenses: ReportDefinition = {
  key: 'expenses',
  title: 'Expenses',
  group: 'Money',
  permission: 'expenses:read',
  statement: true,
  columns: [
    date('date', 'Date', { always: true }),
    text('number', 'Number', { always: true, weight: 1.2 }),
    text('title', 'Title', { always: true, weight: 2 }),
    text('category', 'Category', { weight: 1.4 }),
    text('paymentMethod', 'Payment method', { weight: 1.3 }),
    text('branch', 'Branch', { weight: 1.3 }),
    text('createdBy', 'Created by', { weight: 1.3 }),
    status('status', 'Status', { weight: 1.2 }),
    money('total', 'Amount', { total: true, always: true, weight: 1.4 }),
    money('paid', 'Paid', { total: true, weight: 1.4 }),
    money('due', 'Due', { total: true, weight: 1.4 }),
  ],
  filters: [
    ...PERIOD,
    'search',
    'branchId',
    'expenseCategoryId',
    'paymentMethodId',
    'createdById',
    'status',
  ],
  statuses: Object.values(DocPaymentStatus),
  order: NEWEST,
  query: ({ filters: f, branches }) => Prisma.sql`
    SELECT d.id, d.date, d."numberValue" AS sequence, d.number, d.title,
      a.name AS category, m.name AS "paymentMethod", b.name AS branch,
      u.name AS "createdBy", d."paymentStatus"::text AS status,
      d.amount AS total, d."paidAmount" AS paid,
      d.amount - d."paidAmount" AS due
    FROM money_entries d
    JOIN accounts a ON a.id = d."accountId"
    JOIN branches b ON b.id = d."branchId"
    LEFT JOIN payment_methods m ON m.id = d."paymentMethodId"
    LEFT JOIN users u ON u.id = d."createdById"
    WHERE ${where(
      Prisma.sql`d."deletedAt" IS NULL AND d.kind = 'EXPENSE'`,
      AccountingSupport.sql(branches, 'd'),
      inPeriod('d.date', f),
      contains(f.search, 'd.number', 'd.title', 'd.note'),
      isIn('d."accountId"', f.expenseCategoryId),
      isIn('d."paymentMethodId"', f.paymentMethodId),
      isIn('d."createdById"', f.createdById),
      isIn('d."paymentStatus"', f.status),
    )}`,
};

/** What directors put in or took out. */
const directorMoney = (
  report: Pick<ReportDefinition, 'key' | 'title' | 'permission'>,
  kind: MoneyEntryKind,
): ReportDefinition => ({
  ...report,
  group: 'Money',
  statement: true,
  columns: [
    date('date', 'Date', { always: true }),
    text('number', 'Number', { always: true, weight: 1.2 }),
    text('title', 'Title', { always: true, weight: 2 }),
    text('director', 'Director', { weight: 1.5 }),
    text('paymentMethod', 'Payment method', { weight: 1.3 }),
    text('branch', 'Branch', { weight: 1.3 }),
    text('createdBy', 'Created by', { weight: 1.3 }),
    text('note', 'Note', { weight: 1.5 }),
    money('total', 'Amount', { total: true, always: true, weight: 1.4 }),
  ],
  filters: [
    ...PERIOD,
    'search',
    'branchId',
    'directorId',
    'paymentMethodId',
    'createdById',
  ],
  order: NEWEST,
  query: ({ filters: f, branches }) => Prisma.sql`
    SELECT d.id, d.date, d."numberValue" AS sequence, d.number, d.title,
      o.name AS director, m.name AS "paymentMethod", b.name AS branch,
      u.name AS "createdBy", d.note, d.amount AS total
    FROM money_entries d
    JOIN branches b ON b.id = d."branchId"
    LEFT JOIN users o ON o.id = d."directorId"
    LEFT JOIN payment_methods m ON m.id = d."paymentMethodId"
    LEFT JOIN users u ON u.id = d."createdById"
    WHERE ${where(
      Prisma.sql`d."deletedAt" IS NULL AND d.kind::text = ${kind}`,
      AccountingSupport.sql(branches, 'd'),
      inPeriod('d.date', f),
      contains(f.search, 'd.number', 'd.title', 'd.note', 'o.name'),
      isIn('d."directorId"', f.directorId),
      isIn('d."paymentMethodId"', f.paymentMethodId),
      isIn('d."createdById"', f.createdById),
    )}`,
});

/** Money through the payment methods, as GET /transactions lists it. */
const transactions: ReportDefinition = {
  key: 'transactions',
  title: 'Transactions',
  group: 'Money',
  permission: 'ledgers:read',
  columns: [
    date('date', 'Date', { always: true }),
    text('particular', 'Particular', {
      always: true,
      weight: 1.6,
      map: sourceLabel,
    }),
    text('number', 'Reference', { always: true, weight: 1.2 }),
    text('party', 'Party', { weight: 1.6 }),
    text('paymentMethod', 'Payment method', { weight: 1.3 }),
    text('branch', 'Branch', { weight: 1.3 }),
    text('note', 'Note', { weight: 1.8 }),
    money('moneyIn', 'In', { total: true, always: true, weight: 1.4 }),
    money('moneyOut', 'Out', { total: true, always: true, weight: 1.4 }),
    money('balance', 'Balance', { always: true, weight: 1.4 }),
  ],
  filters: [
    ...PERIOD,
    'search',
    'branchId',
    'paymentMethodId',
    'contactId',
    'direction',
  ],
  order: [
    ['date', 'desc'],
    ['sequence', 'desc'],
    ['line', 'desc'],
  ],
  query: ({ filters: f, branches }) => {
    const base = [
      Prisma.sql`l."paymentMethodId" IS NOT NULL`,
      AccountingSupport.sql(branches, 'l'),
      isIn('l."paymentMethodId"', f.paymentMethodId),
    ];
    // A running balance only means something over every movement.
    const partial = Boolean(f.search || f.contactId || f.direction);
    const opening = f.from
      ? Prisma.sql`(SELECT COALESCE(SUM(l.debit - l.credit), 0)
          FROM journal_lines l
          WHERE ${where(...base, Prisma.sql`l.date < ${fromCalendarDate(f.from)}`)})`
      : Prisma.sql`0`;
    return Prisma.sql`
      SELECT l.id, l.date, e.seq AS sequence, l."sortOrder" AS line,
        e."sourceType" AS particular, COALESCE(e.reference, e.number) AS number,
        (SELECT c.name FROM journal_lines k
          JOIN contacts c ON c.id = k."contactId"
          WHERE k."entryId" = e.id ORDER BY k."sortOrder" LIMIT 1) AS party,
        m.name AS "paymentMethod", b.name AS branch, e.memo AS note,
        l.debit AS "moneyIn", l.credit AS "moneyOut",
        ${
          partial
            ? Prisma.sql`NULL::numeric`
            : Prisma.sql`${opening} + SUM(l.debit - l.credit) OVER (
                ORDER BY l.date, e.seq, l."sortOrder")`
        } AS balance
      FROM journal_lines l
      JOIN journal_entries e ON e.id = l."entryId"
      JOIN branches b ON b.id = l."branchId"
      JOIN payment_methods m ON m.id = l."paymentMethodId"
      WHERE ${where(
        ...base,
        inPeriod('l.date', f),
        contains(f.search, 'e.number', 'e.reference', 'e.memo'),
        f.direction === 'IN' ? Prisma.sql`l.debit > 0` : null,
        f.direction === 'OUT' ? Prisma.sql`l.credit > 0` : null,
        f.contactId &&
          Prisma.sql`EXISTS (SELECT 1 FROM journal_lines k
            WHERE k."entryId" = e.id AND ${isIn('k."contactId"', f.contactId)!})`,
      )}`;
  },
};

/** Opening, in, out and closing of each payment method. */
const balances: ReportDefinition = {
  key: 'balances',
  title: 'Cash and bank balances',
  group: 'Money',
  permission: 'ledgers:read',
  columns: [
    text('name', 'Payment method', { always: true, weight: 2 }),
    status('type', 'Type', { weight: 1.3 }),
    text('accountNo', 'Account no.', { weight: 1.6 }),
    money('opening', 'Opening', { total: true, weight: 1.4 }),
    money('moneyIn', 'In', { total: true, weight: 1.4 }),
    money('moneyOut', 'Out', { total: true, weight: 1.4 }),
    money('closing', 'Closing', { total: true, always: true, weight: 1.4 }),
    count('entries', 'Entries', { total: true }),
  ],
  filters: [...PERIOD, 'branchId', 'paymentMethodId'],
  order: [['name', 'asc']],
  query: ({ filters: f, branches }) => {
    const inside = inPeriod('l.date', f)!;
    return Prisma.sql`
      SELECT m.id, m.name, m.type::text AS type, m."accountNo",
        SUM(l.debit - l.credit)
          - COALESCE(SUM(l.debit - l.credit) FILTER (WHERE ${inside}), 0)
          AS opening,
        COALESCE(SUM(l.debit) FILTER (WHERE ${inside}), 0) AS "moneyIn",
        COALESCE(SUM(l.credit) FILTER (WHERE ${inside}), 0) AS "moneyOut",
        SUM(l.debit - l.credit) AS closing,
        (COUNT(*) FILTER (WHERE ${inside}))::int AS entries
      FROM journal_lines l
      JOIN payment_methods m ON m.id = l."paymentMethodId"
      WHERE ${where(
        AccountingSupport.sql(branches, 'l'),
        inPeriod('l.date', { to: f.to }),
        isIn('m.id', f.paymentMethodId),
      )}
      GROUP BY m.id`;
  },
};

export const MONEY_REPORTS: ReportDefinition[] = [
  expenses,
  directorMoney(
    { key: 'deposits', title: 'Deposits', permission: 'deposits:read' },
    MoneyEntryKind.DIRECTOR_DEPOSIT,
  ),
  directorMoney(
    {
      key: 'withdrawals',
      title: 'Withdrawals',
      permission: 'withdrawals:read',
    },
    MoneyEntryKind.DIRECTOR_WITHDRAWAL,
  ),
  transactions,
  balances,
];
