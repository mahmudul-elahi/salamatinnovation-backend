import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { hasPermission } from '../../common/authorization/can-grant.js';
import type { Permission } from '../../common/constants/permissions.constants.js';
import { createPaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  AccountingSupport,
  type BranchFilter,
} from '../accounting/services/accounting-support.js';
import { nextDay, wallClock } from '../attendance/attendance-rules.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { profitLines } from '../reports/definitions/profit.reports.js';
import { contains, PRODUCT_NAME } from '../reports/report-sql.js';
import { COMPANY_SETTINGS } from '../settings/definitions/company.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { DayClosingsService } from './day-closings.service.js';
import type {
  DayReport,
  DayRowsDto,
  DayRowsQueryDto,
} from './dto/day-rows.dto.js';

interface Input {
  day: string;
  date: Date;
  branches: BranchFilter;
  timeZone: string;
}

interface Raw {
  id: string;
  date: Date;
  number: string | null;
  party: string | null;
  createdBy: string | null;
  paymentMethod: string | null;
  total: Prisma.Decimal | null;
  status: string | null;
  sale: Prisma.Decimal | null;
  cost: Prisma.Decimal | null;
  quantity: number | null;
  opening: Prisma.Decimal | null;
  moneyIn: Prisma.Decimal | null;
  moneyOut: Prisma.Decimal | null;
}

/** What each report needs besides closing:read. */
const PERMISSIONS: Partial<Record<DayReport, Permission>> = {
  'profit-loss': 'profit:read',
  'balance-sheet': 'accounting:read',
  stock: 'inventory:read',
};

const NONE = Prisma.sql`NULL::numeric AS sale, NULL::numeric AS cost,
  NULL::int AS quantity, NULL::numeric AS opening,
  NULL::numeric AS "moneyIn", NULL::numeric AS "moneyOut"`;

/** A row per invoice sold or returned that day, with its profit. */
const profitLoss = ({ day, branches }: Input) => Prisma.sql`
  SELECT t."documentId" AS id, MAX(t.date) AS date, MAX(t.number) AS number,
    MAX(t.customer) AS party,
    COALESCE(MAX(t.seller), MAX(t."createdBy")) AS "createdBy",
    MAX(t."paymentMethod") AS "paymentMethod", SUM(t.profit) AS total,
    MAX(t.status) AS status, SUM(t.sale) AS sale, SUM(t.cost) AS cost,
    SUM(t.quantity)::int AS quantity, NULL::numeric AS opening,
    NULL::numeric AS "moneyIn", NULL::numeric AS "moneyOut"
  FROM (${profitLines({ filters: { from: day, to: day }, branches })}) t
  GROUP BY t."documentId"`;

/**
 * What each account holds at the end of the day. Income less expenses so far
 * is one row of equity, so both sides add up to the same.
 */
const balanceSheet = ({ date, branches }: Input) => Prisma.sql`
  SELECT a.id, ${date}::date AS date, a.code AS number, a.name AS party,
    NULL::text AS "createdBy", NULL::text AS "paymentMethod",
    CASE WHEN a.type = 'ASSET' THEN SUM(l.debit - l.credit)
      ELSE SUM(l.credit - l.debit) END AS total,
    a.type::text AS status, ${NONE}
  FROM journal_lines l JOIN accounts a ON a.id = l."accountId"
  WHERE l.date <= ${date} AND ${AccountingSupport.sql(branches, 'l')}
    AND a.type IN ('ASSET', 'LIABILITY', 'EQUITY')
  GROUP BY a.id HAVING SUM(l.debit - l.credit) <> 0
  UNION ALL
  SELECT 'profit-to-date', ${date}::date, NULL, 'Profit to date', NULL, NULL,
    SUM(l.credit - l.debit), 'EQUITY', ${NONE}
  FROM journal_lines l JOIN accounts a ON a.id = l."accountId"
  WHERE l.date <= ${date} AND ${AccountingSupport.sql(branches, 'l')}
    AND a.type IN ('INCOME', 'EXPENSE')
  HAVING SUM(l.credit - l.debit) <> 0`;

/** Every stock movement written that day. */
const stock = ({ day, branches, timeZone }: Input) => Prisma.sql`
  SELECT m.id, ${day}::date AS date,
    COALESCE(sale.number, sr.number, pu.number, pr.number, st.number,
      sa.number) AS number,
    ${PRODUCT_NAME} || COALESCE(' (' || s.serial || ')', '') AS party,
    u.name AS "createdBy", NULL::text AS "paymentMethod", m.value AS total,
    m.reason::text AS status, NULL::numeric AS sale, NULL::numeric AS cost,
    m.quantity, NULL::numeric AS opening, NULL::numeric AS "moneyIn",
    NULL::numeric AS "moneyOut"
  FROM stock_movements m
  JOIN product_variants v ON v.id = m."variantId"
  JOIN products p ON p.id = v."productId"
  LEFT JOIN serial_units s ON s.id = m."serialUnitId"
  LEFT JOIN users u ON u.id = m."createdById"
  LEFT JOIN sales sale ON m."sourceType" = 'SALE' AND sale.id = m."sourceId"
  LEFT JOIN sale_returns sr
    ON m."sourceType" = 'SALE_RETURN' AND sr.id = m."sourceId"
  LEFT JOIN purchases pu
    ON m."sourceType" = 'PURCHASE' AND pu.id = m."sourceId"
  LEFT JOIN purchase_returns pr
    ON m."sourceType" = 'PURCHASE_RETURN' AND pr.id = m."sourceId"
  LEFT JOIN stock_transfers st
    ON m."sourceType" = 'STOCK_TRANSFER' AND st.id = m."sourceId"
  LEFT JOIN stock_adjustments sa
    ON m."sourceType" = 'STOCK_ADJUSTMENT' AND sa.id = m."sourceId"
  WHERE ${AccountingSupport.sql(branches, 'm')}
    AND m."createdAt" >= ${wallClock(timeZone, day, '00:00')}
    AND m."createdAt" < ${wallClock(timeZone, nextDay(day), '00:00')}`;

