import {
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { PaymentDirection, PaymentStatus } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import type { Content } from '../../../infrastructure/documents/pdf.service.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type DocumentRequest,
  type GeneratedDocument,
} from '../../documents/document-kind.js';
import type { DocumentFormatter } from '../../documents/document-formatter.js';
import { DocumentLayoutService } from '../../documents/document-layout.service.js';
import { amountInWords } from '../ledger/amount-in-words.js';
import {
  type PaymentRow,
  PaymentsService,
} from '../services/payments.service.js';

const params = z.object({ paymentId: z.uuid() }).strict();

type Params = z.infer<typeof params>;

const MUTED = '#4f5867';

/**
 * `payments.voucher`: the voucher of a payment (Laravel credit-vouchers and
 * debit-vouchers): who paid or was paid, how, the amount in figures and in
 * words, the documents it paid, the advance used or left, and signatures.
 * A voided payment's voucher says so.
 */
@Injectable()
export class PaymentVoucherDocument
  implements DocumentKind<Params, Params>, OnModuleInit
{
  readonly kind = 'payments.voucher';
  readonly description =
    'Credit voucher (money received) or debit voucher (money paid) of a payment';
  readonly formats = ['pdf'] as const;
  readonly permission = 'payments:read' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly payments: PaymentsService,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** Only payments of the requester's branches. */
  async prepare({ params: request, scope }: DocumentRequest<Params>) {
    await this.payments.load(scope, request.paymentId);
    return request;
  }

  async generate({
    params: request,
  }: DocumentContext<Params>): Promise<GeneratedDocument> {
    const payment = await this.payments.row(request.paymentId);
    if (!payment) throw new NotFoundException('Payment not found.');
    const format = await this.layout.formatter();
    return {
      fileName: `voucher-${payment.number}`,
      buffer: await this.layout.render({
        title:
          payment.direction === PaymentDirection.IN
            ? 'Credit voucher'
            : 'Debit voucher',
        subtitle: payment.number,
        branchId: payment.branchId,
        content: voucher(payment, format),
      }),
    };
  }
}

/** The voucher's body; exported for tests. */
export function voucher(
  payment: PaymentRow,
  format: DocumentFormatter,
): Content {
  const received = payment.direction === PaymentDirection.IN;
  const amount = new Decimal(payment.amount.toString());
  const used = new Decimal(payment.advanceUsed.toString());
  const left = new Decimal(payment.advanceCreated.toString());
  const contact = [
    payment.contact.name,
    payment.contact.businessName,
    payment.contact.phone,
  ]
    .filter(Boolean)
    .join('\n');
  const field = (label: string, value: string): Content[] => [
    { text: label, color: MUTED },
    { text: value },
  ];
  const fields: Content[][] = [
    field('Voucher no.', payment.number),
    field('Date', format.date(payment.date, { calendar: true })),
    field(received ? 'Received from' : 'Paid to', contact),
    field(
      'Payment method',
      payment.paymentMethod?.name ?? 'None: an advance brought in from before',
    ),
    field('Amount', format.money(amount)),
    field('In words', amountInWords(amount)),
    ...(used.gt(0) ? [field('Advance used', format.money(used))] : []),
    ...(left.gt(0) ? [field('Kept as advance', format.money(left))] : []),
    ...(payment.note ? [field('Note', payment.note)] : []),
  ];

  const content: Content[] = [];
  if (payment.status === PaymentStatus.VOIDED) {
    content.push({
      text: [
        'VOIDED',
        payment.voidedAt ? ` on ${format.dateTime(payment.voidedAt)}` : '',
        payment.voidedBy ? ` by ${payment.voidedBy.name}` : '',
        payment.voidReason ? `: ${payment.voidReason}` : '',
      ].join(''),
      color: '#c0392b',
      bold: true,
      fontSize: 12,
      margin: [0, 0, 0, 10],
    });
  }
  content.push({
    table: { widths: [110, '*'], body: fields },
    layout: 'noBorders',
    fontSize: 10,
  });
  if (payment.allocations.length > 0) {
    content.push(
      {
        text: received ? 'Documents paid' : 'Bills paid',
        bold: true,
        margin: [0, 16, 0, 4],
      },
      DocumentLayoutService.table(
        [
          { header: 'Document', weight: 3 },
          { header: 'Amount', weight: 2, align: 'right' },
        ],
        payment.allocations.map((a) => [
          a.documentNumber,
          format.money(a.amount),
        ]),
      ),
    );
  }
  const signature = (label: string, name?: string): Content => ({
    stack: [
      { text: name ?? ' ', alignment: 'center' },
      {
        canvas: [
          { type: 'line', x1: 0, y1: 2, x2: 150, y2: 2, lineWidth: 0.5 },
        ],
        alignment: 'center',
      },
      { text: label, color: MUTED, alignment: 'center', fontSize: 8 },
    ],
  });
  content.push({
    margin: [0, 48, 0, 0],
    columns: [
      signature(received ? 'Paid by' : 'Received by'),
      signature('Prepared by', payment.createdBy?.name),
      signature('Authorised by'),
    ],
  });
  return content;
}
