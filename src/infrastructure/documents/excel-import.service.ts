import {
  BadRequestException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import ExcelJS from 'exceljs';
import { fileTypeFromBuffer } from 'file-type';
import { Readable } from 'node:stream';
import type { z } from 'zod';

/** One column an import reads. */
export interface ImportColumn {
  /** Property name in the parsed row. */
  key: string;
  /** The heading people type, e.g. "Product Name". */
  heading: string;
  required?: boolean;
  /** Other headings accepted for it, e.g. Laravel's template names. */
  aliases?: string[];
}

export interface ImportSchema<T> {
  columns: ImportColumn[];
  /** Checks and converts one row (keys are the columns' keys). */
  row: z.ZodType<T>;
  /** Refuse larger files. Default 5,000 rows. */
  maxRows?: number;
}

export type RawValue = string | number | boolean | Date | null;

export interface ImportFailure {
  /** Spreadsheet row number (the heading is row 1). */
  row: number;
  values: Record<string, RawValue>;
  errors: { column: string | null; message: string }[];
}

export interface ImportResult<T> {
  rows: { row: number; data: T }[];
  failures: ImportFailure[];
  /** Data rows read (empty rows skipped). */
  total: number;
}

const DEFAULT_MAX_ROWS = 5_000;

/**
 * Reads an uploaded .xlsx or .csv against a list of columns (Laravel
 * `ImportHeadingValidation` + `ImportFailedTrait`):
 * - headings are matched loosely ("Product Name", "product_name");
 * - missing required headings refuse the whole file (422,
 *   `code: MISSING_COLUMNS`, `missing: [...]`);
 * - each row is checked with the schema; good rows are returned, bad ones
 *   collected with their errors, and `failureReport()` turns those into a
 *   spreadsheet to fix and upload again.
 */
@Injectable()
export class ExcelImportService {
  async read<T>(
    buffer: Buffer,
    schema: ImportSchema<T>,
  ): Promise<ImportResult<T>> {
    const sheet = await this.cells(buffer);
    const maxRows = schema.maxRows ?? DEFAULT_MAX_ROWS;
    if (sheet.length - 1 > maxRows) {
      throw new BadRequestException(
        `The file has ${sheet.length - 1} rows; at most ${maxRows} can be imported at once.`,
      );
    }
    const [headings = [], ...data] = sheet;
    const positions = matchHeadings(
      headings.map((h) => String(h ?? '')),
      schema.columns,
    );
    const missing = schema.columns.filter(
      (c) => c.required && positions[c.key] === undefined,
    );
    if (missing.length > 0) {
      throw new UnprocessableEntityException({
        message: `Missing columns: ${missing.map((c) => c.heading).join(', ')}.`,
        code: 'MISSING_COLUMNS',
        missing: missing.map((c) => c.heading),
      });
    }

    const result: ImportResult<T> = { rows: [], failures: [], total: 0 };
    data.forEach((cells, index) => {
      if (cells.every((cell) => cell === null || cell === '')) return;
      const row = index + 2;
      result.total += 1;
      const values: Record<string, RawValue> = {};
      for (const column of schema.columns) {
        const at = positions[column.key];
        const value = at === undefined ? null : (cells[at] ?? null);
        values[column.key] =
          typeof value === 'string' ? value.trim() || null : value;
      }
      const parsed = schema.row.safeParse(values);
      if (parsed.success) {
        result.rows.push({ row, data: parsed.data });
      } else {
        result.failures.push({
          row,
          values,
          errors: parsed.error.issues.map((issue) => {
            const key = issue.path[0];
            const column = schema.columns.find((c) => c.key === key);
            return { column: column?.heading ?? null, message: issue.message };
          }),
        });
      }
    });
    return result;
  }

  /**
   * The failed rows as .xlsx, with the import's headings, an "Errors"
   * column, and each wrong cell outlined in red with its message as a note.
   */
  async failureReport(
    failures: ImportFailure[],
    schema: ImportSchema<unknown>,
  ): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Failed rows');
    sheet.columns = [
      ...schema.columns.map((c) => ({
        header: c.heading,
        width: Math.max(c.heading.length + 4, 14),
      })),
      { header: 'Row', width: 8 },
      { header: 'Errors', width: 60 },
    ];
    sheet.getRow(1).font = { bold: true };
    for (const failure of failures) {
      const added = sheet.addRow([
        ...schema.columns.map((c) => failure.values[c.key] ?? null),
        failure.row,
        failure.errors
          .map((e) => (e.column ? `${e.column}: ${e.message}` : e.message))
          .join('\n'),
      ]);
      for (const error of failure.errors) {
        const index = schema.columns.findIndex(
          (c) => c.heading === error.column,
        );
        if (index < 0) continue;
        const cell = added.getCell(index + 1);
        cell.border = Object.fromEntries(
          (['top', 'left', 'bottom', 'right'] as const).map((side) => [
            side,
            { style: 'thin', color: { argb: 'FFFF0000' } },
          ]),
        );
        cell.note = error.message;
      }
    }
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  /**
   * Cell values of the first sheet, row by row, for a file without fixed
   * headings. `delimiter` picks what separates the columns of a CSV.
   */
  async cells(
    buffer: Buffer,
    delimiter: (text: string) => string = () => ',',
  ): Promise<RawValue[][]> {
    const workbook = new ExcelJS.Workbook();
    const type = await fileTypeFromBuffer(buffer);
    try {
      if (type?.ext === 'xlsx') {
        await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
      } else if (!type && !buffer.subarray(0, 4096).includes(0)) {
        // Text: CSV. Values stay text; the schema converts them.
        const text = buffer.toString('utf8').replace(/^﻿/, '');
        await workbook.csv.read(Readable.from([text]), {
          map: (value: unknown) => value,
          parserOptions: { delimiter: delimiter(text) },
        });
      } else {
        throw new Error('not a spreadsheet');
      }
    } catch {
      throw new BadRequestException(
        'The file must be an Excel (.xlsx) or CSV file.',
      );
    }
    const sheet = workbook.worksheets[0];
    if (!sheet) return [];
    const rows: RawValue[][] = [];
    const width = sheet.columnCount;
    sheet.eachRow({ includeEmpty: true }, (row, number) => {
      const cells: RawValue[] = [];
      for (let col = 1; col <= width; col++)
        cells.push(plain(row.getCell(col).value));
      rows[number - 1] = cells;
    });
    return Array.from(rows, (row) => row ?? []);
  }
}

/** "Product Name", "product-name " and "PRODUCT_NAME" all read product_name. */
export function normalizeHeading(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '');
}

function matchHeadings(
  headings: string[],
  columns: ImportColumn[],
): Record<string, number> {
  const index = new Map<string, number>();
  headings.forEach((heading, i) => {
    const key = normalizeHeading(heading);
    if (key && !index.has(key)) index.set(key, i);
  });
  const positions: Record<string, number> = {};
  for (const column of columns) {
    for (const name of [
      column.heading,
      column.key,
      ...(column.aliases ?? []),
    ]) {
      const at = index.get(normalizeHeading(name));
      if (at !== undefined) {
        positions[column.key] = at;
        break;
      }
    }
  }
  return positions;
}

/** Formula results, links and rich text as plain values. */
function plain(value: ExcelJS.CellValue): RawValue {
  if (value === null || value === undefined) return null;
  if (value instanceof Date || typeof value !== 'object')
    return value as RawValue;
  if ('result' in value) return plain(value.result as ExcelJS.CellValue);
  if ('richText' in value)
    return value.richText.map((part) => part.text).join('');
  if ('text' in value) return String(value.text);
  if ('error' in value) return null;
  return null;
}
