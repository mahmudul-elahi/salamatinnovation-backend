import { describe, expect, it } from 'vitest';
import {
  clip,
  labelSheet,
  type PrintedLabel,
} from '../../../../../src/modules/product-content/barcodes/label-sheet.js';

const label = (title: string): PrintedLabel => ({
  title,
  subtitle: 'Variant: Black',
  price: 'MRP - 1,499.00',
  barcodeImage: 'barcode0',
  caption: '2001234567897',
});

describe('clip', () => {
  it('keeps short text and cuts long text with an ellipsis', () => {
    expect(clip('  Galaxy   S24 ', 20)).toBe('Galaxy S24');
    expect(clip('abcdefghij', 5)).toBe('abcd…');
  });
});

describe('labelSheet', () => {
  it('puts one label per 60 x 40 mm page', () => {
    const doc = labelSheet(
      [label('A'), label('B'), label('C')],
      'label-60x40',
      {
        barcode0: 'data:image/png;base64,',
      },
    );
    const MM = 72 / 25.4;
    expect(doc.pageSize).toEqual({ width: 60 * MM, height: 40 * MM });
    const content = doc.content as { pageBreak?: string }[];
    expect(content).toHaveLength(3);
    expect(content.map((c) => c.pageBreak)).toEqual([
      undefined,
      'before',
      'before',
    ]);
  });

  it('fills A4 sheets three labels a row, with gap columns between them', () => {
    const doc = labelSheet(
      [label('A'), label('B'), label('C'), label('D')],
      'a4-3x8',
      {},
    );
    const [table] = doc.content as {
      table: { widths: number[]; body: unknown[][] };
    }[];
    expect(table!.table.widths).toHaveLength(5);
    expect(table!.table.body).toHaveLength(2);
    expect(table!.table.body.every((row) => row.length === 5)).toBe(true);
    // The last row is padded with blanks.
    expect(table!.table.body[1]![2]).toEqual({ text: '' });
  });
});