/** What each payment method held before the day, moved, and holds after. */
const closingBalance = ({ date, branches }: Input) => Prisma.sql`
  SELECT m.id, ${date}::date AS date, m."accountNo" AS number,
    m.name AS party, NULL::text AS "createdBy", m.name AS "paymentMethod",
    SUM(l.debit - l.credit) AS total, m.type::text AS status,
    NULL::numeric AS sale, NULL::numeric AS cost, NULL::int AS quantity,
    COALESCE(SUM(l.debit - l.credit) FILTER (WHERE l.date < ${date}), 0)
      AS opening,
    COALESCE(SUM(l.debit) FILTER (WHERE l.date = ${date}), 0) AS "moneyIn",
    COALESCE(SUM(l.credit) FILTER (WHERE l.date = ${date}), 0) AS "moneyOut"
  FROM journal_lines l JOIN payment_methods m ON m.id = l."paymentMethodId"
  WHERE l.date <= ${date} AND ${AccountingSupport.sql(branches, 'l')}
  GROUP BY m.id`;

const QUERIES: Record<DayReport, (input: Input) => Prisma.Sql> = {
  'profit-loss': profitLoss,
  'balance-sheet': balanceSheet,
  stock,
  'closing-balance': closingBalance,
};

/** The report tabs of the daily closing: one day, in one row shape. */
@Injectable()
export class DayRowsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly closings: DayClosingsService,
    private readonly settings: SettingsService,
  ) {}

  async page(
    user: AuthenticatedUser,
    scope: BranchScope,
    day: string,
    report: DayReport,
    query: DayRowsQueryDto,
  ): Promise<DayRowsDto> {
    const needed = PERMISSIONS[report];
    if (needed && !hasPermission(user, needed)) {
      throw new ForbiddenException(`This report needs ${needed}.`);
    }
    const { branchIds, date } = await this.closings.readTarget(
      scope,
      query.branchId,
      day,
    );
    const { timeZone } = await this.settings.get(COMPANY_SETTINGS);
    const showCosts =
      report !== 'stock' || hasPermission(user, 'inventory:costs');
    const matching = Prisma.sql`
      SELECT * FROM (${QUERIES[report]({
        day,
        date,
        branches: { all: false, ids: branchIds },
        timeZone,
      })}) r
      WHERE ${contains(query.search?.trim(), 'r.number', 'r.party', 'r."createdBy"') ?? Prisma.sql`TRUE`}`;
    // A hidden cost must not show through the order either.
    const sortBy =
      !query.sortBy || (query.sortBy === 'total' && !showCosts)
        ? 'number'
        : query.sortBy;
    const order = Prisma.raw(
      `"${sortBy}" ${query.sortBy && query.sortOrder === 'desc' ? 'DESC' : 'ASC'} NULLS LAST, id`,
    );
    const [rows, [sums]] = await Promise.all([
      this.prisma.$queryRaw<Raw[]>`
        ${matching} ORDER BY ${order} LIMIT ${query.limit} OFFSET ${query.skip}`,
      this.prisma.$queryRaw<
        {
          rowCount: number;
          total: Prisma.Decimal;
          assets: Prisma.Decimal;
          liabilities: Prisma.Decimal;
          equity: Prisma.Decimal;
        }[]
      >`
        SELECT COUNT(*)::int AS "rowCount", COALESCE(SUM(t.total), 0) AS total,
          COALESCE(SUM(t.total) FILTER (WHERE t.status = 'ASSET'), 0) AS assets,
          COALESCE(SUM(t.total) FILTER (WHERE t.status = 'LIABILITY'), 0)
            AS liabilities,
          COALESCE(SUM(t.total) FILTER (WHERE t.status = 'EQUITY'), 0) AS equity
        FROM (${matching}) t`,
    ]);
    const isSheet = report === 'balance-sheet';
    const { rowCount, total, assets, liabilities, equity } = sums!;
    return {
      ...createPaginatedResult(
        rows.map((row) => ({
          id: row.id,
          date: toCalendarDate(row.date),
          number: row.number,
          party: row.party,
          createdBy: row.createdBy,
          paymentMethod: row.paymentMethod,
          total: showCosts ? moneyText(row.total) : null,
          paidAmount: null,
          dueAmount: null,
          status: row.status,
          sale: moneyText(row.sale),
          cost: moneyText(row.cost),
          quantity: row.quantity,
          opening: moneyText(row.opening),
          moneyIn: moneyText(row.moneyIn),
          moneyOut: moneyText(row.moneyOut),
        })),
        rowCount,
        query.page,
        query.limit,
      ),
      totals: {
        total: !showCosts
          ? null
          : moneyText(
              isSheet ? assets.minus(liabilities).minus(equity) : total,
            ),
        assets: isSheet ? moneyText(assets) : null,
        liabilities: isSheet ? moneyText(liabilities) : null,
        equity: isSheet ? moneyText(equity) : null,
      },
    };
  }
}
