import { Prisma } from '@prisma/client';
import { fromCalendarDate } from '../../common/time/calendar-date.js';
import type { ReportFilters } from './report-filters.js';

/** A condition; empty ones are left out. */
type Condition = Prisma.Sql | '' | null | undefined;

// Column names below come from the definitions, never from a request.

export function where(...conditions: Condition[]): Prisma.Sql {
  const real = conditions.filter((c): c is Prisma.Sql => Boolean(c));
  return real.length === 0
    ? Prisma.sql`TRUE`
    : Prisma.sql`(${Prisma.join(real, ') AND (')})`;
}

export const isIn = (
  column: string,
  values: readonly string[] | undefined,
): Condition =>
  values && Prisma.sql`${Prisma.raw(column)}::text IN (${Prisma.join(values)})`;

export const inPeriod = (column: string, filters: ReportFilters): Condition =>
  where(
    filters.from &&
      Prisma.sql`${Prisma.raw(column)} >= ${fromCalendarDate(filters.from)}`,
    filters.to &&
      Prisma.sql`${Prisma.raw(column)} <= ${fromCalendarDate(filters.to)}`,
  );

/** Any of the columns contains the text. */
export function contains(
  search: string | undefined,
  ...columns: string[]
): Condition {
  if (!search) return null;
  const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
  return Prisma.join(
    columns.map((c) => Prisma.sql`${Prisma.raw(c)} ILIKE ${like}`),
    ' OR ',
  );
}

/** The category or any below it. */
export const inCategory = (
  column: string,
  ids: readonly string[] | undefined,
): Condition =>
  ids &&
  Prisma.sql`${Prisma.raw(column)} IN (
    WITH RECURSIVE tree AS (
      SELECT id FROM categories WHERE id IN (${Prisma.join(ids)})
      UNION SELECT c.id FROM categories c JOIN tree ON c."parentId" = tree.id
    ) SELECT id FROM tree)`;

/** A product alias `p` matches the product, brand and category filters. */
export const productMatches = (f: ReportFilters): Condition =>
  f.productId || f.brandId || f.categoryId
    ? where(
        isIn('p.id', f.productId),
        isIn('p."brandId"', f.brandId),
        inCategory('p."categoryId"', f.categoryId),
      )
    : null;

/** A product's name with its variant's. */
export const PRODUCT_NAME = Prisma.raw(`TRIM(CONCAT(p.name, ' ', v.name))`);
