import { Prisma } from '@prisma/client';

/** A unique index refused the write. */
export const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** A foreign key refused the delete: something still points at the row. */
export const isInUse = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError &&
  (err.code === 'P2003' || err.code === 'P2014');

/** The column names of a unique violation, when the driver reports them. */
export function uniqueFields(err: unknown): string[] {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return [];
  const meta = err.meta as
    | {
        target?: unknown;
        driverAdapterError?: {
          cause?: { constraint?: { fields?: unknown } };
        };
      }
    | undefined;
  const fields =
    meta?.target ?? meta?.driverAdapterError?.cause?.constraint?.fields;
  if (Array.isArray(fields)) return fields.map(String);
  if (typeof fields === 'string') return [fields];
  return [];
}
