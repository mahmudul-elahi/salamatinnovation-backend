import { DocPaymentStatus, Prisma } from '@prisma/client';
import { fromCalendarDate } from '../../../common/time/calendar-date.js';
import { sourceLabel } from '../../accounting/ledger/journal-sources.js';
import { CONTACT_ACCOUNTS } from '../../accounting/ledger/posting-rules.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import {
  date,
  money,
  type ReportDefinition,
  status,
  text,
} from '../report-definition.js';
import { PERIOD } from '../report-filters.js';
import { contains, inPeriod, isIn, where } from '../report-sql.js';

const OPENING = 'OPENING_BALANCE';

const DOCUMENTS = [
  { type: 'SALE', table: 'sales', item: 'sale', contact: 'customerId' },
  {
    type: 'SALE_RETURN',
    table: 'sale_returns',
    item: 'sale_return',
    key: 'returnId',
    contact: 'customerId',
  },
  {
    type: 'PURCHASE',
    table: 'purchases',
    item: 'purchase',
    contact: 'supplierId',
  },
  {
    type: 'PURCHASE_RETURN',
    table: 'purchase_returns',
    item: 'purchase_return',
    key: 'returnId',
    contact: 'supplierId',
  },
];

/**
 * Laravel's daily closing: the opening balance, every invoice of the period
 * (which moves no money by itself), and every movement of money with the
 * balance after it. Filtered to a contact, seller, status or search there is
 * no balance; filtered to a payment method there are no invoices.
 */
const dailyClosing: ReportDefinition = {
  key: 'daily-closing',
  title: 'Daily closing',
  group: 'Money',
  permission: 'closing:read',
  exportPermission: 'closing:export',
  statement: true,
  columns: [
    date('date', 'Date', { always: true, weight: 1.4 }),
    text('particular', 'Particular', {
      always: true,
      weight: 1.5,
      map: (type) => (type === OPENING ? 'Opening balance' : sourceLabel(type)),
    }),
    text('number', 'Number', { always: true, weight: 1.2 }),
    text('party', 'Party', { weight: 1.5 }),
    text('products', 'Products', { weight: 2.4 }),
    text('paymentMethod', 'Payment method', { weight: 1.3 }),
    text('branch', 'Branch', { weight: 1.3 }),
    status('status', 'Status', { weight: 1.1 }),
    money('amount', 'Invoice total', { weight: 1.3 }),
    money('moneyIn', 'In', { total: true, always: true, weight: 1.3 }),
    money('moneyOut', 'Out', { total: true, always: true, weight: 1.3 }),
    money('balance', 'Balance', { always: true, weight: 1.4 }),
  ],
  filters: [
    ...PERIOD,
    'search',
    'branchId',
    'contactId',
    'sellerId',
    'paymentMethodId',
    'status',
  ],
  statuses: Object.values(DocPaymentStatus),
  order: [
    ['date', 'asc'],
    ['at', 'asc'],
    ['sequence', 'asc'],
    ['line', 'asc'],
  ],
  query: ({ filters: f, branches }) => {
    const partial = Boolean(f.search || f.contactId || f.sellerId || f.status);
    const moneyLines = [
      Prisma.sql`l."paymentMethodId" IS NOT NULL`,
      AccountingSupport.sql(branches, 'l'),
      isIn('l."paymentMethodId"', f.paymentMethodId),
    ];
    const opening =
      f.from && !partial
        ? Prisma.sql`(SELECT COALESCE(SUM(l.debit - l.credit), 0)
            FROM journal_lines l
            WHERE ${where(...moneyLines, Prisma.sql`l.date < ${fromCalendarDate(f.from)}`)})`
        : Prisma.sql`0`;
    const documents = DOCUMENTS.map(
      ({ type, table, item, key, contact }) => Prisma.sql`
        SELECT d.id, d.date, d."createdAt" AS at, 0::bigint AS sequence,
          0 AS line, ${type}::text AS particular, d.number, c.name AS party,
          (SELECT STRING_AGG(g.name || ' x ' || g.quantity, ', ' ORDER BY g.first)
            FROM (
              SELECT TRIM(CONCAT(p.name, ' ', v.name)) AS name,
                SUM(i.quantity) AS quantity, MIN(i."sortOrder") AS first
              FROM ${Prisma.raw(`${item}_items`)} i
              JOIN product_variants v ON v.id = i."variantId"
              JOIN products p ON p.id = v."productId"
              WHERE i.${Prisma.raw(`"${key ?? `${item}Id`}"`)} = d.id
              GROUP BY 1) g) AS products,
          NULL::text AS "paymentMethod", b.name AS branch,
          d."paymentStatus"::text AS status, d."grandTotal" AS amount,
          0::numeric AS "moneyIn", 0::numeric AS "moneyOut"
        FROM ${Prisma.raw(table)} d
        JOIN branches b ON b.id = d."branchId"
        LEFT JOIN contacts c ON c.id = d.${Prisma.raw(`"${contact}"`)}
        WHERE ${where(
          Prisma.sql`d."deletedAt" IS NULL`,
          AccountingSupport.sql(branches, 'd'),
          inPeriod('d.date', f),
          contains(f.search, 'd.number', 'c.name', 'c.phone'),
          isIn('c.id', f.contactId),
          isIn('d."paymentStatus"', f.status),
          f.sellerId &&
            (type === 'SALE'
              ? isIn('d."sellerId"', f.sellerId)
              : Prisma.sql`FALSE`),
        )}`,
    );
    const movements = Prisma.sql`
      SELECT l.id, l.date, e."createdAt", e.seq, l."sortOrder",
        e."sourceType", COALESCE(e.reference, e.number), c.name, NULL,
        m.name, b.name, NULL, NULL, l.debit, l.credit
      FROM journal_lines l
      JOIN journal_entries e ON e.id = l."entryId"
      JOIN payment_methods m ON m.id = l."paymentMethodId"
      JOIN branches b ON b.id = l."branchId"
      LEFT JOIN LATERAL (
        SELECT k.name, k.id, k.phone FROM journal_lines n
        JOIN contacts k ON k.id = n."contactId"
        WHERE n."entryId" = e.id ORDER BY n."sortOrder" LIMIT 1) c ON TRUE
      WHERE ${where(
        ...moneyLines,
        inPeriod('l.date', f),
        contains(f.search, 'e.number', 'e.reference', 'c.name', 'c.phone'),
        isIn('c.id', f.contactId),
        // A status belongs to an invoice, not to money.
        f.status && Prisma.sql`FALSE`,
        f.sellerId &&
          Prisma.sql`EXISTS (
            SELECT 1 FROM payment_allocations a
            JOIN sales s ON s.id = a."documentId" AND a."documentType" = 'SALE'
            WHERE a."paymentId" = e."sourceId" AND ${isIn('s."sellerId"', f.sellerId)!})`,
      )}`;
    const first =
      f.from && !partial
        ? [
            Prisma.sql`SELECT 'opening', ${fromCalendarDate(f.from)}::date,
              '1970-01-01'::timestamp, 0, 0, ${OPENING}::text, NULL, NULL,
              NULL, NULL, NULL, NULL, NULL, 0, 0`,
          ]
        : [];
    return Prisma.sql`
      SELECT *, ${
        partial
          ? Prisma.sql`NULL::numeric`
          : Prisma.sql`${opening} + SUM("moneyIn" - "moneyOut") OVER (
              ORDER BY date, at, sequence, line, id)`
      } AS balance
      FROM (
        SELECT * FROM (${Prisma.join(documents, ' UNION ALL ')}) documents
        WHERE ${f.paymentMethodId ? Prisma.sql`FALSE` : Prisma.sql`TRUE`}
        UNION ALL ${Prisma.join([movements, ...first], ' UNION ALL ')}
      ) closing`;
  },
};

