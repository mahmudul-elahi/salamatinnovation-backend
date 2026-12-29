import { DocPaymentStatus, Prisma } from '@prisma/client';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import {
  count,
  date,
  money,
  type ReportDefinition,
  type ReportInput,
  status,
  text,
} from '../report-definition.js';
import { type FilterName, PERIOD } from '../report-filters.js';
import {
  contains,
  inPeriod,
  isIn,
  PRODUCT_NAME,
  productMatches,
  where,
} from '../report-sql.js';
import {
  methodNames,
  paidWith,
  refunds,
  salePayments,
} from './trade.reports.js';

const FILTERS: FilterName[] = [
  ...PERIOD,
  'search',
  'branchId',
  'customerId',
  'sellerId',
  'createdById',
  'paymentMethodId',
  'productId',
  'brandId',
  'categoryId',
  'status',
];

/**
 * Each line's part of its document's `net` (after discounts, tax, shipping
 * and charges), by `amount`. Rounding the running total keeps the parts
 * adding up to `net` exactly.
 */
const SHARE = Prisma.raw(`
  CASE WHEN SUM(amount) OVER doc = 0
    THEN CASE WHEN ROW_NUMBER() OVER line = 1 THEN net ELSE 0 END
    ELSE ROUND(net * SUM(amount) OVER line / SUM(amount) OVER doc, 2)
       - ROUND(net * (SUM(amount) OVER line - amount) / SUM(amount) OVER doc, 2)
  END`);
const WINDOWS = Prisma.raw(`
  WINDOW doc AS (PARTITION BY "documentId"),
    line AS (PARTITION BY "documentId" ORDER BY "sortOrder", id)`);

const refundsPaid = refunds('sale_return_settlements');

/**
 * A row per line sold, and one per line returned with its amounts below 0,
 * so the sums are the gross profit of the period. Goods returned faulty
 * bring no cost back. A back-order has no cost until it is bought.
 */
export function profitLines({ filters: f, branches }: ReportInput): Prisma.Sql {
  const documents = (methods: Prisma.Sql, seller: string) =>
    where(
      Prisma.sql`d."deletedAt" IS NULL`,
      AccountingSupport.sql(branches, 'd'),
      inPeriod('d.date', f),
      isIn('d."customerId"', f.customerId),
      isIn(seller, f.sellerId),
      isIn('d."createdById"', f.createdById),
      isIn('d."paymentStatus"', f.status),
      paidWith(methods, f.paymentMethodId),
    );
  return Prisma.sql`
    SELECT x.*, p.id AS "productId", ${PRODUCT_NAME} AS product,
      p."brandId", p."categoryId", c.name AS customer, b.name AS branch,
      s.name AS seller, u.name AS "createdBy", x.sale - x.cost AS profit
    FROM (
      SELECT *, ${SHARE} AS sale FROM (
        SELECT i.id, d.id AS "documentId", d.date, d."numberValue" AS sequence,
          d.number, 'SALE' AS kind, d."customerId", d."branchId", d."sellerId",
          d."createdById", d."paymentStatus"::text AS status,
          ${methodNames(salePayments)} AS "paymentMethod",
          i."variantId", i.serial, i."sortOrder", i.quantity, i.cost,
          i."lineTotal" + i."careCharge" AS amount,
          d."grandTotal" + d."tradeInTotal" AS net
        FROM sales d
        JOIN sale_items i ON i."saleId" = d.id AND i.kind <> 'TRADE_IN'
        WHERE ${documents(salePayments, 'd."sellerId"')}
        UNION ALL
        SELECT i.id, d.id, d.date, d."numberValue", d.number, 'RETURN',
          d."customerId", d."branchId", o."sellerId", d."createdById",
          d."paymentStatus"::text, ${methodNames(refundsPaid)},
          i."variantId", l.serial, i."sortOrder", -i.quantity, -i.cost,
          i."lineTotal", -d."grandTotal"
        FROM sale_returns d
        JOIN sale_return_items i ON i."returnId" = d.id
        LEFT JOIN sale_items l ON l.id = i."saleItemId"
        LEFT JOIN sales o ON o.id = l."saleId"
        WHERE ${documents(refundsPaid, 'o."sellerId"')}
      ) lines ${WINDOWS}
    ) x
    JOIN product_variants v ON v.id = x."variantId"
    JOIN products p ON p.id = v."productId"
    JOIN contacts c ON c.id = x."customerId"
    JOIN branches b ON b.id = x."branchId"
    LEFT JOIN users s ON s.id = x."sellerId"
    LEFT JOIN users u ON u.id = x."createdById"
    WHERE ${where(
      productMatches(f),
      contains(f.search, 'x.number', 'x.serial', 'p.name', 'c.name', 'c.phone'),
    )}`;
}

