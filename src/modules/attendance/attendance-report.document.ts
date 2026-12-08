import { Injectable, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import {
  ExcelService,
  type SheetColumn,
} from '../../infrastructure/documents/excel.service.js';
import type { Content } from '../../infrastructure/documents/pdf.service.js';
import { BranchScope } from '../branches/branch-scope.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type DocumentRequest,
  type GeneratedDocument,
} from '../documents/document-kind.js';
import { DocumentLayoutService } from '../documents/document-layout.service.js';
import {
  type AttendanceReportDto,
  MONTH,
  type ReportEmployeeDto,
} from './dto/attendance-report.dto.js';
import { AttendanceReportService } from './services/attendance-report.service.js';

/** As GET /attendance/report takes them. */
const params = z
  .object({
    month: z.string().regex(MONTH, 'must be YYYY-MM').optional(),
    departmentId: z.uuid().optional(),
    search: z.string().trim().max(100).optional(),
  })
  .strict();

type Params = z.infer<typeof params>;

interface Job {
  filters: Params;
  branchId: string | null;
  accessible: 'all' | string[];
}

const hours = (seconds: number) => Math.round(seconds / 36) / 100;

const TOTALS: { header: string; value: (e: ReportEmployeeDto) => number }[] = [
  { header: 'Present', value: (e) => e.totals.present },
  { header: 'Late', value: (e) => e.totals.late },
  { header: 'Absent', value: (e) => e.totals.absent },
  { header: 'Leave', value: (e) => e.totals.leave },
  { header: 'Hours', value: (e) => hours(e.totals.workedSeconds) },
  { header: 'Overtime', value: (e) => hours(e.totals.overtimeSeconds) },
];

/** `attendance.report`: the monthly matrix as PDF, Excel or CSV. */
@Injectable()
export class AttendanceReportDocument
  implements DocumentKind<Params, Job>, OnModuleInit
{
  readonly kind = 'attendance.report';
  readonly description = 'Monthly attendance report';
  readonly formats = ['pdf', 'xlsx', 'csv'] as const;
  readonly permission = 'attendance:export' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly reports: AttendanceReportService,
    private readonly excel: ExcelService,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  prepare({ params: filters, scope }: DocumentRequest<Params>): Job {
    return {
      filters,
      branchId: scope.branchId,
      accessible: scope.accessible === 'all' ? 'all' : [...scope.accessible],
    };
  }

  async generate({
    params: job,
    format,
    progress,
  }: DocumentContext<Job>): Promise<GeneratedDocument> {
    const report = await this.reports.report(
      new BranchScope(job.branchId, job.accessible),
      job.filters,
    );
    await progress(50);
    const fileName = `attendance-${report.month}`;
    if (format !== 'pdf') {
      const columns: SheetColumn<ReportEmployeeDto>[] = [
        { header: 'Code', value: (e) => e.code, width: 11 },
        { header: 'Name', value: (e) => e.name, width: 24 },
        { header: 'Department', value: (e) => e.department, width: 18 },
        ...report.days.map(({ date, weekday }, i) => ({
          header: `${date.slice(8)} ${weekday}`,
          value: (e: ReportEmployeeDto) => e.days[i].code,
          width: 8,
        })),
        ...TOTALS.map((total) => ({
          ...total,
          format: 'number' as const,
          width: 10,
        })),
      ];
      const sheet = { name: 'Attendance', columns, rows: report.employees };
      return {
        fileName,
        buffer: await (format === 'xlsx'
          ? this.excel.xlsx([sheet])
          : this.excel.csv(sheet)),
      };
    }
    return {
      fileName,
      buffer: await this.layout.render({
        title: 'Attendance report',
        subtitle: new Date(`${report.month}-01T00:00:00Z`).toLocaleDateString(
          'en-US',
          { month: 'long', year: 'numeric', timeZone: 'UTC' },
        ),
        branchId: job.branchId,
        page: 'A4_LANDSCAPE',
        content: [
          {
            text: `${report.summary.employees} employees. P present, L late, A absent, LV leave, H holiday, - day off.`,
            color: '#4f5867',
            margin: [0, 0, 0, 8],
          },
          matrix(report),
        ],
      }),
    };
  }
}

/** 38 narrow columns: too tight for the shared table's padding. */
function matrix({ days, employees }: AttendanceReportDto): Content {
  const center = (text: string, more = {}) => ({
    text,
    alignment: 'center' as const,
    ...more,
  });
  const head = { bold: true, fillColor: '#eff2f6' };
  return {
    fontSize: 6.5,
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths: ['*', ...days.map(() => 13), 27, 18, 26, 22, 26, 36],
      body: [
        [
          { text: 'Employee', ...head },
          ...days.map((d) =>
            center(
              `${d.weekday.slice(0, 2)}\n${Number(d.date.slice(8))}`,
              head,
            ),
          ),
          ...TOTALS.map((total) => center(total.header, head)),
        ],
        ...employees.map((e) => [
          { text: `${e.name}\n${e.code}` },
          ...e.days.map(({ code }) =>
            center(code === 'OFF' ? '-' : (code ?? ''), {
              ...(code === 'A' && { color: '#b42318', bold: true }),
              ...(code === 'L' && { color: '#b54708', bold: true }),
            }),
          ),
          ...TOTALS.map((total) => center(String(total.value(e)))),
        ]),
        [
          { text: 'Present', bold: true },
          ...days.map((d) => center(d.present ? String(d.present) : '')),
          ...TOTALS.map(() => ({ text: '' })),
        ],
      ],
    },
    layout: {
      hLineWidth: () => 0.5,
      vLineWidth: () => 0,
      hLineColor: () => '#d9dde3',
      paddingLeft: () => 1,
      paddingRight: () => 1,
      paddingTop: () => 3,
      paddingBottom: () => 3,
    },
  };
}
