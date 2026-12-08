import { Injectable } from '@nestjs/common';
import { Prisma, SystemAccount } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { toCalendarDate } from '../../common/time/calendar-date.js';
import { PrismaService } from '../../database/prisma.service.js';
import { JournalSource } from '../accounting/ledger/journal-sources.js';
import {
  AccountingSupport,
  type BranchFilter,
} from '../accounting/services/accounting-support.js';
import type { BranchScope } from '../branches/branch-scope.js';
import {
  chartPeriods,
  chartUnit,
  type ChartUnit,
  type DateRange,
  namedRange,
  RangeName,
} from './date-range.js';
import {
  type DocumentTotals,
  documentTotals,
  inRange,
} from './document-totals.js';
import type {
  IncomeStatementDto,
  PaymentChartDto,
  RangeQueryDto,
  StatisticsDto,
  TopCustomersDto,
  TopProductsDto,
  TopQueryDto,
  TradeChartDto,
  TradingResultDto,
} from './dto/dashboard.dto.js';

const RECEIVED: string[] = [
  JournalSource.PaymentReceived,
  JournalSource.AdvanceReceived,
  JournalSource.PurchaseRefund,
];
const SENT: string[] = [
  JournalSource.PaymentSent,
  JournalSource.AdvanceSent,
  JournalSource.SaleRefund,
  // Unrecorded purchases are paid in their own entry.
  JournalSource.Purchase,
];

const FORMAT: Record<ChartUnit, string> = {
  day: 'YYYY-MM-DD',
  month: 'YYYY-MM',
  year: 'YYYY',
};

interface Period {
  range: DateRange;
  branches: BranchFilter;
  shown: { from: string | null; to: string | null };
}

