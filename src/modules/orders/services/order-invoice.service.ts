import { Injectable } from '@nestjs/common';
import { BarcodeService } from '../../../infrastructure/documents/barcode.service.js';
import type { Content } from '../../../infrastructure/documents/pdf.service.js';
import { amountInWords } from '../../accounting/ledger/amount-in-words.js';
import type { GeneratedDocument } from '../../documents/document-kind.js';
import { DocumentLayoutService } from '../../documents/document-layout.service.js';
import { decimal } from '../../purchases/services/purchase-support.js';
import { orderMoney, type OrderRow } from '../order-row.js';
import { STATUS_LABELS } from '../order-status.js';
import { OrdersService } from './orders.service.js';

/** The order as a PDF, for staff and for the customer. */
@Injectable()
export class OrderInvoice {
  constructor(
    private readonly orders: OrdersService,
    private readonly layout: DocumentLayoutService,
    private readonly barcodes: BarcodeService,
  ) {}

  async render(row: OrderRow): Promise<GeneratedDocument> {
    const [format, barcode, address] = await Promise.all([
      this.layout.formatter(),
      this.barcodes.pdfImage('code128', row.number, {
        heightMm: 8,
        showText: false,
      }),
      this.orders.address(row),
    ]);
    const { paid, due } = orderMoney(row);
    const money = (value: { toString(): string }) =>
      format.money(decimal(value));
    const line = (label: string, value: { toString(): string }, bold = false) =>
      [
        { text: label, alignment: 'right', bold },
        { text: money(value), alignment: 'right', bold },
      ] as Content[];
    const charge = (label: string, value: { toString(): string }) =>
      decimal(value).isZero() ? [] : [line(label, value)];
    const fields: [string, string | null][] = [
      ['Date', format.date(row.createdAt)],
      ['Status', STATUS_LABELS[row.status]],
      ['Deliver to', row.recipientName],
      ['Phone', row.recipientPhone],
      ['Address', address],
      ['Note', row.customerNote],
    ];
    return {
      fileName: `order-${row.number}`,
      buffer: await this.layout.render({
        title: 'Order',
        subtitle: row.number,
        content: [
          {
            image: barcode,
            fit: [170, 26],
            alignment: 'right',
            margin: [0, 0, 0, 8],
          },
          {
            table: {
              widths: [110, '*'],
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
          DocumentLayoutService.table(
            [
              { header: 'Product', weight: 5 },
              { header: 'Qty', align: 'right' },
              { header: 'Price', weight: 1.5, align: 'right' },
              { header: 'Total', weight: 1.5, align: 'right' },
            ],
            row.items.map((item) => [
              [
                [item.variant.product.name, item.variant.name]
                  .filter(Boolean)
                  .join(' '),
                !item.unitDiscount.isZero() &&
                  `Discount ${money(item.unitDiscount)} each`,
                item.carePlanName &&
                  `${item.carePlanName}: ${money(item.careCharge)}`,
                item.giftVariant &&
                  `Gift: ${item.giftVariant.product.name} ${item.giftVariant.name}`.trim(),
              ]
                .filter(Boolean)
                .join('\n'),
              String(item.quantity),
              money(item.unitPrice),
              money(item.lineTotal),
            ]),
          ),
          {
            table: {
              widths: ['*', 110],
              body: [
                line('Subtotal', row.goodsTotal),
                ...charge('Care plans', row.careTotal),
                ...charge(
                  row.couponCode ? `Coupon ${row.couponCode}` : 'Discount',
                  row.couponDiscount.negated(),
                ),
                line('Delivery', row.shippingCharge),
                line('Total', row.grandTotal, true),
                line('Paid', paid),
                line('Due', due, true),
              ],
            },
            layout: 'noBorders',
            margin: [0, 8, 0, 8],
          },
          { text: `In words: ${amountInWords(decimal(row.grandTotal))}` },
        ],
      }),
    };
  }
}
