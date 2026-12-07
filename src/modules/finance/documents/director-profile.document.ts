import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { fromCalendarDate } from '../../../common/time/calendar-date.js';
import type { Content } from '../../../infrastructure/documents/pdf.service.js';
import {
  AccountingSupport,
  type BranchFilter,
} from '../../accounting/services/accounting-support.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type DocumentRequest,
  type GeneratedDocument,
} from '../../documents/document-kind.js';
import { DocumentLayoutService } from '../../documents/document-layout.service.js';
import type { DirectorMovementDto } from '../dto/director.dto.js';
import { DirectorsService, totalsOf } from '../services/directors.service.js';

const params = z
  .object({ directorId: z.uuid(), branchId: z.uuid().optional() })
  .strict();

type Params = z.infer<typeof params>;

interface Job {
  directorId: string;
  branches: BranchFilter;
}

/**
 * `director.profile`: a director's details, totals, balance per branch and
 * every deposit and withdrawal, overall or for one branch (Laravel
 * profile-pdf and shop-balances/{tenant}/profile-pdf).
 */
@Injectable()
export class DirectorProfileDocument
  implements DocumentKind<Params, Job>, OnModuleInit
{
  readonly kind = 'director.profile';
  readonly description =
    "A director's balance per branch, deposits and withdrawals (branchId for one branch)";
  readonly formats = ['pdf'] as const;
  readonly permission = 'directors:export' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly directors: DirectorsService,
    private readonly accounting: AccountingSupport,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** The requester's branches are fixed here, for the worker. */
  async prepare({ params: request, scope }: DocumentRequest<Params>) {
    await this.directors.load(request.directorId);
    return {
      directorId: request.directorId,
      branches: this.accounting.branches(scope, request.branchId),
    };
  }

  async generate({
    params: job,
    progress,
  }: DocumentContext<Job>): Promise<GeneratedDocument> {
    const { directorId, branches } = job;
    const director = await this.directors.load(directorId);
    const [balances, deposits, withdrawals] = await Promise.all([
      this.directors.balancesIn(directorId, branches),
      this.directors.movementRows(
        { kind: 'DIRECTOR_DEPOSIT', directorId, branches },
        null,
      ),
      this.directors.movementRows(
        { kind: 'DIRECTOR_WITHDRAWAL', directorId, branches },
        null,
      ),
    ]);
    await progress(50);
    const totals = totalsOf(
      balances.map((b) => ({
        deposit: b.totalDeposit,
        withdraw: b.totalWithdraw,
      })),
    );
    const format = await this.layout.formatter();
    const heading = (text: string): Content => ({
      text,
      bold: true,
      margin: [0, 14, 0, 4],
    });
    const movements = (rows: DirectorMovementDto[], none: string): Content =>
      rows.length === 0
        ? { text: none, fontSize: 9 }
        : DocumentLayoutService.table(
            [
              { header: 'Date', weight: 1.2 },
              { header: 'Number', weight: 1.3 },
              { header: 'Title', weight: 3.5 },
              { header: 'Branch', weight: 2 },
              { header: 'Amount', weight: 1.5, align: 'right' },
            ],
            rows.map((r) => [
              format.date(fromCalendarDate(r.date), { calendar: true }),
              r.number,
              r.title,
              r.branch.name,
              format.money(r.amount),
            ]),
          );
    const content: Content[] = [
      {
        text: [
          { text: director.name, bold: true, fontSize: 12 },
          ...[director.title, director.phone, director.email]
            .filter(Boolean)
            .map((line) => `\n${line}`),
        ],
      },
      {
        margin: [0, 12, 0, 0],
        columns: [
          `Total deposit\n${format.money(totals.totalDeposit)}`,
          `Total withdraw\n${format.money(totals.totalWithdraw)}`,
          {
            text: `Total balance\n${format.money(totals.balance)}`,
            bold: true,
          },
        ],
      },
      heading('Branch balances'),
      DocumentLayoutService.table(
        [
          { header: 'Branch', weight: 2 },
          { header: 'Deposit', align: 'right' },
          { header: 'Withdraw', align: 'right' },
          { header: 'Balance', align: 'right' },
        ],
        balances.map((b) => [
          b.branch.name,
          format.money(b.totalDeposit),
          format.money(b.totalWithdraw),
          format.money(b.balance),
        ]),
      ),
      heading('Deposits'),
      movements(deposits, 'No deposits.'),
      heading('Withdrawals'),
      movements(withdrawals, 'No withdrawals.'),
    ];
    const one =
      !branches.all && branches.ids.length === 1 ? branches.ids[0] : null;
    return {
      fileName: `director-${director.name.replace(/[^\p{L}\p{N}]+/gu, '-')}`,
      buffer: await this.layout.render({
        title: 'Director profile',
        subtitle: one ? balances[0]?.branch.name : undefined,
        branchId: one,
        content,
      }),
    };
  }
}
