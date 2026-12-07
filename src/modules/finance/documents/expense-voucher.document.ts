import {
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { MoneyEntryKind } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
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
import { MoneyEntriesService } from '../services/money-entries.service.js';

const params = z.object({ expenseId: z.uuid() }).strict();

type Params = z.infer<typeof params>;

const MUTED = '#4f5867';

/** `expenses.voucher`: an expense's voucher (Laravel expenses/{id}/voucher). */
@Injectable()
export class ExpenseVoucherDocument
  implements DocumentKind<Params, Params>, OnModuleInit
{
  readonly kind = 'expenses.voucher';
  readonly description = 'Voucher of an expense';
  readonly formats = ['pdf'] as const;
  readonly permission = 'expenses:read' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly entries: MoneyEntriesService,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** Only expenses of the requester's branches. */
  async prepare({ params: request, scope }: DocumentRequest<Params>) {
    await this.entries.load(scope, MoneyEntryKind.EXPENSE, request.expenseId);
    return request;
  }

  async generate({
    params: request,
  }: DocumentContext<Params>): Promise<GeneratedDocument> {
    const row = await this.entries.row(
      MoneyEntryKind.EXPENSE,
      request.expenseId,
    );
    if (!row) throw new NotFoundException('Expense not found.');
    const format = await this.layout.formatter();
    const amount = new Decimal(row.amount.toString());
    const due = amount.minus(row.paidAmount.toString());
    const field = (label: string, value: string): Content[] => [
      { text: label, color: MUTED },
      { text: value },
    ];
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
    const content: Content[] = [
      {
        table: {
          widths: [110, '*'],
          body: [
            field('Voucher no.', row.number),
            field('Date', format.date(row.date, { calendar: true })),
            field('Title', row.title),
            field('Category', row.account.name),
            ...(row.contact ? [field('Supplier', row.contact.name)] : []),
            field('Payment method', row.paymentMethod?.name ?? 'Left due'),
            field('Amount', format.money(amount)),
            field('In words', amountInWords(amount)),
            ...(due.gt(0) ? [field('Still due', format.money(due))] : []),
            ...(row.note ? [field('Note', row.note)] : []),
          ],
        },
        layout: 'noBorders',
        fontSize: 10,
      },
      {
        margin: [0, 48, 0, 0],
        columns: [
          signature('Received by'),
          signature('Prepared by', row.createdBy?.name),
          signature('Authorised by'),
        ],
      },
    ];
    return {
      fileName: `voucher-${row.number}`,
      buffer: await this.layout.render({
        title: 'Expense voucher',
        subtitle: row.number,
        branchId: row.branchId,
        content,
      }),
    };
  }
}
