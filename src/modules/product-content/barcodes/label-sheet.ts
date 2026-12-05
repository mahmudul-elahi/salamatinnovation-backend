import type {
  Content,
  TDocumentDefinitions,
} from '../../../infrastructure/documents/pdf.service.js';
import type { LabelLayout } from '../dto/barcode.dto.js';

/** Points per millimetre. */
const MM = 72 / 25.4;

/** One printed label. Serial labels (step 14) add a QR link. */
export interface PrintedLabel {
  /** Product name. */
  title: string;
  /** e.g. "Variant: 8GB / 128GB / Black". */
  subtitle?: string;
  /** e.g. "MRP - 1,499.00". */
  price?: string;
  /** Key of the barcode image in `images`. */
  barcodeImage: string;
  /** The text under the bars. */
  caption: string;
  /** Key of a QR code image in `images`. */
  qrImage?: string;
}

interface Geometry {
  /** Usable width of one label, in points. */
  width: number;
  barcodeHeight: number;
  titleChars: number;
  subtitleChars: number;
}

const THERMAL: Geometry = {
  width: 56 * MM,
  barcodeHeight: 11 * MM,
  titleChars: 60,
  subtitleChars: 48,
};

/** Avery L7159-style sheet: 3 x 8 labels of 63.5 x 33.9 mm. */
const SHEET = {
  columns: 3,
  rows: 8,
  labelWidth: 63.5 * MM,
  labelHeight: 33.9 * MM,
  gap: 2.5 * MM,
  left: 7.2 * MM,
  top: 12.9 * MM,
};

/** Space inside a sheet label's left and right edges. */
const SHEET_PADDING = 2 * MM;

const A4_LABEL: Geometry = {
  width: SHEET.labelWidth - 2 * SHEET_PADDING,
  barcodeHeight: 9 * MM,
  titleChars: 64,
  // One line, so a label never grows past its row.
  subtitleChars: 44,
};

/** Cuts text that would run past a label's lines. */
export function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function labelContent(label: PrintedLabel, geometry: Geometry): Content {
  const qrSize = geometry.barcodeHeight + 3 * MM;
  const barcodeWidth = label.qrImage
    ? geometry.width - qrSize - 1.5 * MM
    : geometry.width - 2 * MM;
  const bars: Content = {
    stack: [
      {
        image: label.barcodeImage,
        width: barcodeWidth,
        height: geometry.barcodeHeight,
        alignment: 'center',
      },
      {
        text: label.caption,
        fontSize: 7,
        alignment: 'center',
        characterSpacing: 0.5,
        margin: [0, 0.5 * MM, 0, 0],
      },
    ],
  };
  return {
    stack: [
      {
        text: clip(label.title, geometry.titleChars),
        bold: true,
        fontSize: 8,
        alignment: 'center',
        lineHeight: 1,
      },
      ...(label.subtitle
        ? [
            {
              text: clip(label.subtitle, geometry.subtitleChars),
              fontSize: 7,
              alignment: 'center' as const,
            },
          ]
        : []),
      ...(label.price
        ? [
            {
              text: label.price,
              bold: true,
              fontSize: 8,
              alignment: 'center' as const,
              margin: [0, 0.5 * MM, 0, 0] as [number, number, number, number],
            },
          ]
        : []),
      label.qrImage
        ? {
            columns: [
              { width: '*', ...bars },
              { width: qrSize, image: label.qrImage, fit: [qrSize, qrSize] },
            ],
            columnGap: 1.5 * MM,
            margin: [0, 1 * MM, 0, 0],
          }
        : { ...bars, margin: [0, 1 * MM, 0, 0] },
    ],
  } as Content;
}

/**
 * A PDF of labels: one 60 x 40 mm label per page for thermal label
 * printers (Laravel's layout), or A4 sheets of 24. `images` holds each
 * barcode once, however many copies print.
 */
export function labelSheet(
  labels: PrintedLabel[],
  layout: LabelLayout,
  images: Record<string, string>,
): TDocumentDefinitions {
  if (layout === 'label-60x40') {
    return {
      pageSize: { width: 60 * MM, height: 40 * MM },
      pageOrientation: 'landscape',
      pageMargins: [2 * MM, 2 * MM, 2 * MM, 1 * MM],
      images,
      content: labels.map((label, index) => ({
        ...(labelContent(label, THERMAL) as object),
        ...(index > 0 && { pageBreak: 'before' as const }),
      })) as Content[],
    };
  }
  const blank = { text: '' };
  const body: Content[][] = [];
  for (let start = 0; start < labels.length; start += SHEET.columns) {
    const row: Content[] = [];
    for (let column = 0; column < SHEET.columns; column++) {
      const label = labels[start + column];
      if (column > 0) row.push(blank);
      row.push(
        label
          ? ({
              ...(labelContent(label, A4_LABEL) as object),
              margin: [0, 1.5 * MM, 0, 0],
            } as Content)
          : blank,
      );
    }
    body.push(row);
  }
  // pdfmake widths leave out the padding: labels are padded, gaps are not.
  const widths: number[] = [];
  for (let column = 0; column < SHEET.columns; column++) {
    if (column > 0) widths.push(SHEET.gap);
    widths.push(SHEET.labelWidth - 2 * SHEET_PADDING);
  }
  const isGap = (column: number) => column % 2 === 1;
  return {
    pageSize: 'A4',
    pageOrientation: 'portrait',
    // Bottom margin a little under the top one, so 8 rows always fit.
    pageMargins: [SHEET.left, SHEET.top, SHEET.left, SHEET.top - 3 * MM],
    images,
    content: [
      {
        table: {
          widths,
          heights: SHEET.labelHeight,
          dontBreakRows: true,
          body,
        },
        layout: {
          hLineWidth: () => 0,
          vLineWidth: () => 0,
          paddingLeft: (column: number) => (isGap(column) ? 0 : SHEET_PADDING),
          paddingRight: (column: number) => (isGap(column) ? 0 : SHEET_PADDING),
          paddingTop: () => 0,
          paddingBottom: () => 0,
        },
      },
    ],
  };
}
