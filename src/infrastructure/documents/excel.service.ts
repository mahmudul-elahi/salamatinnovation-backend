import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { PassThrough } from 'node:stream';

/** Prisma's and decimal.js's Decimal (they are different classes). */
export interface DecimalLike {
  toFixed(decimals?: number): string;
  toNumber(): number;
}

export type CellValue =
  string | number | boolean | Date | DecimalLike | null | undefined;

export function isDecimal(value: unknown): value is DecimalLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    !(value instanceof Date) &&
    typeof (value as DecimalLike).toFixed === 'function' &&
    typeof (value as DecimalLike).toNumber === 'function'
  );
}

/** How a column's values are shown in Excel. */
export type ColumnFormat =
  'text' | 'number' | 'money' | 'percent' | 'date' | 'datetime';

export interface SheetColumn<T> {
  header: string;
  value: (row: T) => CellValue;
  format?: ColumnFormat;
  /** Characters; a guess from the header when left out. */
  width?: number;
}

export interface SheetInput<T> {
  /** Tab name; at most 31 characters, no []:*?/\ (cleaned up). */
  name: string;
  columns: SheetColumn<T>[];
  /** Read one at a time, so large exports can stream from the database. */
  rows: Iterable<T> | AsyncIterable<T>;
}

const NUMBER_FORMATS: Partial<Record<ColumnFormat, string>> = {
  number: '#,##0.####',
  money: '#,##0.00',
  percent: '0.00%',
  date: 'dd-mm-yyyy',
  datetime: 'dd-mm-yyyy hh:mm',
};

/**
 * Spreadsheets out of rows: `.xlsx` written as a stream (constant memory,
 * however many rows), and `.csv`. Money stays exact to the cell: Decimal
 * values become numbers in Excel and exact text in CSV.
 */
@Injectable()
export class ExcelService {
  async xlsx(sheets: SheetInput<any>[]): Promise<Buffer> {
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', (chunk: Buffer) => chunks.push(chunk));
    const done = new Promise<void>((resolve, reject) => {
      out.on('end', resolve);
      out.on('error', reject);
    });

    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({
      stream: out,
      useStyles: true,
      useSharedStrings: false,
    });
    for (const input of sheets) {
      const sheet = workbook.addWorksheet(sheetName(input.name), {
        views: [{ state: 'frozen', ySplit: 1 }],
      });
      sheet.columns = input.columns.map((column) => ({
        header: column.header,
        width:
          column.width ?? Math.min(Math.max(column.header.length + 4, 12), 50),
        style: NUMBER_FORMATS[column.format ?? 'text']
          ? { numFmt: NUMBER_FORMATS[column.format ?? 'text'] }
          : {},
      }));
      const header = sheet.getRow(1);
      header.font = { bold: true };
      header.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFEFF2F6' },
      };
      sheet.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: input.columns.length },
      };
      header.commit();
      for await (const row of input.rows) {
        sheet
          .addRow(input.columns.map((column) => excelValue(column.value(row))))
          .commit();
      }
      sheet.commit();
    }
    await workbook.commit();
    await done;
    return Buffer.concat(chunks);
  }

  /**
   * One sheet as CSV: UTF-8 with a byte order mark (so Excel reads Bangla
   * right), CRLF lines, and text that starts like a formula (= + - @) made
   * harmless with a leading apostrophe.
   */
  async csv(input: SheetInput<any>): Promise<Buffer> {
    const lines = [input.columns.map((c) => csvField(c.header)).join(',')];
    for await (const row of input.rows) {
      lines.push(
        input.columns
          .map((c) => csvField(csvValue(c.value(row), c.format)))
          .join(','),
      );
    }
    return Buffer.from(`﻿${lines.join('\r\n')}\r\n`, 'utf8');
  }
}

function sheetName(name: string): string {
  const cleaned = name
    .replace(/[[\]:*?/\\]/g, ' ')
    .trim()
    .slice(0, 31);
  return cleaned || 'Sheet1';
}

function excelValue(value: CellValue): string | number | boolean | Date | null {
  if (value === undefined || value === null) return null;
  if (isDecimal(value)) return value.toNumber();
  return value as string | number | boolean | Date;
}

function csvValue(value: CellValue, format?: ColumnFormat): string {
  if (value === undefined || value === null) return '';
  if (isDecimal(value)) return value.toFixed();
  if (value instanceof Date) {
    return format === 'date'
      ? value.toISOString().slice(0, 10)
      : value.toISOString();
  }
  return String(value);
}

/**
 * Quotes when needed, and defuses formulas (CSV injection): text starting
 * with = + - @ tab or CR gets a leading apostrophe, unless it is only a
 * number or phone number ("+8801700000000", "-250.50"), which cannot call
 * anything.
 */
export function csvField(raw: string): string {
  const harmless = /^[+-]?[\d\s().-]*$/.test(raw);
  const text = /^[=+\-@\t\r]/.test(raw) && !harmless ? `'${raw}` : raw;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
