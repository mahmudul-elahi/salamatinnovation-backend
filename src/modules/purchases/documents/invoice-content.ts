import { Decimal } from 'decimal.js';
import type { Content } from '../../../infrastructure/documents/pdf.service.js';
import type { DocumentFormatter } from '../../documents/document-formatter.js';
import { amountInWords } from '../../accounting/ledger/amount-in-words.js';
import { DocumentLayoutService } from '../../documents/document-layout.service.js';
import { type amountsOf, decimal } from '../services/purchase-support.js';

const MUTED = '#4f5867';

interface InvoiceItem {
  variantId: string;
  quantity: number;
  unitPrice: { toString(): string };
  /** When it isn't exactly quantity x price. */
  lineTotal?: { toString(): string };
  serialUnit: { serial: string } | null;
  variant: { sku: string; name: string | null; product: { name: string } };
}

export interface InvoiceRow {
  product: string;
  serials: string[];
  quantity: number;
  unitPrice: string;
  total: Decimal;
}

/** Units of one variant at one price print as one line with their serials. */
export function invoiceRows(items: InvoiceItem[]): InvoiceRow[] {
  const rows = new Map<string, InvoiceRow>();
  for (const item of items) {
    const unitPrice = decimal(item.unitPrice).toFixed(2);
    const key = `${item.variantId}|${unitPrice}`;
    const row = rows.get(key) ?? {
      product: `${item.variant.product.name}${item.variant.name ? ` ${item.variant.name}` : ''} (${item.variant.sku})`,
      serials: [],
      quantity: 0,
      unitPrice,
      total: new Decimal(0),
    };
    row.quantity += item.quantity;
    row.total = row.total.plus(
      item.lineTotal?.toString() ?? decimal(unitPrice).times(item.quantity),
    );
    if (item.serialUnit) row.serials.push(item.serialUnit.serial);
    rows.set(key, row);
  }
  return [...rows.values()];
}

/** The body of a purchase or return invoice (Laravel purchase/invoice). */
export function invoiceContent(
  format: DocumentFormatter,
  input: {
    fields: [label: string, value: string | null | undefined][];
    items: InvoiceItem[];
    amounts: ReturnType<typeof amountsOf>;
    paidLabel: string;
    note: string | null;
    preparedBy?: string;
  },
): Content[] {
  const { amounts } = input;
  const total = decimal(amounts.grandTotal);
  const money = (value: string) => format.money(decimal(value));
  const line = (label: string, value: string, bold = false): Content[] => [
    { text: label, alignment: 'right', color: MUTED, bold },
    { text: money(value), alignment: 'right', bold },
  ];
  const charge = (label: string, value: string) =>
    decimal(value).isZero() ? [] : [line(label, value)];
  return [
    {
      table: {
        widths: [110, '*'],
        body: input.fields
          .filter(([, value]) => value)
          .map(([label, value]) => [
            { text: label, color: MUTED },
            { text: value! },
          ]),
      },
      layout: 'noBorders',
      margin: [0, 0, 0, 12],
    },
    DocumentLayoutService.table(
      [
        { header: 'Product', weight: 5 },
        { header: 'Qty', align: 'right' },
        { header: 'Price', weight: 1.5, align: 'right' },
        { header: 'Total', weight: 1.5, align: 'right' },
      ],
      invoiceRows(input.items).map((row) => [
        [row.product, row.serials.join(', ')].filter(Boolean).join('\n'),
        String(row.quantity),
        money(row.unitPrice),
        format.money(row.total),
      ]),
    ),
    {
      table: {
        widths: ['*', 110],
        body: [
          line('Subtotal', amounts.subTotal),
          ...charge('Discount', amounts.discountAmount),
          ...charge('Tax', amounts.taxAmount),
          ...charge('Shipping', amounts.shippingCost),
          line('Total', amounts.grandTotal, true),
          line(input.paidLabel, amounts.paidAmount),
          line('Due', amounts.dueAmount, true),
        ],
      },
      layout: 'noBorders',
      margin: [0, 8, 0, 8],
    },
    { text: `In words: ${amountInWords(total)}` },
    ...(input.note
      ? [{ text: `Note: ${input.note}`, margin: [0, 4, 0, 0] } as Content]
      : []),
    ...(input.preparedBy
      ? [
          {
            text: `Prepared by ${input.preparedBy}`,
            color: MUTED,
            margin: [0, 24, 0, 0],
          } as Content,
        ]
      : []),
  ];
}
