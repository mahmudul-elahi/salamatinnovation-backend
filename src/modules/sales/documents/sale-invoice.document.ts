import {
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { PaymentStatus, SaleItemKind } from '@prisma/client';
import { z } from 'zod';
import { BarcodeService } from '../../../infrastructure/documents/barcode.service.js';
import type { Content } from '../../../infrastructure/documents/pdf.service.js';
import { amountInWords } from '../../accounting/ledger/amount-in-words.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type DocumentRequest,
  type GeneratedDocument,
} from '../../documents/document-kind.js';
import { DocumentLayoutService } from '../../documents/document-layout.service.js';
import { decimal } from '../../purchases/services/purchase-support.js';
import { INVOICE_SIZES } from '../dto/sale.dto.js';
import { saleAmounts, SalesService } from '../services/sales.service.js';
import { saleInvoiceRows } from './invoice-rows.js';

const params = z
  .object({
    saleId: z.uuid(),
    size: z.enum(INVOICE_SIZES).default('A4'),
  })
  .strict();

type Params = z.infer<typeof params>;

/** `sales.invoice`: a sale's invoice or till receipt (Laravel order invoice). */
@Injectable()
export class SaleInvoiceDocument
  implements DocumentKind<Params, Params>, OnModuleInit
{
  readonly kind = 'sales.invoice';
  readonly description = 'Invoice of a sale, as A4 or an 80 mm receipt';
  readonly formats = ['pdf'] as const;
  readonly permission = 'sales:export' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly service: SalesService,
    private readonly layout: DocumentLayoutService,
    private readonly barcodes: BarcodeService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** Only those of the requester's branches. */
  async prepare({ params: request, scope }: DocumentRequest<Params>) {
    await this.service.load(scope, request.saleId);
    return request;
  }

  async generate({
    params: { saleId, size },
  }: DocumentContext<Params>): Promise<GeneratedDocument> {
    const row = await this.service.row(saleId);
    if (!row) throw new NotFoundException('Sale not found.');
    const [format, payments, deductions, barcode] = await Promise.all([
      this.layout.formatter(),
      this.service.allocations([row]),
      this.service.deductions(saleId),
      this.barcodes.pdfImage('code128', row.number, {
        heightMm: 8,
        showText: false,
      }),
    ]);
    const receipt = size === 'RECEIPT_80';
    const amounts = saleAmounts(row);
    const payout = row.grandTotal.isNegative();
    const money = (value: string) => format.money(decimal(value));
    const line = (label: string, value: string, bold = false): Content[] => [
      { text: label, alignment: 'right', bold },
      { text: money(value), alignment: 'right', bold },
    ];
    const charge = (label: string, value: string) =>
      decimal(value).isZero() ? [] : [line(label, value)];
    const items = (tradeIns: boolean) =>
      saleInvoiceRows(
        row.items.filter(
          (item) => (item.kind === SaleItemKind.TRADE_IN) === tradeIns,
        ),
      );
    const table = (header: string, rows: ReturnType<typeof items>) =>
      DocumentLayoutService.table(
        [
          { header, weight: receipt ? 3 : 5 },
          { header: 'Qty', align: 'right', weight: receipt ? 0.7 : 1 },
          { header: 'Price', weight: 1.5, align: 'right' },
          { header: 'Total', weight: 1.5, align: 'right' },
        ],
        rows.map((r) => [
          [
            r.product,
            r.serials.join(', '),
            r.discount !== '0.00' && `Discount ${money(r.discount)}`,
            r.carePlan && `${r.carePlan}: ${money(r.careCharge)}`,
            r.warrantyUntil &&
              `Warranty until ${format.date(r.warrantyUntil, { calendar: true })}`,
            r.isGift && 'Gift',
          ]
            .filter(Boolean)
            .join('\n'),
          String(r.quantity),
          money(r.unitPrice),
          money(r.total),
        ]),
        receipt ? 'RECEIPT_80' : undefined,
      );
    const tradeIns = items(true);
    const fields: [string, string | null | undefined][] = [
      ['Date', format.date(row.date, { calendar: true })],
      ['Customer', row.customer.name],
      ['Phone', row.customer.phone],
      ['Deliver to', row.recipientName],
      ['Contact', row.recipientPhone],
      ['Address', row.address],
      ['Sold by', row.seller?.name],
    ];
    return {
      fileName: `sale-${row.number}`,
      buffer: await this.layout.render({
        title: 'Invoice',
        subtitle: row.number,
        branchId: row.branchId,
        page: size,
        content: [
          {
            image: barcode,
            fit: [receipt ? 150 : 170, 26],
            alignment: receipt ? 'center' : 'right',
            margin: [0, 0, 0, 8],
          },
          {
            table: {
              widths: [receipt ? 55 : 110, '*'],
              body: fields
                .filter(([, value]) => value)
                .map(([label, value]) => [
                  { text: label, color: '#4f5867' },
                  { text: value! },
                ]),
            },
            layout: 'noBorders',
            margin: [0, 0, 0, 8],
          },
          table('Product', items(false)),
          ...(tradeIns.length > 0
            ? [{ text: ' ' } as Content, table('Taken in exchange', tradeIns)]
            : []),
          {
            table: {
              widths: ['*', receipt ? 70 : 110],
              body: [
                line('Subtotal', amounts.subTotal),
                ...charge('Care plans', amounts.careTotal),
                ...charge('Tax', amounts.taxAmount),
                ...charge('Shipping', amounts.shippingCost),
                ...charge(
                  amounts.extraChargeName ?? 'Other charge',
                  amounts.extraCharge,
                ),
                ...charge('Exchange', `-${amounts.tradeInTotal}`),
                line(
                  payout ? 'We pay you' : 'Total',
                  row.grandTotal.abs().toFixed(2),
                  true,
                ),
                ...payments
                  .filter((p) => p.payment.status === PaymentStatus.POSTED)
                  .map((p) =>
                    line(
                      p.payment.paymentMethod?.name ?? 'Advance',
                      p.amount.toFixed(2),
                    ),
                  ),
                ...deductions
                  .filter((d) => d.status === PaymentStatus.POSTED)
                  .map((d) =>
                    line(`Return ${d.return.number}`, d.amount.toFixed(2)),
                  ),
                line('Due', amounts.dueAmount, true),
              ],
            },
            layout: 'noBorders',
            margin: [0, 8, 0, 8],
          },
          {
            text: `In words: ${amountInWords(decimal(row.grandTotal).abs())}`,
          },
          ...(row.note
            ? [{ text: `Note: ${row.note}`, margin: [0, 4, 0, 0] } as Content]
            : []),
        ],
      }),
    };
  }
}
