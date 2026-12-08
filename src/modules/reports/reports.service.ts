import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { hasPermission } from '../../common/authorization/can-grant.js';
import { createPaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  AccountingSupport,
  type BranchFilter,
} from '../accounting/services/accounting-support.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CLOSING_REPORTS } from './definitions/closing.reports.js';
import { INVENTORY_REPORTS } from './definitions/inventory.reports.js';
import { MONEY_REPORTS } from './definitions/money.reports.js';
import { PROFIT_REPORTS } from './definitions/profit.reports.js';
import { TRADE_REPORTS } from './definitions/trade.reports.js';
import type { ReportInfoDto, ReportPageDto } from './dto/report.dto.js';
import type {
  ReportColumn,
  ReportDefinition,
  ReportInput,
} from './report-definition.js';
import { parseFilters, PERIOD } from './report-filters.js';

export const REPORTS: readonly ReportDefinition[] = [
  ...TRADE_REPORTS,
  ...INVENTORY_REPORTS,
  ...MONEY_REPORTS,
  ...CLOSING_REPORTS,
  ...PROFIT_REPORTS,
];

/** A statement is a report of today only. */
export type ReportMode = 'report' | 'statement';

export type ReportValue = string | number | null;
export type ReportRow = Record<string, ReportValue>;

type RawRow = Record<string, unknown>;

