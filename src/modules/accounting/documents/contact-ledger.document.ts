import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { fromCalendarDate } from '../../../common/time/calendar-date.js';
import {
  ExcelService,
  type SheetColumn,
} from '../../../infrastructure/documents/excel.service.js';
import type { Content } from '../../../infrastructure/documents/pdf.service.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type DocumentRequest,
  type GeneratedDocument,
} from '../../documents/document-kind.js';
import { DocumentLayoutService } from '../../documents/document-layout.service.js';
import {
  AccountingSupport,
  type BranchFilter,
} from '../services/accounting-support.js';
import { LedgersService } from '../services/ledgers.service.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const params = z
  .object({
    contactId: z.uuid(),
    from: z.string().regex(DAY, 'from must be YYYY-MM-DD').optional(),
    to: z.string().regex(DAY, 'to must be YYYY-MM-DD').optional(),
    branchId: z.uuid().optional(),
  })
  .strict();

type Params = z.infer<typeof params>;

interface Job {
  contactId: string;
  from: string | null;
  to: string | null;
  branches: BranchFilter;
}

interface Row {
  date: string | null;
  type: string;
  reference: string;
  memo: string;
  debit: Decimal | null;
  credit: Decimal | null;
  balance: Decimal;
}

/**
 * `ledgers.contact`: a customer's or supplier's ledger as PDF or Excel
 * (Laravel customer- and supplier-ledger-reports-download): opening
 * balance, every entry with its running balance, totals and closing.
 */
@Injectable()
export class ContactLedgerDocument
  implements DocumentKind<Params, Job>, OnModuleInit
{
  readonly kind = 'ledgers.contact';
  readonly description =
    'Ledger of a customer or supplier with opening, running and closing balance';
  readonly formats = ['pdf', 'xlsx'] as const;
  readonly permission = 'ledgers:export' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly ledgers: LedgersService,
    private readonly support: AccountingSupport,
    private readonly excel: ExcelService,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** The requester's branches are fixed here, for the worker. */
  async prepare({ params: request, scope }: DocumentRequest<Params>) {
    await this.ledgers.contactRef(request.contactId);
    AccountingSupport.period(request);
    return {
      contactId: request.contactId,
      from: request.from ?? null,
      to: request.to ?? null,
      branches: this.support.branches(scope, request.branchId),
    };
  }

  async generate({
    params: job,
    format,
    progress,
  }: DocumentContext<Job>): Promise<GeneratedDocument> {
    const contact = await this.ledgers.contactRef(job.contactId);
    const filter = {
      contactId: job.contactId,
      branches: job.branches,
      from: job.from ? fromCalendarDate(job.from) : null,
      to: job.to ? fromCalendarDate(job.to) : null,
    };
    const page = await this.ledgers.ledgerPage(filter, null);
    await progress(50);
    const closing = page.opening.plus(page.debit).minus(page.credit);
    const rows: Row[] = [
      {
        date: job.from,
        type: 'Opening balance',
        reference: '',
        memo: '',
        debit: null,
        credit: null,
        balance: page.opening,
      },
      ...page.rows.map((r) => ({
        date: r.date,
        type: r.typeLabel,
        reference: r.reference ?? r.entryNumber,
        memo: r.memo ?? '',
        debit: new Decimal(r.debit),
        credit: new Decimal(r.credit),
        balance: new Decimal(r.balance),
      })),
    ];
    const period = [job.from, job.to].some(Boolean)
      ? `${job.from ?? 'start'} to ${job.to ?? 'today'}`
      : 'All dates';
    const fileName = `ledger-${contact.phone.replace(/\D/g, '')}-${new Date().toISOString().slice(0, 10)}`;

    if (format === 'xlsx') {
      const columns: SheetColumn<Row>[] = [
        {
          header: 'Date',
          value: (r) => (r.date ? fromCalendarDate(r.date) : null),
          format: 'date',
          width: 12,
        },
        { header: 'Type', value: (r) => r.type, width: 20 },
        { header: 'Reference', value: (r) => r.reference, width: 16 },
        { header: 'Details', value: (r) => r.memo, width: 40 },
        { header: 'Debit', value: (r) => r.debit, format: 'money', width: 14 },
        {
          header: 'Credit',
          value: (r) => r.credit,
          format: 'money',
          width: 14,
        },
        {
          header: 'Balance',
          value: (r) => r.balance,
          format: 'money',
          width: 14,
        },
      ];
      const totalRow: Row = {
        date: null,
        type: 'Total',
        reference: '',
        memo: '',
        debit: page.debit,
        credit: page.credit,
        balance: closing,
      };
      return {
        fileName,
        buffer: await this.excel.xlsx([
          { name: 'Ledger', columns, rows: [...rows, totalRow] },
        ]),
      };
    }

    const formatter = await this.layout.formatter();
    const money = (value: Decimal | null) =>
      value === null || value.isZero() ? '' : formatter.number(value, 2);
    const content: Content[] = [
      {
        text: [
          { text: contact.name, bold: true },
          contact.businessName ? `\n${contact.businessName}` : '',
          `\n${contact.phone}`,
        ],
        margin: [0, 0, 0, 8],
      },
      DocumentLayoutService.table(
        [
          { header: 'Date', weight: 1.1 },
          { header: 'Type', weight: 1.5 },
          { header: 'Reference', weight: 1.3 },
          { header: 'Details', weight: 3 },
          { header: 'Debit', weight: 1.2, align: 'right' },
          { header: 'Credit', weight: 1.2, align: 'right' },
          { header: 'Balance', weight: 1.3, align: 'right' },
        ],
        [
          ...rows.map((r) => [
            r.date
              ? formatter.date(fromCalendarDate(r.date), { calendar: true })
              : '',
            r.type,
            r.reference,
            r.memo,
            money(r.debit),
            money(r.credit),
            formatter.number(r.balance, 2),
          ]),
          [
            '',
            'Total',
            '',
            '',
            formatter.number(page.debit, 2),
            formatter.number(page.credit, 2),
            formatter.number(closing, 2),
          ],
        ],
        'A4_LANDSCAPE',
      ),
      {
        text: `Closing balance: ${formatter.money(closing.abs())} ${
          closing.gt(0) ? '(they owe us)' : closing.lt(0) ? '(we owe them)' : ''
        }`,
        bold: true,
        margin: [0, 10, 0, 0],
      },
    ];
    return {
      fileName,
      buffer: await this.layout.render({
        title: 'Ledger',
        subtitle: period,
        branchId:
          !job.branches.all && job.branches.ids.length === 1
            ? job.branches.ids[0]
            : null,
        page: 'A4_LANDSCAPE',
        content,
      }),
    };
  }
}
