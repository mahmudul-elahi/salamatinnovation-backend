import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { Gender } from '@prisma/client';
import { z } from 'zod';
import { hasPermission } from '../../common/authorization/can-grant.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  type CellValue,
  type DecimalLike,
  ExcelService,
  type SheetColumn,
} from '../../infrastructure/documents/excel.service.js';
import { BranchScope } from '../branches/branch-scope.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
  type DocumentRequest,
} from '../documents/document-kind.js';
import { DocumentLayoutService } from '../documents/document-layout.service.js';
import {
  employeeInclude,
  type EmployeeRow,
  formatEmployeeCode,
} from './employee-row.js';
import { employeeListWhere } from './services/employees.service.js';

/** More than this is refused: narrow the filters. */
const MAX_ROWS = 20_000;

/** The employees list's filters (GET /employees), as document params. */
const params = z
  .object({
    search: z.string().trim().max(100).optional(),
    departmentId: z.uuid().optional(),
    designationId: z.uuid().optional(),
    roleId: z.uuid().optional(),
    statusId: z.uuid().optional(),
    workShiftId: z.uuid().optional(),
    isActive: z.boolean().optional(),
    gender: z.enum(Gender).optional(),
    deleted: z.boolean().optional(),
  })
  .strict();

type Params = z.infer<typeof params>;

/** What the worker needs: the filters, and the requester's reach. */
interface Prepared {
  filters: Params;
  branchId: string | null;
  accessible: 'all' | string[];
  showSalary: boolean;
}

/**
 * `employees.list`: the employees list as PDF, Excel or CSV, with the
 * filters of GET /employees, the branches the requester sees, and salaries
 * only for holders of salaries:read.
 */
@Injectable()
export class EmployeesListDocument
  implements DocumentKind<Params, Prepared>, OnModuleInit
{
  readonly kind = 'employees.list';
  readonly description =
    'Employees list with the filters of the employees screen';
  readonly formats = ['pdf', 'xlsx', 'csv'] as const;
  readonly permission = 'employees:read' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly prisma: PrismaService,
    private readonly excel: ExcelService,
    private readonly layout: DocumentLayoutService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  prepare({ params: filters, user, scope }: DocumentRequest<Params>): Prepared {
    return {
      filters,
      branchId: scope.branchId,
      accessible: scope.accessible === 'all' ? 'all' : [...scope.accessible],
      showSalary: hasPermission(user, 'salaries:read'),
    };
  }

  async generate({ params: job, format, progress }: DocumentContext<Prepared>) {
    const scope = new BranchScope(job.branchId, job.accessible);
    const where = employeeListWhere(scope, job.filters);
    const total = await this.prisma.employee.count({ where });
    if (total > MAX_ROWS) {
      throw new BadRequestException(
        `${total} employees match; at most ${MAX_ROWS} fit in one file. Narrow the filters.`,
      );
    }
    const rows = await this.prisma.employee.findMany({
      where,
      include: employeeInclude,
      orderBy: { user: { name: 'asc' } },
    });
    await progress(60);

    const formatter = await this.layout.formatter();
    const columns = this.columns(job.showSalary);
    const stamp = new Date().toISOString().slice(0, 10);
    const fileName = `employees-${stamp}`;
    if (format === 'xlsx') {
      return {
        fileName,
        buffer: await this.excel.xlsx([{ name: 'Employees', columns, rows }]),
      };
    }
    if (format === 'csv') {
      return {
        fileName,
        buffer: await this.excel.csv({ name: 'Employees', columns, rows }),
      };
    }
    const text = (value: CellValue, column: SheetColumn<EmployeeRow>) =>
      value === null || value === undefined
        ? ''
        : column.format === 'money'
          ? formatter.money(value as number | DecimalLike)
          : column.format === 'date'
            ? formatter.date(value as Date, { calendar: true })
            : String(value as string | number | boolean);
    const buffer = await this.layout.render({
      title: 'Employees',
      subtitle: `${rows.length} employee${rows.length === 1 ? '' : 's'}${job.filters.deleted ? ' (deleted)' : ''}`,
      branchId: job.branchId,
      page: 'A4_LANDSCAPE',
      content: DocumentLayoutService.table(
        columns.map((c) => ({
          header: c.header,
          weight: (c.width ?? 12) / 12,
          align: c.format === 'money' ? 'right' : 'left',
        })),
        rows.map((row) => columns.map((c) => text(c.value(row), c))),
        'A4_LANDSCAPE',
      ),
    });
    return { fileName, buffer };
  }

  private columns(showSalary: boolean): SheetColumn<EmployeeRow>[] {
    return [
      {
        header: 'Code',
        value: (r) => formatEmployeeCode(r.employeeNo),
        width: 11,
      },
      { header: 'Name', value: (r) => r.user.name, width: 24 },
      { header: 'Email', value: (r) => r.user.email, width: 34 },
      { header: 'Phone', value: (r) => r.user.phone, width: 18 },
      { header: 'Department', value: (r) => r.department.name, width: 16 },
      { header: 'Designation', value: (r) => r.designation.name, width: 16 },
      { header: 'Status', value: (r) => r.status.label, width: 13 },
      { header: 'Role', value: (r) => r.user.role?.name ?? null, width: 14 },
      {
        header: 'Branches',
        value: (r) =>
          r.user.branches
            .map((b) => b.branch.code)
            .sort()
            .join(', ') || null,
      },
      {
        header: 'Joining date',
        value: (r) => r.joiningDate,
        format: 'date',
        width: 13,
      },
      ...(showSalary
        ? [
            {
              header: 'Salary',
              value: (r: EmployeeRow) => r.salary,
              format: 'money' as const,
              width: 15,
            },
          ]
        : []),
      {
        header: 'Account',
        value: (r) => (r.user.isActive ? 'Active' : 'Inactive'),
      },
    ];
  }
}
