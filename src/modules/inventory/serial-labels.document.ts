import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { BarcodeService } from '../../infrastructure/documents/barcode.service.js';
import { PdfService } from '../../infrastructure/documents/pdf.service.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type DocumentRequest,
  type GeneratedDocument,
} from '../documents/document-kind.js';
import { DocumentLayoutService } from '../documents/document-layout.service.js';
import { LABEL_LAYOUTS } from '../product-content/dto/barcode.dto.js';
import {
  labelSheet,
  type PrintedLabel,
} from '../product-content/barcodes/label-sheet.js';
import { MAX_SERIALS, type SerialLabelDto } from './dto/serial.dto.js';
import { SerialsService } from './services/serials.service.js';

const MONEY = /^\d{1,11}(\.\d{1,2})?$/;

const params = z
  .object({
    serialUnitIds: z.array(z.uuid()).min(1).max(MAX_SERIALS),
    mrp: z
      .union([z.string(), z.number()])
      .transform(String)
      .pipe(
        z.string().regex(MONEY, 'mrp must be an amount with up to 2 decimals'),
      )
      .optional(),
    layout: z.enum(LABEL_LAYOUTS).default('label-60x40'),
    showPrice: z.boolean().default(true),
  })
  .strict()
  .refine(
    (value) => new Set(value.serialUnitIds).size === value.serialUnitIds.length,
    {
      message: 'A serial unit is listed twice.',
      path: ['serialUnitIds'],
    },
  );

type Params = z.infer<typeof params>;

/**
 * `barcodes.serials`: labels of serial units as a PDF (Laravel
 * barcode-generated-pdf): product, variant, warranty, MRP, the serial as a
 * Code 128 barcode, and a QR code to the product verification page.
 * Printing is recorded in each unit's history.
 */
@Injectable()
export class SerialLabelsDocument
  implements DocumentKind<Params, Params>, OnModuleInit
{
  readonly kind = 'barcodes.serials';
  readonly description =
    'Serial number labels with a verification QR code: 60 x 40 mm thermal labels or A4 sheets of 24';
  readonly formats = ['pdf'] as const;
  readonly permission = 'barcodes:read' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly serials: SerialsService,
    private readonly barcode: BarcodeService,
    private readonly pdf: PdfService,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** Only units in the requester's branches. */
  async prepare({
    params: request,
    scope,
  }: DocumentRequest<Params>): Promise<Params> {
    await this.serials.checkAccess(scope, request.serialUnitIds);
    return request;
  }

  async generate({
    params: request,
    requestedById,
    progress,
  }: DocumentContext<Params>): Promise<GeneratedDocument> {
    await this.serials.recordPrint(
      request.serialUnitIds,
      requestedById,
      request.mrp === undefined ? null : new Decimal(request.mrp),
    );
    const labels = await this.serials.labels(request.serialUnitIds);
    await progress(20);
    return {
      fileName: `serial-labels-${new Date().toISOString().slice(0, 10)}`,
      buffer: await this.render(labels, request.layout, request.showPrice),
    };
  }

  async render(
    labels: SerialLabelDto[],
    layout: Params['layout'],
    showPrice: boolean,
  ): Promise<Buffer> {
    const formatter = await this.layout.formatter();
    const images: Record<string, string> = {};
    const printed: PrintedLabel[] = [];
    for (const [index, label] of labels.entries()) {
      const bars = `serial${index}`;
      const qr = `qr${index}`;
      images[bars] = await this.barcode.pdfImage('code128', label.serial, {
        showText: false,
        heightMm: 12,
        scale: 3,
      });
      images[qr] = await this.barcode.pdfImage('qrcode', label.verifyUrl, {
        scale: 3,
      });
      const parts = [
        label.variantName,
        label.warrantyMonths ? `Warranty ${label.warrantyMonths} months` : '',
      ].filter(Boolean);
      printed.push({
        title: label.productName,
        subtitle: parts.length ? parts.join(' · ') : undefined,
        price:
          showPrice && label.mrp
            ? `MRP - ${formatter.number(label.mrp, 2)}`
            : undefined,
        barcodeImage: bars,
        caption: label.serial,
        qrImage: qr,
      });
    }
    return this.pdf.render(labelSheet(printed, layout, images));
  }
}
