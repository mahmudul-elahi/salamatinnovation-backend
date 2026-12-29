import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { fromCalendarDate } from '../../common/time/calendar-date.js';
import type { Content } from '../../infrastructure/documents/pdf.service.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type DocumentRequest,
  type GeneratedDocument,
} from '../documents/document-kind.js';
import { DocumentLayoutService } from '../documents/document-layout.service.js';
import { NOTES } from './cash-notes.js';
import { DayClosingsService } from './day-closings.service.js';

const params = z
  .object({ date: z.iso.date(), branchId: z.uuid().optional() })
  .strict();

type Params = z.infer<typeof params>;
interface Job {
  branchIds: string[];
  date: string;
}

const MUTED = '#4f5867';
const STATUS = {
  OPEN: 'Open: not counted or reopened',
  SUBMITTED: 'Submitted, waiting for approval',
  LOCKED: 'Locked',
};

/** `day-closings.z-report`: a day on paper, to sign: a branch's, or all of them added up. */
@Injectable()
export class ZReportDocument
  implements DocumentKind<Params, Job>, OnModuleInit
{
  readonly kind = 'day-closings.z-report';
  readonly description = 'Closing report of a day';
  readonly formats = ['pdf'] as const;
  readonly permission = 'closing:export' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly closings: DayClosingsService,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async prepare({ params: request, scope }: DocumentRequest<Params>) {
    const { branchIds } = await this.closings.readTarget(
      scope,
      request.branchId,
      request.date,
    );
    return { branchIds, date: request.date };
  }

  async generate({
    params: { branchIds, date },
  }: DocumentContext<Job>): Promise<GeneratedDocument> {
    const day = await this.closings.read(branchIds, fromCalendarDate(date));
    const format = await this.layout.formatter();
    const amount = (value: string | null) =>
      value === null ? '-' : format.number(value, 2);
    const heading = (text: string): Content => ({
      text,
      bold: true,
      margin: [0, 14, 0, 4],
    });
    const right = (header: string) => ({ header, align: 'right' as const });
    const signature = (label: string, name?: string): Content => ({
      stack: [
        { text: name ?? ' ', alignment: 'center' },
        {
          canvas: [
            { type: 'line', x1: 0, y1: 2, x2: 170, y2: 2, lineWidth: 0.5 },
          ],
          alignment: 'center',
        },
        { text: label, color: MUTED, alignment: 'center', fontSize: 8 },
      ],
    });
    const { documents: d, cashNotes } = day;
    const content: Content[] = [
      {
        text: `${day.branch?.name ?? `All branches (${day.branches.length})`} · ${STATUS[day.status]}${day.changedSinceCount ? ' · Money moved after the count' : ''}`,
        color: MUTED,
      },
      heading('Payment methods'),
      DocumentLayoutService.table(
        [
          { header: 'Payment method', weight: 1.6 },
          ...['Opening', 'In', 'Out', 'Expected', 'Counted', 'Difference'].map(
            right,
          ),
        ],
        day.methods.map((m) => [
          m.paymentMethod.name,
          ...[
            m.opening,
            m.moneyIn,
            m.moneyOut,
            m.expected,
            m.counted,
            m.difference,
          ].map(amount),
        ]),
      ),
      heading('Money in and out'),
      DocumentLayoutService.table(
        [{ header: 'From or for', weight: 3 }, right('In'), right('Out')],
        day.flows.map((f) => [f.label, amount(f.moneyIn), amount(f.moneyOut)]),
      ),
      heading('Documents of the day'),
      DocumentLayoutService.table(
        [{ header: 'Kind', weight: 3 }, right('Number'), right('Total')],
        (
          [
            ['Sales', d.sales],
            ['Sale returns', d.saleReturns],
            ['Purchases', d.purchases],
            ['Purchase returns', d.purchaseReturns],
            ['Expenses', d.expenses],
            ['Other income', d.incomes],
            ['Director deposits', d.deposits],
            ['Director withdrawals', d.withdrawals],
          ] as const
        ).map(([label, { count, total }]) => [
          label,
          String(count),
          amount(total),
        ]),
      ),
      ...(cashNotes
        ? [
            heading('Cash counted'),
            DocumentLayoutService.table(
              [{ header: 'Note', weight: 3 }, right('Pieces'), right('Amount')],
              NOTES.filter((note) => cashNotes[note]).map((note) => [
                String(note),
                String(cashNotes[note]),
                amount(String(note * cashNotes[note])),
              ]),
            ),
          ]
        : []),
      ...(day.note ? [heading('Note'), { text: day.note }] : []),
      {
        unbreakable: true,
        margin: [0, 48, 0, 0],
        columns: [
          signature('Prepared by', day.preparedBy?.name),
          signature('Approved by', day.approvedBy?.name),
        ],
      },
    ];
    return {
      fileName: `z-report-${day.branch?.code ?? 'all'}-${date}`,
      buffer: await this.layout.render({
        title: 'Closing report',
        subtitle: format.date(fromCalendarDate(date), { calendar: true }),
        branchId: day.branch?.id,
        content,
      }),
    };
  }
}