/** Page, limit and order; everything else in a query is a filter. */
const PAGING = ['page', 'limit', 'sortBy', 'sortOrder'];

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: AccountingSupport,
  ) {}

  catalog(user: AuthenticatedUser, mode: ReportMode): ReportInfoDto[] {
    return REPORTS.filter(
      (report) =>
        (mode === 'report' || report.statement) &&
        hasPermission(user, report.permission),
    ).map((report) => toInfo(report, mode));
  }

  /** The report, when there is one and the user may see its records. */
  find(
    user: AuthenticatedUser,
    key: string,
    mode: ReportMode,
  ): ReportDefinition {
    const report = REPORTS.find((r) => r.key === key);
    if (!report || (mode === 'statement' && !report.statement)) {
      throw new NotFoundException('There is no such report.');
    }
    if (!hasPermission(user, report.permission)) {
      throw new ForbiddenException(`This report needs ${report.permission}.`);
    }
    return report;
  }

  /** Checks the filters and settles the branches and, for a statement, the day. */
  async input(
    report: ReportDefinition,
    mode: ReportMode,
    scope: BranchScope,
    raw: Record<string, unknown>,
  ): Promise<ReportInput> {
    const filters = parseFilters(raw, filtersOf(report, mode), report.statuses);
    if (mode === 'statement' && report.filters.includes('from')) {
      const today = toCalendarDate(await this.support.today());
      filters.from = today;
      filters.to = today;
    }
    return { filters, branches: this.branches(scope, filters.branchId) };
  }

  async page(
    user: AuthenticatedUser,
    scope: BranchScope,
    key: string,
    mode: ReportMode,
    query: Record<string, unknown>,
  ): Promise<ReportPageDto> {
    const report = this.find(user, key, mode);
    const raw = Object.fromEntries(
      Object.entries(query).filter(([name]) => !PAGING.includes(name)),
    );
    const input = await this.input(report, mode, scope, raw);
    const page = wholeNumber(query.page, 'page', 1, 1_000_000);
    const limit = wholeNumber(query.limit, 'limit', 20, 100);
    const [rows, { total, totals }] = await Promise.all([
      this.rows(report, input, {
        order: orderBy(report, query.sortBy, query.sortOrder),
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.totals(report, input),
    ]);
    return {
      report: toInfo(report, mode),
      from: input.filters.from ?? null,
      to: input.filters.to ?? null,
      ...createPaginatedResult(rows, total, page, limit),
      totals,
    };
  }

  async rows(
    report: ReportDefinition,
    input: ReportInput,
    {
      order = orderBy(report),
      skip = 0,
      take,
    }: { order?: Prisma.Sql; skip?: number; take: number },
  ): Promise<ReportRow[]> {
    const rows = await this.prisma.$queryRaw<RawRow[]>`
      SELECT * FROM (${report.query(input)}) report
      ORDER BY ${order} LIMIT ${take} OFFSET ${skip}`;
    return rows.map((row) => ({
      id: row.id as string,
      ...Object.fromEntries(
        report.columns.map((column) => [
          column.key,
          valueOf(column, row[column.key]),
        ]),
      ),
    }));
  }

  /** How many rows match, and the sums of the columns that have one. */
  async totals(
    report: ReportDefinition,
    input: ReportInput,
  ): Promise<{ total: number; totals: Record<string, string | number> }> {
    const summed = report.columns.filter((column) => column.total);
    const sums = summed.map(({ key }) =>
      Prisma.raw(`COALESCE(SUM("${key}"), 0) AS "${key}"`),
    );
    const [row] = await this.prisma.$queryRaw<RawRow[]>`
      SELECT ${Prisma.join([Prisma.sql`COUNT(*)::int AS "rowCount"`, ...sums])}
      FROM (${report.query(input)}) report`;
    return {
      total: row.rowCount as number,
      totals: Object.fromEntries(
        summed.map((column) => [column.key, valueOf(column, row[column.key])!]),
      ),
    };
  }

  /** The branches asked for, else the selected one, else all of the user's. */
  private branches(scope: BranchScope, ids?: string[]): BranchFilter {
    if (!ids) return this.support.branches(scope);
    for (const id of ids) this.support.branches(scope, id);
    return { all: false, ids };
  }
}

const filtersOf = (report: ReportDefinition, mode: ReportMode) =>
  mode === 'statement'
    ? report.filters.filter((name) => !PERIOD.includes(name))
    : report.filters;

const toInfo = (report: ReportDefinition, mode: ReportMode): ReportInfoDto => ({
  key: report.key,
  title: report.title,
  group: report.group,
  columns: report.columns.map(({ key, label, type, total, always }) => ({
    key,
    label,
    type,
    total: total ?? false,
    always: always ?? false,
  })),
  filters: [...filtersOf(report, mode)],
  statuses: [...(report.statuses ?? [])],
});

/** The column asked for (one of the report's), then the report's own order. */
function orderBy(
  report: ReportDefinition,
  sortBy?: unknown,
  sortOrder?: unknown,
): Prisma.Sql {
  if (sortOrder !== undefined && sortOrder !== 'asc' && sortOrder !== 'desc') {
    throw new BadRequestException('sortOrder must be asc or desc.');
  }
  const keys = report.columns.map((column) => column.key);
  if (sortBy !== undefined && !keys.includes(sortBy as string)) {
    throw new BadRequestException(`sortBy must be one of: ${keys.join(', ')}`);
  }
  const own = report.order.map(([column, direction]): [string, string] => [
    column,
    sortBy === undefined ? (sortOrder ?? direction) : direction,
  ]);
  const order =
    sortBy === undefined
      ? own
      : [[sortBy as string, sortOrder ?? 'desc'] as [string, string], ...own];
  return Prisma.raw(
    [...order, ['id', 'asc']]
      .map(([column, direction]) => `"${column}" ${direction} NULLS LAST`)
      .join(', '),
  );
}

function valueOf(column: ReportColumn, value: unknown): ReportValue {
  if (value === null || value === undefined) return null;
  switch (column.type) {
    case 'money':
      return new Decimal(String(value as string)).toFixed(2);
    case 'number':
      return Number(value);
    case 'date':
      return toCalendarDate(value as Date);
    default:
      return column.map ? column.map(value as string) : (value as string);
  }
}

function wholeNumber(
  raw: unknown,
  name: string,
  fallback: number,
  max: number,
): number {
  if (raw === undefined || raw === '') return fallback;
  const value = typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new BadRequestException(
      `${name} must be a whole number from 1 to ${max}.`,
    );
  }
  return value;
}
