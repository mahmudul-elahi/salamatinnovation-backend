import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { hasPermission } from '../../common/authorization/can-grant.js';
import { fromCalendarDate } from '../../common/time/calendar-date.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  type ColumnFormat,
  ExcelService,
} from '../../infrastructure/documents/excel.service.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type DocumentRequest,
  type GeneratedDocument,
} from '../documents/document-kind.js';
import type { DocumentFormatter } from '../documents/document-formatter.js';
import { DocumentLayoutService } from '../documents/document-layout.service.js';
import type { ReportColumn, ReportInput } from './report-definition.js';
import {
  type ReportMode,
  type ReportRow,
  REPORTS,
  ReportsService,
  type ReportValue,
} from './reports.service.js';

const MAX_ROWS = { pdf: 5_000, xlsx: 50_000, csv: 50_000 };

const params = z
  .object({
    report: z.string(),
    /** As GET /reports/:key takes them. */
    filters: z
      .record(z.string(), z.union([z.string(), z.array(z.string())]))
      .default({}),
    /** Columns to include, besides those always printed; all by default. */
    columns: z.array(z.string()).optional(),
  })
  .strict();

type Params = z.infer<typeof params>;

interface Job {
  mode: ReportMode;
  report: string;
  input: ReportInput;
  columns: string[];
}

const EXCEL_FORMAT: Record<ReportColumn['type'], ColumnFormat> = {
  text: 'text',
  status: 'text',
  date: 'date',
  number: 'number',
  money: 'money',
};

