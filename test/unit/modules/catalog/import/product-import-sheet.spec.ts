import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { ExcelImportService } from '../../../../../src/infrastructure/documents/excel-import.service.js';
import {
  CategoryFinder,
  PRODUCT_IMPORT,
  conflictingDetails,
  groupRows,
  parseOptions,
} from '../../../../../src/modules/catalog/import/product-import-sheet.js';

async function sheet(rows: unknown[][]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet('Products');
  for (const row of rows) ws.addRow(row);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const HEADINGS = [
  'Product Name *',
  'Category *',
  'Brand',
  'Tracking',
  'SKU *',
  'Options',
  'MRP *',
  'Retail Price',
  'Online',
];

describe('parseOptions', () => {
  it('reads Attribute: Value pairs with any separator', () => {
    expect(parseOptions('RAM: 8GB, Storage=256GB; Color : Black')).toEqual([
      { attribute: 'RAM', value: '8GB' },
      { attribute: 'Storage', value: '256GB' },
      { attribute: 'Color', value: 'Black' },
    ]);
    expect(parseOptions(null)).toEqual([]);
  });

  it('refuses a piece without a name and an attribute given twice', () => {
    expect(parseOptions('8GB')).toMatch(/not "Attribute: Value"/);
    expect(parseOptions('Color: Black, color: Blue')).toMatch(/twice/);
  });
});

describe('product import sheet', () => {
  const importer = new ExcelImportService();

  it('reads rows, groups variants by product name, flags bad cells', async () => {
    const read = await importer.read(
      await sheet([
        HEADINGS,
        [
          'Galaxy S24',
          'Phones',
          'Samsung',
          'IMEI',
          'S24-1',
          'RAM: 8GB',
          99999,
          '95,999',
          'yes',
        ],
        [
          'galaxy  s24',
          null,
          null,
          null,
          'S24-2',
          'RAM: 12GB',
          109999,
          null,
          null,
        ],
        ['Charger', 'Chargers', null, null, 'CH-1', null, '1450.5', null, null],
        ['Cable', 'Cables', null, 'maybe', 'CB-1', null, 'free', null, null],
        ['Cable', null, null, null, 'CB-2', null, 300, null, null],
      ]),
      PRODUCT_IMPORT,
    );
    expect(read.total).toBe(5);
    const first = read.rows[0]!.data;
    expect(first).toMatchObject({
      tracking: 'SERIAL',
      retailPrice: '95999',
      isOnline: true,
      options: [{ attribute: 'RAM', value: '8GB' }],
    });
    expect(read.failures).toHaveLength(1);
    expect(read.failures[0]!.row).toBe(5);
    expect(
      read.failures[0]!.errors.map((e) => e.column).sort((a, b) =>
        String(a).localeCompare(String(b)),
      ),
    ).toEqual(['MRP', 'Tracking']);

    const { groups, failures } = groupRows(read.rows, read.failures);
    expect(groups.map((g) => [g.name, g.rows.map((r) => r.row)])).toEqual([
      ['Galaxy S24', [2, 3]],
      ['Charger', [4]],
    ]);
    // The good Cable row is held back with the bad one.
    expect(failures.map((f) => f.row).sort((a, b) => a - b)).toEqual([5, 6]);
    expect(failures.find((f) => f.row === 6)!.errors[0]!.message).toMatch(
      /row 5/,
    );
  });

  it('needs the required headings', async () => {
    await expect(
      importer.read(
        await sheet([
          ['Product Name', 'SKU'],
          ['A', 'B'],
        ]),
        PRODUCT_IMPORT,
      ),
    ).rejects.toMatchObject({
      response: { code: 'MISSING_COLUMNS', missing: ['Category', 'MRP'] },
    });
  });

  it('reports later rows that contradict the first', async () => {
    const read = await importer.read(
      await sheet([
        HEADINGS,
        ['X', 'Phones', 'Samsung', null, 'X-1', null, 10, null, null],
        ['X', 'phones', 'Apple', null, 'X-2', null, 10, null, null],
      ]),
      PRODUCT_IMPORT,
    );
    const { groups } = groupRows(read.rows, read.failures);
    expect(conflictingDetails(groups[0]!)).toEqual([
      expect.objectContaining({ row: 3, column: 'Brand' }),
    ]);
  });
});

describe('CategoryFinder', () => {
  const finder = new CategoryFinder([
    { id: 'p', name: 'Phones', slug: 'phones', parentId: null },
    { id: 't', name: 'Tablets', slug: 'tablets', parentId: null },
    { id: 'pa', name: 'Accessories', slug: 'phone-accessories', parentId: 'p' },
    {
      id: 'ta',
      name: 'Accessories',
      slug: 'tablet-accessories',
      parentId: 't',
    },
  ]);

  it('finds by name, slug or path, and asks for a path when a name is shared', () => {
    expect(finder.find('phones')).toMatchObject({ id: 'p' });
    expect(finder.find('tablet-accessories')).toMatchObject({ id: 'ta' });
    expect(finder.find('Phones >  accessories')).toMatchObject({ id: 'pa' });
    expect(finder.find('Accessories')).toMatch(/2 categories.*full path/);
    expect(finder.find('Laptops')).toMatch(/No category "Laptops"/);
    expect(finder.paths).toContain('Tablets > Accessories');
  });
});
