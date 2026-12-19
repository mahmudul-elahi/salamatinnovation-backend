import { ProductStatus, TrackingMode } from '@prisma/client';
import { z } from 'zod';
import type {
  ImportFailure,
  ImportSchema,
  RawValue,
} from '../../../infrastructure/documents/excel-import.service.js';

/**
 * The product import sheet: one row per variant. Rows with the same Product
 * Name make one product; its details (category, brand, code…) come from its
 * first row, and later rows may leave them empty.
 */

/** A cell as trimmed text; null when empty. */
function cellText(v: unknown): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
}

const optional = (max: number) =>
  z.preprocess(
    cellText,
    z.string().max(max, `At most ${max} characters`).nullable(),
  );

const required = (max: number) =>
  z.preprocess(
    cellText,
    z.string({ error: 'Required' }).max(max, `At most ${max} characters`),
  );

const yesNo = z.preprocess(
  (v) => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'boolean') return v;
    const word = cellText(v)?.toLowerCase();
    if (word && ['yes', 'y', 'true', '1'].includes(word)) return true;
    if (word && ['no', 'n', 'false', '0'].includes(word)) return false;
    return v;
  },
  z.boolean({ error: 'Write yes or no' }).nullable(),
);

/** "3999", 3999 or "3,999.50" → "3999.50"-style text; at most 2 decimals. */
const amount = (message: string, max?: number) =>
  z.preprocess(
    (v) => {
      if (typeof v === 'number') return Number.isFinite(v) ? String(v) : v;
      const text = cellText(v);
      return text === null ? null : text.replace(/[,\s]/g, '');
    },
    z
      .string()
      .regex(/^\d{1,11}(\.\d{1,2})?$/, message)
      .refine((s) => max === undefined || Number(s) <= max, message)
      .nullable(),
  );

const money = amount('A non-negative amount with up to 2 decimals');
const percent = amount('A percentage from 0 to 100', 100);

const tracking = z.preprocess(
  (v) => {
    const word = cellText(v)
      ?.toLowerCase()
      .replace(/[^a-z]/g, '');
    if (!word) return null;
    if (['serial', 'imei', 'serialimei', 'yes', 'y'].includes(word))
      return TrackingMode.SERIAL;
    if (['none', 'no', 'n'].includes(word)) return TrackingMode.NONE;
    return v;
  },
  z.enum(TrackingMode, { error: 'Write Serial or None' }).nullable(),
);

const STATUSES = Object.values(ProductStatus);
const status = z.preprocess(
  (v) => cellText(v)?.toUpperCase() ?? null,
  z
    .enum(ProductStatus, {
      error: `One of ${STATUSES.map(title).join(', ')}`,
    })
    .nullable(),
);

const warrantyDays = z.preprocess(
  (v) => {
    const text = cellText(v);
    return text === null ? null : Number(text);
  },
  z
    .number({ error: 'A whole number of days' })
    .int('A whole number of days')
    .min(0, 'A whole number of days')
    .max(36_500, 'At most 36500 days')
    .nullable(),
);

/** One "Attribute: Value" pair of the Options cell. */
export interface OptionPair {
  attribute: string;
  value: string;
}

/**
 * "RAM: 8GB, Storage: 256GB, Color: Black" → pairs. Pairs are separated by
 * commas, semicolons, | or new lines; name and value by : or =.
 */
export function parseOptions(text: string | null): OptionPair[] | string {
  if (!text) return [];
  const pairs: OptionPair[] = [];
  for (const part of text.split(/[,;|\n]+/)) {
    const piece = part.trim();
    if (!piece) continue;
    const match = /^([^:=]+)[:=](.+)$/.exec(piece);
    if (!match) return `"${piece}" is not "Attribute: Value"`;
    pairs.push({ attribute: match[1]!.trim(), value: match[2]!.trim() });
  }
  const names = pairs.map((p) => p.attribute.toLowerCase());
  const repeated = names.find((n, i) => names.indexOf(n) !== i);
  if (repeated) return `"${repeated}" is given twice`;
  return pairs;
}

const options = z.preprocess(
  cellText,
  z
    .string()
    .max(1000, 'At most 1000 characters')
    .nullable()
    .transform((text, ctx) => {
      const parsed = parseOptions(text);
      if (typeof parsed === 'string') {
        ctx.addIssue({ code: 'custom', message: parsed });
        return z.NEVER;
      }
      return parsed;
    }),
);