/** `reports` and `statements`: any of them as PDF, Excel or CSV. */
@Injectable()
export class ReportDocuments implements OnModuleInit {
  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly reports: ReportsService,
    private readonly prisma: PrismaService,
    private readonly excel: ExcelService,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      this.kind(
        'report',
        'reports',
        'reports:export',
        'A report (GET /reports lists them)',
      ),
      this.kind(
        'statement',
        'statements',
        'statements:export',
        "A statement: today's records (GET /statements lists them)",
      ),
    );
  }

  private kind(
    mode: ReportMode,
    kind: string,
    permission: DocumentKind['permission'],
    description: string,
  ): DocumentKind<Params, Job> {
    return {
      kind,
      description,
      formats: ['pdf', 'xlsx', 'csv'],
      permission,
      params,
      prepare: (request) => this.prepare(mode, request),
      generate: (context) => this.generate(context),
    };
  }

  /** Branches, rights and the day are settled here, for the worker. */
  private async prepare(
    mode: ReportMode,
    { params: request, user, scope }: DocumentRequest<Params>,
  ): Promise<Job> {
    const report = this.reports.find(user, request.report, mode);
    if (
      report.exportPermission &&
      !hasPermission(user, report.exportPermission)
    ) {
      throw new ForbiddenException(
        `This file needs ${report.exportPermission}.`,
      );
    }
    const keys = report.columns.map((column) => column.key);
    const unknown = request.columns?.find((key) => !keys.includes(key));
    if (unknown !== undefined) {
      throw new BadRequestException(
        `params.columns must be among: ${keys.join(', ')}`,
      );
    }
    return {
      mode,
      report: report.key,
      input: await this.reports.input(report, mode, scope, request.filters),
      columns: report.columns
        .filter(
          ({ key, always }) =>
            always || !request.columns || request.columns.includes(key),
        )
        .map((column) => column.key),
    };
  }

  private async generate({
    params: { mode, report: key, input, columns: keys },
    format,
    progress,
  }: DocumentContext<Job>): Promise<GeneratedDocument> {
    const report = REPORTS.find((r) => r.key === key)!;
    const columns = report.columns.filter((c) => keys.includes(c.key));
    const { total, totals } = await this.reports.totals(report, input);
    if (total > MAX_ROWS[format]) {
      throw new BadRequestException(
        `${total} rows match; at most ${MAX_ROWS[format]} fit in one ${format.toUpperCase()} file. Narrow the filters${format === 'pdf' ? ' or choose Excel' : ''}.`,
      );
    }
    const rows = await this.reports.rows(report, input, {
      take: MAX_ROWS[format],
    });
    await progress(40);

    const { from, to } = input.filters;
    const title =
      mode === 'statement'
        ? `${report.title} statement`
        : `${report.title} report`;
    const fileName = [
      `${report.key}-${mode}`,
      ...(from || to
        ? [...new Set([from ?? 'start', to ?? 'today'])]
        : [new Date().toISOString().slice(0, 10)]),
    ].join('-');
    // The total line takes the first column that has no sum for its label.
    const label = columns.find((column) => !(column.key in totals))?.key;
    const totalRow: ReportRow = {
      ...totals,
      ...(label && { [label]: 'Total' }),
    };

    if (format !== 'pdf') {
      const sheet = {
        name: report.title,
        columns: columns.map((column) => ({
          header: column.label,
          format: EXCEL_FORMAT[column.type],
          width: Math.max(12, Math.round((column.weight ?? 1) * 12)),
          value: (row: ReportRow) =>
            row === totalRow && column.key === label
              ? 'Total'
              : excelValue(column, row[column.key]),
        })),
        rows: Object.keys(totals).length ? [...rows, totalRow] : rows,
      };
      return {
        fileName,
        buffer: await (format === 'xlsx'
          ? this.excel.xlsx([sheet])
          : this.excel.csv(sheet)),
      };
    }

    const formatter = await this.layout.formatter();
    const branches = input.branches.all
      ? 'All branches'
      : (
          await this.prisma.branch.findMany({
            where: { id: { in: input.branches.ids } },
            select: { name: true },
            orderBy: { name: 'asc' },
          })
        )
          .map((branch) => branch.name)
          .join(', ');
    const day = (value: string) =>
      formatter.date(fromCalendarDate(value), { calendar: true });
    const period =
      from && from === to
        ? day(from)
        : from || to
          ? `${from ? day(from) : 'Start'} to ${to ? day(to) : 'today'}`
          : report.filters.includes('from')
            ? 'All dates'
            : null;
    const page = columns.length > 7 ? 'A4_LANDSCAPE' : 'A4';
    const print = (row: ReportRow) =>
      columns.map((column) =>
        row === totalRow && column.key === label
          ? 'Total'
          : pdfText(formatter, column, row[column.key] ?? null),
      );
    const only = !input.branches.all && input.branches.ids.length === 1;
    return {
      fileName,
      buffer: await this.layout.render({
        title,
        subtitle: period ?? undefined,
        branchId: only && !input.branches.all ? input.branches.ids[0] : null,
        page,
        content: [
          {
            text: `${branches || 'No branch'} · ${total} ${total === 1 ? 'row' : 'rows'}`,
            color: '#4f5867',
            margin: [0, 0, 0, 8],
          },
          DocumentLayoutService.table(
            columns.map((column) => ({
              header: column.label,
              weight: column.weight,
              align:
                column.type === 'money' || column.type === 'number'
                  ? 'right'
                  : 'left',
            })),
            [...rows, ...(Object.keys(totals).length ? [totalRow] : [])].map(
              print,
            ),
            page,
            { boldLast: Object.keys(totals).length > 0 },
          ),
        ],
      }),
    };
  }
}

function excelValue(column: ReportColumn, value: ReportValue | undefined) {
  if (value === null || value === undefined) return null;
  if (column.type === 'money') return new Decimal(value);
  if (column.type === 'date') return fromCalendarDate(value as string);
  return column.type === 'status' ? inWords(value as string) : value;
}

function pdfText(
  formatter: DocumentFormatter,
  column: ReportColumn,
  value: ReportValue,
): string {
  if (value === null) return '';
  switch (column.type) {
    case 'money':
      return formatter.number(value, 2);
    case 'date':
      return formatter.date(fromCalendarDate(value as string), {
        calendar: true,
      });
    case 'status':
      return inWords(value as string);
    default:
      return String(value);
  }
}

/** "PARTIALLY_PAID" as "Partially paid". */
function inWords(value: string): string {
  const words = value.toLowerCase().replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
