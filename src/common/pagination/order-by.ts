import { BadRequestException } from '@nestjs/common';

export type SortOrder = 'asc' | 'desc';

/**
 * Turns `sortBy` / `sortOrder` from a `PaginationDto` into a Prisma `orderBy`,
 * accepting only the fields the endpoint allows. Never pass `sortBy` to
 * Prisma directly: it is free text from the client.
 */
export function toOrderBy<F extends string>(
  query: { sortBy?: string; sortOrder?: SortOrder },
  allowed: readonly F[],
  fallback: F,
): Record<F, SortOrder> {
  const field = query.sortBy ?? fallback;
  if (!allowed.includes(field as F)) {
    throw new BadRequestException(
      `sortBy must be one of: ${allowed.join(', ')}`,
    );
  }
  return { [field]: query.sortOrder ?? 'desc' } as Record<F, SortOrder>;
}
