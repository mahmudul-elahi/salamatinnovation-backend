import { type CheerioAPI, load, loadBuffer } from 'cheerio';

/** A specification row read from a web page, before it is saved. */
export interface ScrapedSpec {
  group: string;
  item: string;
  details: string;
}

/** At most this many rows from one page. */
export const MAX_SCRAPED_SPECS = 500;

const GENERAL = 'General';

/** Text of an element with runs of white space made one space. */
const text = ($: CheerioAPI, element: Parameters<CheerioAPI>[0]) =>
  $(element).text().replace(/\s+/g, ' ').trim();

/**
 * Reads a specification table from a product page, as Laravel's
 * ProductSpecScrapeController did, trying in turn:
 * 1. definition lists: each `<dt>` with its `<dd>` (group "General");
 * 2. tables: a row with one `<th>` only starts a group; `<th>` + `<td>`
 *    or two `<td>` cells are an item and its details;
 * 3. a `<h2>`/`<h3>`/`<h4>` followed by a table: the heading is the group,
 *    rows of two or more cells are items.
 * The first strategy that finds something wins. `charset` is the one the
 * server named; the page's own `<meta charset>` is also honoured.
 */
export function parseSpecs(
  html: string | Buffer,
  charset?: string,
): ScrapedSpec[] {
  const $ =
    typeof html === 'string'
      ? load(html)
      : loadBuffer(html, {
          encoding: charset
            ? { transportLayerEncodingLabel: charset }
            : undefined,
        });
  $('script, style, noscript, template').remove();
  for (const strategy of [definitionLists, tables, headedTables]) {
    const specs = strategy($);
    if (specs.length > 0) return clean(specs);
  }
  return [];
}

function definitionLists($: CheerioAPI): ScrapedSpec[] {
  const specs: ScrapedSpec[] = [];
  $('dl').each((_, dl) => {
    const terms = $(dl).find('dt').toArray();
    const definitions = $(dl).find('dd').toArray();
    terms.forEach((term, index) => {
      const item = text($, term);
      const details = definitions[index] ? text($, definitions[index]) : '';
      if (item && details) specs.push({ group: GENERAL, item, details });
    });
  });
  return specs;
}

function tables($: CheerioAPI): ScrapedSpec[] {
  const specs: ScrapedSpec[] = [];
  $('table').each((_, table) => {
    let group = GENERAL;
    $(table)
      .find('tr')
      .each((_, row) => {
        const headers = $(row).find('th').toArray();
        const cells = $(row).find('td').toArray();
        if (headers.length === 1 && cells.length === 0) {
          group = text($, headers[0]!) || GENERAL;
          return;
        }
        let pair: [string, string] | null = null;
        if (headers.length === 1 && cells.length === 1) {
          pair = [text($, headers[0]!), text($, cells[0]!)];
        } else if (cells.length === 2) {
          pair = [text($, cells[0]!), text($, cells[1]!)];
        }
        if (pair && pair[0] && pair[1]) {
          specs.push({ group, item: pair[0], details: pair[1] });
        }
      });
  });
  return specs;
}

function headedTables($: CheerioAPI): ScrapedSpec[] {
  const specs: ScrapedSpec[] = [];
  $('h2, h3, h4').each((_, heading) => {
    const group = text($, heading);
    const next = $(heading).next();
    if (!group || !next.is('table')) return;
    next.find('tr').each((_, row) => {
      const cells = $(row).find('td').toArray();
      if (cells.length < 2) return;
      const item = text($, cells[0]!);
      const details = text($, cells[1]!);
      if (item && details) specs.push({ group, item, details });
    });
  });
  return specs;
}

/** Fits the columns, drops exact repeats and caps the count. */
function clean(specs: ScrapedSpec[]): ScrapedSpec[] {
  const seen = new Set<string>();
  const result: ScrapedSpec[] = [];
  for (const spec of specs) {
    const row = {
      group: spec.group.slice(0, 255),
      item: spec.item.slice(0, 255),
      details: spec.details.slice(0, 2000),
    };
    const key =
      `${row.group}\u0001${row.item}\u0001${row.details}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(row);
    if (result.length === MAX_SCRAPED_SPECS) break;
  }
  return result;
}
