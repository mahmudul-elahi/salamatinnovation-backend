import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_SCRAPED_SPECS,
  parseSpecs,
} from '../../../../../src/modules/product-content/scraping/spec-parser.js';

const fixture = (name: string) =>
  readFileSync(join(import.meta.dirname, 'fixtures', name));

describe('parseSpecs', () => {
  it('reads definition lists first, under "General" (Laravel strategy 1)', () => {
    expect(parseSpecs(fixture('definition-list.html'))).toEqual([
      {
        group: 'General',
        item: 'Display',
        details: '6.2 inches, Dynamic AMOLED 2X',
      },
      { group: 'General', item: 'Chipset', details: 'Exynos 2400' },
      { group: 'General', item: 'Battery', details: '4000 mAh' },
    ]);
  });

  it('reads tables: a lone <th> row starts a group, th+td and td+td rows are items (strategy 2)', () => {
    expect(parseSpecs(fixture('grouped-table.html'))).toEqual([
      { group: 'Display', item: 'Size', details: '6.1 inches' },
      { group: 'Display', item: 'Type', details: 'Super Retina XDR OLED' },
      { group: 'Platform', item: 'Chipset', details: 'Apple A16 Bionic' },
      { group: 'Platform', item: 'OS', details: 'iOS 17' },
      // Each table starts again at "General".
      { group: 'General', item: 'Weight', details: '171 g' },
    ]);
  });

  it('falls back on a heading followed by a table (strategy 3)', () => {
    expect(parseSpecs(fixture('headed-tables.html'))).toEqual([
      { group: 'Camera', item: 'Main', details: '48 MP' },
      { group: 'Camera', item: 'Selfie', details: '12 MP' },
      { group: 'Network', item: '5G', details: 'Yes' },
    ]);
  });

  it('finds nothing on a page without specifications', () => {
    expect(parseSpecs(fixture('no-specs.html'))).toEqual([]);
  });

  it("decodes the page's own charset", () => {
    expect(parseSpecs(fixture('latin1.html'))).toEqual([
      { group: 'General', item: 'Größe', details: '6,2”' },
    ]);
  });

  it('decodes the charset the server named', () => {
    const page = Buffer.from(
      '<dl><dt>Gr\xf6\xdfe</dt><dd>6</dd></dl>',
      'latin1',
    );
    expect(parseSpecs(page, 'iso-8859-1')[0]!.item).toBe('Größe');
  });

  it('caps the number of rows and the length of each column', () => {
    const rows = Array.from(
      { length: MAX_SCRAPED_SPECS + 20 },
      (_, i) => `<dt>Item ${i}</dt><dd>${'x'.repeat(3000)}</dd>`,
    ).join('');
    const specs = parseSpecs(`<dl>${rows}</dl>`);
    expect(specs).toHaveLength(MAX_SCRAPED_SPECS);
    expect(specs[0]!.details).toHaveLength(2000);
  });
});
