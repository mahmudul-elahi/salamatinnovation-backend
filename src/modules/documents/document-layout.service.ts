import { Injectable, Logger } from '@nestjs/common';
import type { CustomTableLayout } from 'pdfmake/interfaces.js';
import sharp from 'sharp';
import {
  type Content,
  PAGE,
  PdfService,
  type TDocumentDefinitions,
} from '../../infrastructure/documents/pdf.service.js';
import { FilesService } from '../files/files.service.js';
import { BRANCH_SETTINGS } from '../settings/definitions/branch.settings.js';
import { COMPANY_SETTINGS } from '../settings/definitions/company.settings.js';
import { effectiveBranchSettings } from '../settings/settings-admin.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { DocumentFormatter } from './document-formatter.js';

/** Who a document is from: the company, or a shop with its own details. */
export interface Letterhead {
  name: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  taxNumber: string | null;
  /** PNG data URL, for pdfmake. */
  logo: string | null;
  /** Brand colour, e.g. "#2b8768". */
  color: string;
}

export interface TableColumn {
  header: string;
  /** Share of the page width, relative to the other columns. Default 1. */
  weight?: number;
  align?: 'left' | 'right' | 'center';
}

/** Room between the margins, in points, per page size. */
const CONTENT_WIDTH: Record<keyof typeof PAGE, number> = {
  A4: 595.28 - 72,
  A4_LANDSCAPE: 841.89 - 72,
  RECEIPT_80: 80 * (72 / 25.4) - 16,
};

export interface PdfDocumentInput {
  title: string;
  /** Under the title, e.g. a date range or the filters used. */
  subtitle?: string;
  /** Use this branch's name, address and logo (with the company's as fallback). */
  branchId?: string | null;
  page?: keyof typeof PAGE;
  content: Content;
}

const LOGO_CACHE_SIZE = 50;

/** Light lines under rows, a stronger one under the heading; no side padding at the edges. */
const TABLE_LAYOUT: CustomTableLayout = {
  hLineWidth: (i, node) =>
    i === 1 ? 1 : i === 0 || i === node.table.body.length ? 0 : 0.5,
  vLineWidth: () => 0,
  hLineColor: (i) => (i === 1 ? '#4f5867' : '#d9dde3'),
  paddingLeft: (i) => (i === 0 ? 0 : 4),
  paddingRight: (i, node) =>
    i === (node.table.widths?.length ?? 0) - 1 ? 0 : 4,
  paddingTop: () => 3,
  paddingBottom: () => 3,
};

/**
 * The look every PDF shares: letterhead (logo, name, address, phone, tax
 * number) and title on each page, "Page 1 of 3" and the print time at the
 * foot, numbers and dates in the company's formats.
 */
@Injectable()
export class DocumentLayoutService {
  private readonly logger = new Logger(DocumentLayoutService.name);
  /** Logo file id → PNG data URL (a changed logo is a new file id). */
  private readonly logos = new Map<string, string | null>();

  constructor(
    private readonly settings: SettingsService,
    private readonly files: FilesService,
    private readonly pdf: PdfService,
  ) {}

  async formatter(): Promise<DocumentFormatter> {
    return new DocumentFormatter(await this.settings.get(COMPANY_SETTINGS));
  }

  async letterhead(branchId?: string | null): Promise<Letterhead> {
    const company = await this.settings.get(COMPANY_SETTINGS);
    const branch = branchId
      ? effectiveBranchSettings(
          await this.settings.get(BRANCH_SETTINGS, { branchId }),
          company,
        )
      : null;
    return {
      name: branch?.displayName ?? company.companyName,
      address: branch?.primaryAddress ?? company.companyAddress,
      phone: branch?.primaryPhone ?? company.companyPhone,
      email: branch?.businessEmail ?? company.companyEmail,
      taxNumber: company.taxNumber,
      logo: await this.logo(branch?.logo ?? company.logo),
      color: company.primaryColor,
    };
  }

  /** A complete PDF in the shared layout. */
  async render(input: PdfDocumentInput): Promise<Buffer> {
    const [head, format] = await Promise.all([
      this.letterhead(input.branchId),
      this.formatter(),
    ]);
    return this.pdf.render(this.definition(input, head, format, new Date()));
  }