/** The dashboard (Laravel DashboardService) and the profit figures. */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: AccountingSupport,
  ) {}

  async statistics(
    scope: BranchScope,
    query: RangeQueryDto,
  ): Promise<StatisticsDto> {
    const { range, branches, shown } = await this.period(
      scope,
      query,
      RangeName.Total,
    );
    const [totals, [people]] = await Promise.all([
      documentTotals(this.prisma, range, branches),
      this.prisma.$queryRaw<{ customers: number; suppliers: number }[]>`
        SELECT
          (SELECT COUNT(DISTINCT d."customerId")::int FROM sales d
            WHERE d."deletedAt" IS NULL AND ${inRange('d', range, branches)}) AS customers,
          (SELECT COUNT(DISTINCT d."supplierId")::int FROM purchases d
            WHERE d."deletedAt" IS NULL AND d.kind = 'NORMAL'
              AND ${inRange('d', range, branches)}) AS suppliers`,
    ]);
    const { sales, purchases, saleReturns, purchaseReturns } = totals;
    return {
      ...shown,
      sales,
      purchases,
      saleReturns,
      purchaseReturns,
      ...people,
    };
  }

  async trade(
    scope: BranchScope,
    query: RangeQueryDto,
  ): Promise<TradeChartDto> {
    const period = await this.period(scope, query, RangeName.ThisMonth);
    const tables = {
      sales: 'sales',
      purchases: 'purchases',
      saleReturns: 'sale_returns',
      purchaseReturns: 'purchase_returns',
    };
    return this.chart(
      period,
      Object.keys(tables) as (keyof typeof tables)[],
      Prisma.join(
        Object.entries(tables).map(
          ([name, table]) => Prisma.sql`
            SELECT ${name}::text AS name, d.date, d."grandTotal" AS amount
            FROM ${Prisma.raw(table)} d
            WHERE d."deletedAt" IS NULL
              AND ${inRange('d', period.range, period.branches)}`,
        ),
        ' UNION ALL ',
      ),
    );
  }

  /** Customers' and suppliers' money; a void counts against what it undid. */
  async payments(
    scope: BranchScope,
    query: RangeQueryDto,
  ): Promise<PaymentChartDto> {
    const period = await this.period(scope, query, RangeName.ThisMonth);
    const chart = await this.chart(
      period,
      ['received', 'sent'],
      Prisma.sql`
        SELECT CASE WHEN t.source IN (${Prisma.join(RECEIVED)})
            THEN 'received' ELSE 'sent' END AS name, t.date,
          CASE WHEN t.source IN (${Prisma.join(RECEIVED)})
            THEN t.amount ELSE -t.amount END AS amount
        FROM (
          SELECT COALESCE(o."sourceType", e."sourceType") AS source, l.date,
            l.debit - l.credit AS amount
          FROM journal_lines l
          JOIN journal_entries e ON e.id = l."entryId"
          LEFT JOIN journal_entries o ON o.id = e."reversalOfId"
          WHERE l."paymentMethodId" IS NOT NULL
            AND ${inRange('l', period.range, period.branches)}
        ) t
        WHERE t.source IN (${Prisma.join([...RECEIVED, ...SENT])})`,
    );
    const total = (key: 'received' | 'sent') =>
      chart.items
        .reduce((sum, item) => sum.plus(item[key]), new Decimal(0))
        .toFixed(2);
    return { ...chart, received: total('received'), sent: total('sent') };
  }

  /** By quantity sold. */
  async topProducts(
    scope: BranchScope,
    query: TopQueryDto,
  ): Promise<TopProductsDto> {
    const { range, branches, shown } = await this.period(
      scope,
      query,
      RangeName.ThisYear,
    );
    const items = await this.prisma.$queryRaw<TopProductsDto['items']>`
      SELECT p.id, p.name, SUM(i.quantity)::int AS quantity,
        ROUND(SUM(i."lineTotal"), 2)::text AS total
      FROM sales d
      JOIN sale_items i ON i."saleId" = d.id AND i.kind IN ('STOCK', 'BACKORDER')
      JOIN product_variants v ON v.id = i."variantId"
      JOIN products p ON p.id = v."productId"
      WHERE d."deletedAt" IS NULL AND ${inRange('d', range, branches)}
      GROUP BY p.id
      ORDER BY SUM(i.quantity) DESC, SUM(i."lineTotal") DESC, p.id
      LIMIT ${query.limit}`;
    return { ...shown, items };
  }

  /** By number of sales. */
  async topCustomers(
    scope: BranchScope,
    query: TopQueryDto,
  ): Promise<TopCustomersDto> {
    const { range, branches, shown } = await this.period(
      scope,
      query,
      RangeName.ThisMonth,
    );
    const items = await this.prisma.$queryRaw<TopCustomersDto['items']>`
      SELECT c.id, c.name, c.phone, COUNT(*)::int AS sales,
        ROUND(SUM(d."grandTotal"), 2)::text AS total
      FROM sales d
      JOIN contacts c ON c.id = d."customerId"
      WHERE d."deletedAt" IS NULL AND ${inRange('d', range, branches)}
      GROUP BY c.id
      ORDER BY COUNT(*) DESC, SUM(d."grandTotal") DESC, c.id
      LIMIT ${query.limit}`;
    return { ...shown, items };
  }

  /** Laravel's profit-loss statistic. */
  async tradingResult(
    scope: BranchScope,
    query: RangeQueryDto,
  ): Promise<TradingResultDto> {
    const { range, branches, shown } = await this.period(
      scope,
      query,
      RangeName.ThisMonth,
    );
    return {
      ...shown,
      ...tradingResult(await documentTotals(this.prisma, range, branches)),
    };
  }

  /** From the journal: what was earned and what it cost, paid or not. */
  async incomeStatement(
    scope: BranchScope,
    query: RangeQueryDto,
  ): Promise<IncomeStatementDto> {
    const { range, branches, shown } = await this.period(
      scope,
      query,
      RangeName.ThisMonth,
    );
    const rows = await this.prisma.$queryRaw<
      {
        accountId: string;
        code: string;
        name: string;
        systemKey: SystemAccount | null;
        type: 'INCOME' | 'EXPENSE';
        credit: string;
      }[]
    >`
      SELECT a.id AS "accountId", a.code, a.name, a."systemKey"::text,
        a.type::text, SUM(l.credit - l.debit)::text AS credit
      FROM journal_lines l
      JOIN accounts a ON a.id = l."accountId"
      WHERE a.type IN ('INCOME', 'EXPENSE') AND ${inRange('l', range, branches)}
      GROUP BY a.id HAVING SUM(l.credit - l.debit) <> 0
      ORDER BY a.code`;
    const own: (SystemAccount | null)[] = [
      SystemAccount.SALES,
      SystemAccount.SALES_RETURNS,
      SystemAccount.COST_OF_GOODS_SOLD,
    ];
    const of = (key: SystemAccount) =>
      new Decimal(rows.find((row) => row.systemKey === key)?.credit ?? 0);
    const list = (type: 'INCOME' | 'EXPENSE') => {
      const items = rows
        .filter((row) => row.type === type && !own.includes(row.systemKey))
        .map(({ accountId, code, name, credit }) => ({
          accountId,
          code,
          name,
          amount: new Decimal(credit).times(type === 'INCOME' ? 1 : -1),
        }));
      return {
        items: items.map(({ amount, ...item }) => ({
          ...item,
          total: amount.toFixed(2),
        })),
        total: items.reduce((sum, i) => sum.plus(i.amount), new Decimal(0)),
      };
    };
    const sales = of(SystemAccount.SALES);
    const saleReturns = of(SystemAccount.SALES_RETURNS).neg();
    const cost = of(SystemAccount.COST_OF_GOODS_SOLD).neg();
    const netSales = sales.minus(saleReturns);
    const gross = netSales.minus(cost);
    const income = list('INCOME');
    const expenses = list('EXPENSE');
    return {
      ...shown,
      sales: sales.toFixed(2),
      saleReturns: saleReturns.toFixed(2),
      netSales: netSales.toFixed(2),
      costOfGoods: cost.toFixed(2),
      grossProfit: gross.toFixed(2),
      otherIncome: income.items,
      totalOtherIncome: income.total.toFixed(2),
      expenses: expenses.items,
      totalExpenses: expenses.total.toFixed(2),
      netProfit: gross.plus(income.total).minus(expenses.total).toFixed(2),
    };
  }

  private async period(
    scope: BranchScope,
    query: RangeQueryDto,
    fallback: RangeName,
  ): Promise<Period> {
    const branches = this.support.branches(scope, query.branchId);
    const range =
      query.from || query.to
        ? AccountingSupport.period(query)
        : namedRange(query.range ?? fallback, await this.support.today());
    return {
      range,
      branches,
      shown: {
        from: range.from && toCalendarDate(range.from),
        to: range.to && toCalendarDate(range.to),
      },
    };
  }

  /** Sums `rows` (name, date, amount) per day, month or year, 0 where there are none. */
  private async chart<K extends string>(
    { range, shown }: Period,
    names: K[],
    rows: Prisma.Sql,
  ) {
    const today = await this.support.today();
    let { from, to } = range;
    if (!from || !to) {
      const [ends] = await this.prisma.$queryRaw<
        { first: Date | null; last: Date | null }[]
      >`SELECT MIN(date) AS first, MAX(date) AS last FROM (${rows}) r`;
      to ??= ends.last && ends.last > today ? ends.last : today;
      from ??= ends.first ?? to;
      if (from > to) to = from;
    }
    // All time is by year, as in Laravel.
    const unit: ChartUnit =
      !range.from && !range.to ? 'year' : chartUnit(from, to);
    const found = await this.prisma.$queryRaw<
      { period: string; name: K; total: string }[]
    >`
      SELECT to_char(date, ${FORMAT[unit]}::text) AS period, name,
        ROUND(SUM(amount), 2)::text AS total
      FROM (${rows}) r GROUP BY 1, 2`;
    const totals = new Map(
      found.map((r) => [`${r.period} ${r.name}`, r.total]),
    );
    return {
      ...shown,
      unit,
      items: chartPeriods(from, to, unit).map((period) => ({
        period,
        ...(Object.fromEntries(
          names.map((name) => [
            name,
            totals.get(`${period} ${name}`) ?? '0.00',
          ]),
        ) as Record<K, string>),
      })),
    };
  }
}

/** (sales + purchase returns) - (purchases + sale returns + expenses). */
export function tradingResult(
  totals: Pick<
    DocumentTotals,
    'sales' | 'purchaseReturns' | 'purchases' | 'saleReturns' | 'expenses'
  >,
): Omit<TradingResultDto, 'from' | 'to'> {
  const result = new Decimal(totals.sales.total)
    .plus(totals.purchaseReturns.total)
    .minus(totals.purchases.total)
    .minus(totals.saleReturns.total)
    .minus(totals.expenses.total);
  return {
    sales: totals.sales.total,
    purchaseReturns: totals.purchaseReturns.total,
    purchases: totals.purchases.total,
    saleReturns: totals.saleReturns.total,
    expenses: totals.expenses.total,
    result: result.toFixed(2),
    status: result.lt(0) ? 'loss' : 'profit',
  };
}