const row = z.object({
  name: required(255),
  /** Required on a product's first row; checked when grouped. */
  category: optional(255),
  brand: optional(255),
  code: optional(100),
  tracking,
  status,
  warrantyDays,
  isOnline: yesNo,
  posOnly: yesNo,
  shortDescription: optional(20_000),
  tags: optional(2000),
  sku: required(100),
  barcode: optional(100),
  options,
  maxRetailPrice: money.refine((v) => v !== null, 'Required'),
  retailPrice: money,
  dealerPrice: money,
  b2bPrice: money,
  discountPercent: percent,
  discountFixed: money,
  isPreorder: yesNo,
});

export type ProductImportRow = z.infer<typeof row>;

/** Columns that describe the product, not one variant. */
export const PRODUCT_KEYS = [
  'name',
  'category',
  'brand',
  'code',
  'tracking',
  'status',
  'warrantyDays',
  'isOnline',
  'posOnly',
  'shortDescription',
  'tags',
] as const satisfies readonly (keyof ProductImportRow)[];

export const PRODUCT_IMPORT: ImportSchema<ProductImportRow> = {
  columns: [
    {
      key: 'name',
      heading: 'Product Name',
      required: true,
      aliases: ['Name', 'Product'],
    },
    { key: 'category', heading: 'Category', required: true },
    { key: 'brand', heading: 'Brand' },
    { key: 'code', heading: 'Product Code', aliases: ['Code'] },
    {
      key: 'tracking',
      heading: 'Tracking',
      aliases: ['Serial', 'IMEI', 'Serial / IMEI'],
    },
    { key: 'status', heading: 'Status' },
    { key: 'warrantyDays', heading: 'Warranty Days', aliases: ['Warranty'] },
    { key: 'isOnline', heading: 'Online', aliases: ['Ecommerce', 'Website'] },
    { key: 'posOnly', heading: 'POS Only' },
    { key: 'shortDescription', heading: 'Short Description' },
    { key: 'tags', heading: 'Tags' },
    {
      key: 'sku',
      heading: 'SKU',
      required: true,
      aliases: ['Variant SKU'],
    },
    { key: 'barcode', heading: 'Barcode' },
    {
      key: 'options',
      heading: 'Options',
      aliases: ['Variant', 'Attributes', 'Variation'],
    },
    {
      key: 'maxRetailPrice',
      heading: 'MRP',
      required: true,
      aliases: ['Max Retail Price', 'Price'],
    },
    { key: 'retailPrice', heading: 'Retail Price' },
    { key: 'dealerPrice', heading: 'Dealer Price' },
    { key: 'b2bPrice', heading: 'B2B Price' },
    {
      key: 'discountPercent',
      heading: 'Discount %',
      aliases: ['Discount Percent'],
    },
    {
      key: 'discountFixed',
      heading: 'Discount Amount',
      aliases: ['Discount Fixed'],
    },
    { key: 'isPreorder', heading: 'Pre-order', aliases: ['Preorder'] },
  ],
  row,
  maxRows: 2_000,
};

export function headingOf(key: string): string {
  return PRODUCT_IMPORT.columns.find((c) => c.key === key)?.heading ?? key;
}

/** The rows of one product, in sheet order. */
export interface ProductGroup {
  name: string;
  rows: { row: number; data: ProductImportRow }[];
}

/** Same name, ignoring case and repeated spaces. */
export function productKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Groups good rows by product name. Groups with a row the sheet check
 * refused are left out whole (each of their good rows becomes a failure
 * naming the bad row), so a product is never saved with variants missing.
 */
export function groupRows(
  rows: { row: number; data: ProductImportRow }[],
  failures: ImportFailure[],
): { groups: ProductGroup[]; failures: ImportFailure[] } {
  const badByKey = new Map<string, number>();
  for (const failure of failures) {
    const name = failure.values.name;
    if (typeof name === 'string' && name) {
      const key = productKey(name);
      if (!badByKey.has(key)) badByKey.set(key, failure.row);
    }
  }
  const out = [...failures];
  const groups = new Map<string, ProductGroup>();
  for (const entry of rows) {
    const key = productKey(entry.data.name);
    const bad = badByKey.get(key);
    if (bad !== undefined) {
      out.push(
        failureOf(entry, [
          {
            column: null,
            message: `Not imported: row ${bad} of this product has errors`,
          },
        ]),
      );
      continue;
    }
    const group = groups.get(key);
    if (group) group.rows.push(entry);
    else groups.set(key, { name: entry.data.name, rows: [entry] });
  }
  return { groups: [...groups.values()], failures: out };
}

