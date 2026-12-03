import { Injectable } from '@nestjs/common';
import pdfmake from 'pdfmake';
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces.js';
import {
  BENGALI,
  FONTS_DIR,
  hasBengali,
  PDF_FONTS,
  SANS,
  splitByScript,
} from './fonts.js';

export type { Content, TDocumentDefinitions };

/** Points per millimetre. */
const MM = 72 / 25.4;

/** Page sizes the documents use. */
export const PAGE = {
  A4: { pageSize: 'A4', pageOrientation: 'portrait' },
  A4_LANDSCAPE: { pageSize: 'A4', pageOrientation: 'landscape' },
  /** 80 mm thermal receipt paper; as long as the content. */
  RECEIPT_80: {
    pageSize: { width: 80 * MM, height: 'auto' },
    pageOrientation: 'portrait',
  },
} as const satisfies Record<string, Partial<TDocumentDefinitions>>;

/** Keys of a pdfmake node that hold more content. */
const CONTAINERS = new Set(['stack', 'columns', 'ul', 'ol', 'table', 'body']);

/**
 * Renders pdfmake document definitions to PDF bytes, with the bundled Noto
 * fonts: Bangla runs get the Bengali font automatically, so templates just
 * write text. Documents never load files or URLs: images are passed in as
 * data (`data:image/png;base64,…`).
 */
@Injectable()
export class PdfService {
  constructor() {
    pdfmake.setFonts(PDF_FONTS);
    pdfmake.setUrlAccessPolicy(() => false);
    pdfmake.setLocalAccessPolicy((path) => path.startsWith(FONTS_DIR));
  }

  async render(definition: TDocumentDefinitions): Promise<Buffer> {
    const doc = pdfmake.createPdf({
      ...withScriptFonts(definition),
      defaultStyle: { font: SANS, fontSize: 9, ...definition.defaultStyle },
    });
    return Buffer.from(await doc.getBuffer());
  }
}

/** The definition with every Bangla run set in the Bengali font. */
export function withScriptFonts(
  definition: TDocumentDefinitions,
): TDocumentDefinitions {
  const wrap = <F>(part: F): F =>
    typeof part === 'function'
      ? (((...args: unknown[]) => fix(part(...args))) as F)
      : (fix(part) as F);
  return {
    ...definition,
    content: fix(definition.content) as Content,
    ...(definition.header && { header: wrap(definition.header) }),
    ...(definition.footer && { footer: wrap(definition.footer) }),
  };
}

function fix(node: unknown): unknown {
  if (typeof node === 'string') {
    return hasBengali(node) ? { text: runs(node) } : node;
  }
  if (Array.isArray(node)) return node.map(fix);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = { ...(node as object) };
  for (const [key, value] of Object.entries(out)) {
    if (key === 'text') out.text = fixText(value);
    else if (CONTAINERS.has(key)) out[key] = fix(value);
  }
  return out;
}

function fixText(value: unknown): unknown {
  if (typeof value === 'string') {
    return hasBengali(value) ? runs(value) : value;
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) =>
      typeof item === 'string'
        ? hasBengali(item)
          ? runs(item)
          : [item]
        : [fix(item)],
    );
  }
  return value;
}

function runs(text: string) {
  return splitByScript(text).map((run) =>
    run.bengali ? { text: run.text, font: BENGALI } : run.text,
  );
}