  definition(
    input: PdfDocumentInput,
    head: Letterhead,
    format: DocumentFormatter,
    printedAt: Date,
  ): TDocumentDefinitions {
    const page = PAGE[input.page ?? 'A4'];
    const receipt = input.page === 'RECEIPT_80';
    const contact = [
      head.address,
      [head.phone, head.email].filter(Boolean).join(' · '),
    ]
      .filter(Boolean)
      .join('\n');
    const title: Content = {
      stack: [
        {
          text: input.title,
          bold: true,
          fontSize: receipt ? 11 : 14,
          color: head.color,
        },
        ...(input.subtitle ? [{ text: input.subtitle, color: '#4f5867' }] : []),
      ],
      alignment: receipt ? 'center' : 'right',
    };
    const letter: Content = {
      stack: [
        { text: head.name, bold: true, fontSize: receipt ? 11 : 12 },
        ...(contact ? [{ text: contact, fontSize: 8, color: '#4f5867' }] : []),
        ...(head.taxNumber
          ? [
              {
                text: `BIN/TIN: ${head.taxNumber}`,
                fontSize: 8,
                color: '#4f5867',
              },
            ]
          : []),
      ],
      alignment: receipt ? 'center' : 'left',
    };

    if (receipt) {
      // One long page: the heading flows with the content.
      return {
        ...page,
        pageMargins: [8, 8, 8, 8],
        info: { title: input.title, creator: head.name },
        defaultStyle: { fontSize: 8 },
        content: [
          ...(head.logo
            ? [
                {
                  image: head.logo,
                  fit: [120, 40],
                  alignment: 'center',
                } as Content,
              ]
            : []),
          letter,
          { text: ' ' },
          title,
          { text: ' ' },
          input.content,
          {
            text: `Printed ${format.dateTime(printedAt)}`,
            fontSize: 7,
            alignment: 'center',
            margin: [0, 8, 0, 0],
          },
        ],
      };
    }

    // In columns, an image can be 'auto' wide; pdfmake's types miss that.
    const logoColumn = head.logo
      ? [
          {
            image: head.logo,
            fit: [110, 44],
            width: 'auto',
          } as unknown as Content,
        ]
      : [];
    return {
      ...page,
      pageMargins: [36, 96, 36, 44],
      info: { title: input.title, creator: head.name },
      header: (): Content => ({
        margin: [36, 24, 36, 0],
        stack: [
          {
            columns: [
              ...logoColumn,
              {
                ...letter,
                width: '*',
                margin: head.logo ? [10, 0, 0, 0] : 0,
              } as Content,
              { ...title, width: 'auto' } as Content,
            ],
          },
          {
            canvas: [
              {
                type: 'line',
                x1: 0,
                y1: 6,
                x2: page.pageOrientation === 'landscape' ? 770 : 523,
                y2: 6,
                lineWidth: 1,
                lineColor: head.color,
              },
            ],
          },
        ],
      }),
      footer: (current: number, total: number): Content => ({
        margin: [36, 12, 36, 0],
        fontSize: 7,
        color: '#4f5867',
        columns: [
          { text: `${head.name} · Printed ${format.dateTime(printedAt)}` },
          {
            text: `Page ${current} of ${total}`,
            alignment: 'right',
            width: 'auto',
          },
        ],
      }),
      content: input.content,
    };
  }

  /**
   * A table with a bold heading row repeated on each page and light lines,
   * filling the page width: each column gets its `weight` share, so wide
   * content wraps instead of running off the page.
   */
  static table(
    columns: TableColumn[],
    rows: string[][],
    page: keyof typeof PAGE = 'A4',
    /** The last row is a total. */
    { boldLast = false } = {},
  ): Content {
    const total = columns.reduce((sum, c) => sum + (c.weight ?? 1), 0);
    // 4 pt of padding between neighbouring cells (see TABLE_LAYOUT).
    const room = CONTENT_WIDTH[page] - (columns.length - 1) * 8;
    return {
      table: {
        headerRows: 1,
        dontBreakRows: true,
        widths: columns.map((c) => (room * (c.weight ?? 1)) / total),
        body: [
          columns.map((c) => ({
            text: c.header,
            bold: true,
            fillColor: '#eff2f6',
            alignment: c.align ?? 'left',
          })),
          ...rows.map((row, r) =>
            row.map((cell, i) => ({
              text: cell,
              bold: boldLast && r === rows.length - 1,
              alignment: columns[i]?.align ?? 'left',
            })),
          ),
        ],
      },
      layout: TABLE_LAYOUT,
      fontSize: 8,
    };
  }

  /** The logo as PNG (pdfmake takes no WebP), at most 400x160. */
  private async logo(fileId: string | null): Promise<string | null> {
    if (!fileId) return null;
    if (this.logos.has(fileId)) return this.logos.get(fileId) ?? null;
    let dataUrl: string | null = null;
    try {
      const found = await this.files.read(fileId);
      if (found) {
        const png = await sharp(found.buffer)
          .resize(400, 160, { fit: 'inside', withoutEnlargement: true })
          .png()
          .toBuffer();
        dataUrl = `data:image/png;base64,${png.toString('base64')}`;
      }
    } catch (err) {
      this.logger.warn(
        `[DOCUMENTS] Logo ${fileId} unusable: ${(err as Error).message}`,
      );
    }
    if (this.logos.size >= LOGO_CACHE_SIZE) {
      this.logos.delete(this.logos.keys().next().value!);
    }
    this.logos.set(fileId, dataUrl);
    return dataUrl;
  }
}