const amounts = [
  money('sale', 'Sale', { total: true, always: true, weight: 1.4 }),
  money('cost', 'Cost', { total: true, always: true, weight: 1.4 }),
  money('profit', 'Profit', { total: true, always: true, weight: 1.4 }),
];

const shared = {
  group: 'Money',
  permission: 'profit:read',
  exportPermission: 'profit:export',
  statement: true,
  filters: FILTERS,
  statuses: Object.values(DocPaymentStatus),
} as const;

const profit: ReportDefinition = {
  ...shared,
  key: 'profit',
  title: 'Profit and loss',
  columns: [
    date('date', 'Date', { always: true, weight: 1.6 }),
    text('number', 'Invoice', { always: true, weight: 1.2 }),
    status('kind', 'Type', { weight: 0.9 }),
    text('product', 'Product', { always: true, weight: 2.2 }),
    text('serial', 'Serial', { weight: 2.2 }),
    text('customer', 'Customer', { weight: 1.5 }),
    text('seller', 'Seller', { weight: 1.3 }),
    text('createdBy', 'Created by', { weight: 1.3 }),
    text('branch', 'Branch', { weight: 1.3 }),
    text('paymentMethod', 'Payment method', { weight: 1.3 }),
    status('status', 'Status', { weight: 1.2 }),
    count('quantity', 'Qty', { total: true, weight: 0.6 }),
    ...amounts,
  ],
  order: [
    ['date', 'desc'],
    ['sequence', 'desc'],
    ['documentId', 'asc'],
    ['sortOrder', 'asc'],
  ],
  query: profitLines,
};

/** The same lines added up; `id` and `name` are SQL on them (`t`). */
const profitBy = (
  by: string,
  label: string,
  id: string,
  name: string,
  join = '',
): ReportDefinition => ({
  ...shared,
  key: `profit-by-${by}`,
  title: `Profit by ${by}`,
  columns: [
    text('name', label, { always: true, weight: 3 }),
    count('quantity', 'Qty', { total: true }),
    ...amounts,
  ],
  order: [
    ['profit', 'desc'],
    ['name', 'asc'],
  ],
  query: (input) => Prisma.sql`
    SELECT ${Prisma.raw(id)} AS id, MAX(${Prisma.raw(name)}) AS name,
      SUM(t.quantity)::int AS quantity, SUM(t.sale) AS sale,
      SUM(t.cost) AS cost, SUM(t.profit) AS profit
    FROM (${profitLines(input)}) t ${Prisma.raw(join)}
    GROUP BY 1`,
});

export const PROFIT_REPORTS: ReportDefinition[] = [
  profit,
  profitBy('invoice', 'Invoice', 't."documentId"', 't.number'),
  profitBy(
    'product',
    'Product',
    't."productId"',
    'g.name',
    'JOIN products g ON g.id = t."productId"',
  ),
  profitBy(
    'brand',
    'Brand',
    `COALESCE(t."brandId", 'none')`,
    `COALESCE(g.name, 'No brand')`,
    'LEFT JOIN brands g ON g.id = t."brandId"',
  ),
  profitBy(
    'category',
    'Category',
    't."categoryId"',
    'g.name',
    'JOIN categories g ON g.id = t."categoryId"',
  ),
  profitBy(
    'seller',
    'Seller',
    `COALESCE(t."sellerId", 'none')`,
    `COALESCE(t.seller, 'No seller')`,
  ),
];