/** Who owes us and whom we owe (Laravel balance-sheets), up to a day. */
const contactBalances: ReportDefinition = {
  key: 'contact-balances',
  title: 'Contact balance sheet',
  group: 'Money',
  permission: 'ledgers:read',
  statement: true,
  columns: [
    text('name', 'Contact', { always: true, weight: 2 }),
    text('businessName', 'Business', { weight: 1.6 }),
    text('phone', 'Phone', { weight: 1.4 }),
    status('status', 'Type', { weight: 1.1 }),
    money('debit', 'Debit', { total: true, weight: 1.4 }),
    money('credit', 'Credit', { total: true, weight: 1.4 }),
    money('balance', 'Balance', { total: true, always: true, weight: 1.4 }),
  ],
  filters: ['to', 'search', 'branchId', 'contactId', 'status'],
  statuses: ['RECEIVABLE', 'PAYABLE'],
  order: [['name', 'asc']],
  query: ({ filters: f, branches }) => Prisma.sql`
    SELECT * FROM (
      SELECT c.id, c.name, c."businessName", c.phone,
        CASE WHEN SUM(l.debit - l.credit) > 0
          THEN 'RECEIVABLE' ELSE 'PAYABLE' END AS status,
        SUM(l.debit) AS debit, SUM(l.credit) AS credit,
        SUM(l.debit - l.credit) AS balance
      FROM journal_lines l
      JOIN accounts a ON a.id = l."accountId"
      JOIN contacts c ON c.id = l."contactId"
      WHERE ${where(
        isIn('a."systemKey"', CONTACT_ACCOUNTS),
        AccountingSupport.sql(branches, 'l'),
        inPeriod('l.date', { to: f.to }),
        isIn('c.id', f.contactId),
        contains(f.search, 'c.name', 'c."businessName"', 'c.phone'),
      )}
      GROUP BY c.id HAVING SUM(l.debit - l.credit) <> 0
    ) d WHERE ${where(isIn('d.status', f.status))}`,
};

export const CLOSING_REPORTS: ReportDefinition[] = [
  dailyClosing,
  contactBalances,
];
