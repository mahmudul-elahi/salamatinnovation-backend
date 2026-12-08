import type { Prisma } from '@prisma/client';
import type { Permission } from '../../common/constants/permissions.constants.js';
import type { BranchFilter } from '../accounting/services/accounting-support.js';
import type { FilterName, ReportFilters } from './report-filters.js';

export type ReportColumnType = 'text' | 'date' | 'number' | 'money' | 'status';

export interface ReportColumn {
  /** The query's column, and the key in each row. */
  key: string;
  label: string;
  type: ReportColumnType;
  /** Added up over every row that matches. */
  total?: true;
  /** Always printed; the others can be left out of a file. */
  always?: true;
  /** Share of the page width in a PDF. */
  weight?: number;
  /** Changes what the query returned. */
  map?: (value: string) => string;
}

export interface ReportInput {
  filters: ReportFilters;
  branches: BranchFilter;
}

/**
 * A report is a query with a row per line and a column per `columns` key,
 * plus `id`. The engine (`ReportsService`) adds the totals, order and pages.
 */
export interface ReportDefinition {
  key: string;
  title: string;
  group: 'Trade' | 'Inventory' | 'Money';
  /** Needed besides reports:read or statements:read. */
  permission: Permission;
  /** Needed for a file, besides reports:export or statements:export. */
  exportPermission?: Permission;
  /** Offered as a statement too: the same rows for today only. */
  statement?: true;
  columns: ReportColumn[];
  filters: readonly FilterName[];
  /** Values of the `status` filter. */
  statuses?: readonly string[];
  /** Query columns, first to last. */
  order: [column: string, direction: 'asc' | 'desc'][];
  query(input: ReportInput): Prisma.Sql;
}

const column =
  (type: ReportColumnType) =>
  (
    key: string,
    label: string,
    more: Omit<ReportColumn, 'key' | 'label' | 'type'> = {},
  ): ReportColumn => ({ key, label, type, ...more });

export const text = column('text');
export const date = column('date');
export const count = column('number');
export const money = column('money');
export const status = column('status');
