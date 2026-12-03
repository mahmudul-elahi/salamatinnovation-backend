import ExcelJS from 'exceljs';
import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ExcelImportService } from '../../../../src/infrastructure/documents/excel-import.service.js';
import {
  csvField,
  ExcelService,
  type SheetInput,
} from '../../../../src/infrastructure/documents/excel.service.js';

interface Row {
  name: string;
  amount: Prisma.Decimal;
  day: Date;
}

const sheet: SheetInput<Row> = {
  name: 'Sales: Dec/2026',
  columns: [
    { header: 'Name', value: (r) => r.name },
    { header: 'Amount', value: (r) => r.amount, format: 'money' },
    { header: 'Day', value: (r) => r.day, format: 'date' },
  ],
  rows: [
    {
      name: 'রহিম',
      amount: new Prisma.Decimal('1250.505'),
      day: new Date('2026-12-03T00:00:00Z'),
    },
    {
      name: '=HYPERLINK("x")',
      amount: new Prisma.Decimal('-3'),
      day: new Date('2026-12-04T00:00:00Z'),
    },
  ],
};

describe('ExcelService', () => {
  it('writes .xlsx: bold frozen heading, numbers as numbers', async () => {
    const buffer = await new ExcelService().xlsx([sheet]);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer as unknown as ArrayBuffer);
    const ws = book.worksheets[0];
    expect(ws.name).toBe('Sales  Dec 2026');
    expect((ws.getRow(1).values as unknown[]).slice(1)).toEqual([
      'Name',
      'Amount',
      'Day',
    ]);
    expect(ws.getCell('A2').value).toBe('রহিম');
    expect(ws.getCell('B2').value).toBe(1250.505);
    expect(ws.getCell('B2').numFmt).toBe('#,##0.00');
    // Text stays text in xlsx; it is never run as a formula.
    expect(ws.getCell('A3').value).toBe('=HYPERLINK("x")');
    expect(ws.getCell('A1').font?.bold).toBe(true);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
  });

  it('writes CSV with a BOM, exact decimals and defused formulas', async () => {
    const csv = (await new ExcelService().csv(sheet)).toString('utf8');
    expect(csv).toBe(
      '﻿Name,Amount,Day\r\n' +
        'রহিম,1250.505,2026-12-03\r\n' +
        `"'=HYPERLINK(""x"")",-3,2026-12-04\r\n`,
    );
  });

  it.each([
    ['=1+2', "'=1+2"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['+1+cmd|calc', "'+1+cmd|calc"],
    ['+8801700000000', '+8801700000000'],
    ['-250.50', '-250.50'],
    ['a,b', '"a,b"'],
    ['plain', 'plain'],
  ])('csvField(%j) is %j', (raw, field) => {
    expect(csvField(raw)).toBe(field);
  });
});

describe('ExcelImportService', () => {
  const schema = {
    columns: [
      { key: 'name', heading: 'Product Name', required: true },
      {
        key: 'price',
        heading: 'Price',
        required: true,
        aliases: ['sale_price'],
      },
      { key: 'note', heading: 'Note' },
    ],
    row: z.object({
      name: z.string({ error: 'Required' }).min(2),
      price: z.coerce.number({ error: 'Must be a number' }).positive(),
      note: z.string().nullable(),
    }),
  };
  const csv = (text: string) => Buffer.from(text, 'utf8');
  const service = new ExcelImportService();

  it('matches headings loosely and splits good rows from bad ones', async () => {
    const result = await service.read(
      csv(
        '﻿product name,SALE PRICE,Note\nPhone,1200,\nX,abc,bad\n,,\nCable,50,ok\n',
      ),
      schema,
    );
    expect(result.total).toBe(3);
    expect(result.rows).toEqual([
      { row: 2, data: { name: 'Phone', price: 1200, note: null } },
      { row: 5, data: { name: 'Cable', price: 50, note: 'ok' } },
    ]);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].row).toBe(3);
    expect(
      result.failures[0].errors
        .map((e) => e.column)
        .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(['Price', 'Product Name']);
  });

  it('refuses a file without the required columns (422, MISSING_COLUMNS)', async () => {
    await expect(
      service.read(csv('Title,Note\nA,b\n'), schema),
    ).rejects.toMatchObject({
      response: {
        code: 'MISSING_COLUMNS',
        missing: ['Product Name', 'Price'],
      },
    });
  });

  it('reads .xlsx too, and refuses other files', async () => {
    const book = new ExcelJS.Workbook();
    const ws = book.addWorksheet('x');
    ws.addRow(['Product Name', 'Price']);
    ws.addRow(['Laptop', { formula: '1000+500', result: 1500 }]);
    const xlsx = Buffer.from(await book.xlsx.writeBuffer());
    const result = await service.read(xlsx, schema);
    expect(result.rows[0].data).toEqual({
      name: 'Laptop',
      price: 1500,
      note: null,
    });

    await expect(
      service.read(Buffer.from('%PDF-1.4\n\0\0binary'), schema),
    ).rejects.toThrow(/Excel/);
  });

  it('refuses files with too many rows', async () => {
    const rows = Array.from({ length: 4 }, (_, i) => `P${i},${i + 1}`).join(
      '\n',
    );
    await expect(
      service.read(csv(`Product Name,Price\n${rows}\n`), {
        ...schema,
        maxRows: 3,
      }),
    ).rejects.toThrow(/at most 3/);
  });

  it('reports failed rows as a spreadsheet with notes on the wrong cells', async () => {
    const result = await service.read(
      csv('Product Name,Price\nX,-1\n'),
      schema,
    );
    const report = await service.failureReport(result.failures, schema);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(report as unknown as ArrayBuffer);
    const ws = book.worksheets[0];
    expect((ws.getRow(1).values as unknown[]).slice(1)).toEqual([
      'Product Name',
      'Price',
      'Note',
      'Row',
      'Errors',
    ]);
    expect(ws.getCell('A2').value).toBe('X');
    expect(ws.getCell('D2').value).toBe(2);
    expect(ws.getCell('E2').text).toContain('Price:');
    expect(ws.getCell('B2').note).toBeTruthy();
    expect(ws.getCell('B2').border?.left?.color?.argb).toBe('FFFF0000');
  });
});
