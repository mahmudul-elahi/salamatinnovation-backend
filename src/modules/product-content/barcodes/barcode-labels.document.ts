import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { z } from 'zod';
import { BarcodeService } from '../../../infrastructure/documents/barcode.service.js';
import { PdfService } from '../../../infrastructure/documents/pdf.service.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type GeneratedDocument,
} from '../../documents/document-kind.js';
import { DocumentLayoutService } from '../../documents/document-layout.service.js';
import {
  LABEL_LAYOUTS,
  type LabelDto,
  MAX_COPIES,
  MAX_LABEL_ITEMS,
  MAX_LABELS,
} from '../dto/barcode.dto.js';
import { BarcodesService } from './barcodes.service.js';
import { labelSheet, type PrintedLabel } from './label-sheet.js';

const params = z
  .object({
    items: z
      .array(
        z
          .object({
            variantId: z.uuid(),
            copies: z.number().int().min(1).max(MAX_COPIES).default(1),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_LABEL_ITEMS),
    layout: z.enum(LABEL_LAYOUTS).default('label-60x40'),
    showPrice: z.boolean().default(true),
  })
  .strict();

type Params = z.infer<typeof params>;

/**
 * `barcodes.labels`: barcode labels of variants as a PDF (Laravel
 * barcode-single-pdf and barcode-multi-pdf): product, variant, MRP and
 * the barcode, so many copies of each.
 */
@Injectable()
export class BarcodeLabelsDocument
  implements DocumentKind<Params, Params>, OnModuleInit
{
  readonly kind = 'barcodes.labels';
  readonly description =
    'Barcode labels of variants: 60 x 40 mm thermal labels or A4 sheets of 24';
  readonly formats = ['pdf'] as const;
  readonly permission = 'barcodes:read' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly barcodes: BarcodesService,
    private readonly barcode: BarcodeService,
    private readonly pdf: PdfService,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** Checks the variants and the count while the request is there. */
  async prepare({ params: request }: { params: Params }): Promise<Params> {
    const total = request.items.reduce((sum, item) => sum + item.copies, 0);
    if (total > MAX_LABELS) {
      throw new BadRequestException(
        `${total} labels asked for; at most ${MAX_LABELS} fit in one file.`,
      );
    }
    await this.barcodes.labels(request.items);
    return request;
  }

  async generate({
    params: request,
    progress,
  }: DocumentContext<Params>): Promise<GeneratedDocument> {
    const labels = await this.barcodes.labels(request.items);
    await progress(20);
    return {
      fileName: `barcode-labels-${new Date().toISOString().slice(0, 10)}`,
      buffer: await this.render(labels, request.layout, request.showPrice),
    };
  }

  /** The PDF of these labels, each printed `copies` times. */
  async render(
    labels: LabelDto[],
    layout: Params['layout'],
    showPrice: boolean,
  ): Promise<Buffer> {
    const formatter = await this.layout.formatter();
    const images: Record<string, string> = {};
    const keys = new Map<string, string>();
    const printed: PrintedLabel[] = [];
    for (const label of labels) {
      let key = keys.get(label.code);
      if (!key) {
        key = `barcode${keys.size}`;
        keys.set(label.code, key);
        images[key] = await this.barcode.pdfImage(label.symbology, label.code, {
          showText: false,
          heightMm: 12,
          scale: 3,
        });
      }
      const page: PrintedLabel = {
        title: label.productName,
        subtitle: label.variantName
          ? `Variant: ${label.variantName}`
          : undefined,
        price:
          showPrice && label.maxRetailPrice
            ? `MRP - ${formatter.number(label.maxRetailPrice, 2)}`
            : undefined,
        barcodeImage: key,
        caption: label.code,
      };
      for (let copy = 0; copy < label.copies; copy++) printed.push(page);
    }
    return this.pdf.render(labelSheet(printed, layout, images));
  }
}