/** Later rows of a product that give a different category, brand… */
export function conflictingDetails(
  group: ProductGroup,
): { row: number; column: string; message: string }[] {
  const [first, ...rest] = group.rows;
  if (!first) return [];
  const problems: { row: number; column: string; message: string }[] = [];
  for (const entry of rest) {
    for (const key of PRODUCT_KEYS) {
      if (key === 'name') continue;
      const value = entry.data[key];
      if (value === null) continue;
      if (comparable(value) !== comparable(first.data[key])) {
        problems.push({
          row: entry.row,
          column: headingOf(key),
          message: `Differs from row ${first.row} of the same product; leave it empty or make them the same`,
        });
      }
    }
  }
  return problems;
}

function comparable(value: unknown): string {
  return typeof value === 'string'
    ? value.toLowerCase().trim()
    : JSON.stringify(value);
}

/** A row's cells back as the sheet showed them, for the failure report. */
export function rawValues(data: ProductImportRow): Record<string, RawValue> {
  const yes = (v: boolean | null) => (v === null ? null : v ? 'yes' : 'no');
  return {
    ...data,
    tracking: data.tracking === null ? null : title(data.tracking),
    status: data.status === null ? null : title(data.status),
    isOnline: yes(data.isOnline),
    posOnly: yes(data.posOnly),
    isPreorder: yes(data.isPreorder),
    options:
      data.options.map((o) => `${o.attribute}: ${o.value}`).join(', ') || null,
  };
}

export function failureOf(
  entry: { row: number; data: ProductImportRow },
  errors: ImportFailure['errors'],
): ImportFailure {
  return { row: entry.row, values: rawValues(entry.data), errors };
}

function title(word: string): string {
  return word.charAt(0) + word.slice(1).toLowerCase();
}

/** A category as the sheet may name it. */
export interface CategoryRef {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
}

/** "Phones > Android" for a category under Phones. */
export function categoryPath(
  category: CategoryRef,
  byId: ReadonlyMap<string, CategoryRef>,
): string {
  const names: string[] = [];
  let at: CategoryRef | undefined = category;
  for (let depth = 0; at && depth < 20; depth++) {
    names.unshift(at.name);
    at = at.parentId ? byId.get(at.parentId) : undefined;
  }
  return names.join(' > ');
}

/**
 * Finds categories by full path ("Phones > Android"), slug or name. A name
 * that several categories share must be written as a path.
 */
export class CategoryFinder {
  private readonly byPath = new Map<string, CategoryRef>();
  private readonly bySlug = new Map<string, CategoryRef>();
  private readonly byName = new Map<string, CategoryRef[]>();
  readonly paths: string[];

  constructor(categories: readonly CategoryRef[]) {
    const byId = new Map(categories.map((c) => [c.id, c]));
    this.paths = [];
    for (const category of categories) {
      const path = categoryPath(category, byId);
      this.paths.push(path);
      this.byPath.set(pathKey(path), category);
      this.bySlug.set(category.slug.toLowerCase(), category);
      const name = productKey(category.name);
      this.byName.set(name, [...(this.byName.get(name) ?? []), category]);
    }
    this.paths.sort((a, b) => a.localeCompare(b));
  }

  find(text: string): CategoryRef | string {
    const path = this.byPath.get(pathKey(text));
    if (path) return path;
    const slug = this.bySlug.get(text.trim().toLowerCase());
    if (slug) return slug;
    const named = this.byName.get(productKey(text)) ?? [];
    if (named.length === 1) return named[0]!;
    if (named.length > 1)
      return `${named.length} categories are called "${text}"; write the full path, e.g. "Parent > ${text}" (see the Categories sheet of the template)`;
    return `No category "${text}" (see the Categories sheet of the template)`;
  }
}

function pathKey(path: string): string {
  return path
    .split('>')
    .map((p) => productKey(p))
    .join('>');
}
