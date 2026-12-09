import type { PrismaClient } from '@prisma/client';
import type { IdMap } from './id-map.js';
import type { LegacyDb } from './legacy-db.js';
import type { Report } from './report.js';

export interface ImportContext {
  prisma: PrismaClient;
  legacy: LegacyDb;
  ids: IdMap;
  report: Report;
}

export interface ImportStep {
  /** Used with --step=<name>. */
  name: string;
  description: string;
  run(ctx: ImportContext): Promise<void>;
}

/** Laravel's "0000-00-00", empty strings and nulls all mean no date. */
export function date(value: unknown): Date | null {
  if (value instanceof Date)
    return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== 'string' || !value || value.startsWith('0000')) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Trimmed text, or null when empty. */
export function text(value: unknown, max?: number): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  // Laravel sometimes saved a missing value as the text "null".
  if (!s || s === 'null' || s === 'NULL') return null;
  return max ? s.slice(0, max) : s;
}
