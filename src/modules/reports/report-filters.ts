import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { fromCalendarDate } from '../../common/time/calendar-date.js';

/** One id, several separated by commas, or a list. */
const ids = z
  .union([z.string(), z.array(z.string())])
  .transform((value) =>
    (Array.isArray(value) ? value : value.split(',')).map((id) => id.trim()),
  )
  .pipe(z.array(z.uuid()).min(1).max(100));

const words = z
  .union([z.string(), z.array(z.string())])
  .transform((value) =>
    (Array.isArray(value) ? value : value.split(',')).map((word) =>
      word.trim().toUpperCase(),
    ),
  );

/** Every filter a report can have. Lists match any of their values. */
const FILTERS = {
  from: z.iso.date(),
  to: z.iso.date(),
  search: z.string().trim().max(100),
  branchId: ids,
  fromBranchId: ids,
  toBranchId: ids,
  customerId: ids,
  supplierId: ids,
  contactId: ids,
  sellerId: ids,
  createdById: ids,
  directorId: ids,
  paymentMethodId: ids,
  expenseCategoryId: ids,
  productId: ids,
  brandId: ids,
  /** With its subcategories. */
  categoryId: ids,
  status: words,
  direction: z.enum(['IN', 'OUT']),
} as const;

export type FilterName = keyof typeof FILTERS;

export type ReportFilters = {
  [K in FilterName]?: z.output<(typeof FILTERS)[K]>;
};

export const PERIOD: readonly FilterName[] = ['from', 'to'];

/** Checks raw filters (a query string or a document's params). */
export function parseFilters(
  raw: Record<string, unknown>,
  allowed: readonly FilterName[],
  statuses: readonly string[] = [],
): ReportFilters {
  const given = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== '' && value !== null),
  );
  const schema = z
    .object(Object.fromEntries(allowed.map((name) => [name, FILTERS[name]])))
    .partial()
    .strict();
  const parsed = schema.safeParse(given);
  if (!parsed.success) {
    throw new BadRequestException(
      parsed.error.issues.map((issue) =>
        [issue.path.join('.'), issue.message].filter(Boolean).join(': '),
      ),
    );
  }
  const filters = parsed.data as ReportFilters;
  const unknown = filters.status?.find((status) => !statuses.includes(status));
  if (unknown !== undefined) {
    throw new BadRequestException(
      `status must be one of: ${statuses.join(', ')}`,
    );
  }
  if (
    filters.from &&
    filters.to &&
    fromCalendarDate(filters.from) > fromCalendarDate(filters.to)
  ) {
    throw new BadRequestException('from must be on or before to.');
  }
  return filters;
}
