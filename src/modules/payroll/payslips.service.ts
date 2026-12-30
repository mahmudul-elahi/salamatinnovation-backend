import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AuditAction,
  PayrunStatus,
  PayslipItemType,
  Prisma,
  SystemAccount,
} from '@prisma/client';
import type { Queue } from 'bullmq';
import { Decimal } from 'decimal.js';
import { hasPermission } from '../../common/authorization/can-grant.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import { MailTransportService } from '../../infrastructure/mail/mail-transport.service.js';
import { MailService } from '../../infrastructure/mail/mail.service.js';
import {
  branchRefSelect,
  paymentMethodRefSelect,
} from '../accounting/dto/common.dto.js';
import { JournalSource } from '../accounting/ledger/journal-sources.js';
import { credit, debit } from '../accounting/ledger/posting-rules.js';
import { PostingService } from '../accounting/ledger/posting.service.js';
import { AccountingSupport } from '../accounting/services/accounting-support.js';
import {
  employeeName,
  employeeRef,
  employeeRefSelect,
} from '../attendance/services/attendance-support.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import type { GeneratedDocument } from '../documents/document-kind.js';
import { EmailTemplatesService } from '../email-templates/email-templates.service.js';
import { searchFilter } from '../employees/services/employees.service.js';
import { FinanceSupport } from '../finance/services/finance-support.js';
import { netOf } from './payroll-calculator.js';
import {
  PAYSLIP_MAIL_QUEUE,
  type PayslipMailJob,
} from './payroll.constants.js';
import type {
  OwnPayslipQueryDto,
  PayPayslipsDto,
  PayslipDto,
  PayslipLineInputDto,
  PayslipQueryDto,
  PayslipStatus,
  PayWorkDto,
  PickPayslipsDto,
  SalaryPaymentDto,
} from './payroll.dto.js';
import { periodName } from './payroll-period.js';
import { PayrunsService, perBranch } from './payruns.service.js';
import { PAYSLIP_EMAIL } from './payslip.mail.js';
import { PayslipPdfService } from './payslip-pdf.service.js';

type Tx = Prisma.TransactionClient;

const include = {
  payrun: { select: { id: true, name: true, basis: true, status: true } },
  employee: { select: employeeRefSelect },
  branch: { select: branchRefSelect },
  items: { orderBy: { sortOrder: 'asc' } },
  payment: {
    select: {
      id: true,
      date: true,
      paymentMethod: { select: paymentMethodRefSelect },
    },
  },
} satisfies Prisma.PayslipInclude;
type Row = Prisma.PayslipGetPayload<{ include: typeof include }>;

const paymentInclude = {
  branch: { select: branchRefSelect },
  paymentMethod: { select: paymentMethodRefSelect },
  _count: { select: { payslips: true } },
} satisfies Prisma.SalaryPaymentInclude;
type PaymentRow = Prisma.SalaryPaymentGetPayload<{
  include: typeof paymentInclude;
}>;

const APPROVED = { status: PayrunStatus.APPROVED };

const STATUS: Record<PayslipStatus, Prisma.PayslipWhereInput> = {
  DRAFT: { payrun: { status: PayrunStatus.DRAFT } },
  // One with nothing to pay is as good as paid.
  APPROVED: { payrun: APPROVED, paymentId: null, netSalary: { gt: 0 } },
  PAID: {
    payrun: APPROVED,
    OR: [{ paymentId: { not: null } }, { netSalary: 0 }],
  },
};

const accessible = (scope: BranchScope): Prisma.PayslipWhereInput =>
  scope.accessible === 'all' ? {} : { branchId: { in: [...scope.accessible] } };

@Injectable()
export class PayslipsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly payruns: PayrunsService,
    private readonly posting: PostingService,
    private readonly accounting: AccountingSupport,
    private readonly finance: FinanceSupport,
    private readonly pdf: PayslipPdfService,
    private readonly mail: MailService,
    private readonly transport: MailTransportService,
    private readonly templates: EmailTemplatesService,
    @InjectQueue(PAYSLIP_MAIL_QUEUE)
    private readonly queue: Queue<PayslipMailJob>,
  ) {}

  list(scope: BranchScope, query: PayslipQueryDto) {
    return this.page(
      {
        AND: [
          scope.where(),
          query.status ? STATUS[query.status] : {},
          { employee: searchFilter(query.search) },
        ],
        payrunId: query.payrunId,
        employeeId: query.employeeId,
      },
      query,
    );
  }

  /** Their own, once approved. */
  listOwn(actor: AuthenticatedUser, query: OwnPayslipQueryDto) {
    return this.page({ employeeId: actor.id, payrun: APPROVED }, query);
  }

  async findById(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<PayslipDto> {
    const row = await this.prisma.payslip.findUnique({
      where: { id },
      include,
    });
    const own =
      row?.employeeId === actor.id &&
      row.payrun.status === PayrunStatus.APPROVED;
    const managed =
      row &&
      hasPermission(actor, 'payroll:read') &&
      scope.canAccess(row.branchId);
    if (!row || !(own || managed)) {
      throw new NotFoundException('Payslip not found.');
    }
    return toDto(row);
  }

  async download(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<GeneratedDocument> {
    return this.pdf.render(await this.findById(actor, scope, id));
  }

  /** Bonuses and deductions by hand, on a draft; not your own. */
  async setLines(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    lines: PayslipLineInputDto[],
  ): Promise<PayslipDto> {
    const { payrun, employee } = await this.findById(actor, scope, id);
    if (employee.id === actor.id) {
      throw new ForbiddenException(
        'This has to be done by someone else for you.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const { status } = await this.payruns.lock(tx, scope, payrun.id);
      if (status !== PayrunStatus.DRAFT) {
        throw new ConflictException(
          'The payrun is approved. Reopen it to change its payslips.',
        );
      }
      const before = await tx.payslip.findUniqueOrThrow({
        where: { id },
        include,
      });
      const kept = before.items.filter((item) => !item.isManual);
      await tx.payslipItem.deleteMany({
        where: { payslipId: id, isManual: true },
      });
      await tx.payslipItem.createMany({
        data: lines.map((line, index) => ({
          payslipId: id,
          type: line.type,
          label: line.label,
          amount: line.amount,
          isManual: true,
          sortOrder: kept.length + index,
        })),
      });
      const net = netOf([
        ...kept.map(({ type, amount }) => ({ type, amount: String(amount) })),
        ...lines,
      ]);
      const saved = await tx.payslip.update({
        where: { id },
        data: { netSalary: net.toFixed(2) },
        include,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Payslip,
          entityId: id,
          entityLabel: `${employeeName(saved.employee)} ${toCalendarDate(saved.periodEnd)}`,
          action: AuditAction.UPDATED,
          before: snapshot(before),
          after: snapshot(saved),
          sensitive: { lines: 'payroll:read', netSalary: 'payroll:read' },
        },
        tx,
      );
      return toDto(saved);
    });
  }

  /** Emails approved payslips: a payrun's unsent ones, or those named. */
  async send(
    scope: BranchScope,
    dto: PickPayslipsDto,
  ): Promise<{ queued: number }> {
    const where = this.pick(dto);
    if (!(await this.mail.isConfigured())) {
      throw new ServiceUnavailableException('Email is not set up.');
    }
    const rows = await this.prisma.payslip.findMany({
      where: {
        AND: [accessible(scope), where],
        ...(dto.payslipIds ? {} : { sentAt: null }),
      },
      select: { id: true, payrun: { select: { status: true } } },
    });
    assertApproved(rows, dto);
    // Asking twice while one is waiting sends one.
    await this.queue.addBulk(
      rows.map(({ id }) => ({
        name: 'send',
        data: { payslipId: id },
        opts: {
          jobId: id,
          attempts: 5,
          backoff: { type: 'exponential', delay: 10_000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      })),
    );
    return { queued: rows.length };
  }

  /** In the worker: the PDF is made here, so no salary sits in the queue. */
  async deliver(id: string): Promise<void> {
    const row = await this.prisma.payslip.findFirst({
      where: {
        id,
        payrun: APPROVED,
        employee: { user: { deletedAt: null } },
      },
      include: {
        ...include,
        employee: {
          select: {
            ...employeeRefSelect,
            user: { select: { name: true, email: true } },
          },
        },
      },
    });
    if (!row) return;
    const slip = toDto(row);
    const { buffer, fileName } = await this.pdf.render(slip);
    const { name, email } = row.employee.user;
    const mail = await this.templates.render(PAYSLIP_EMAIL, {
      name,
      period: periodName(slip),
    });
    await this.transport.send(email, mail, [
      { filename: `${fileName}.pdf`, content: buffer },
    ]);
    await this.prisma.payslip.updateMany({
      where: { id, payrun: APPROVED },
      data: { sentAt: new Date() },
    });
  }

  /** Dr Salaries payable, Cr the money: one entry per branch. */
  async pay(
    actor: AuthenticatedUser,
    scope: BranchScope,
    dto: PayPayslipsDto,
  ): Promise<SalaryPaymentDto[]> {
    const where: Prisma.PayslipWhereInput = {
      AND: [accessible(scope), this.pick(dto)],
      ...(dto.payslipIds ? {} : { paymentId: null }),
    };
    const date = await this.accounting.documentDate(dto.date);
    return this.prisma.$transaction(async (tx) => {
      const payruns = await tx.payslip.findMany({
        where,
        distinct: ['payrunId'],
        select: { payrunId: true },
        orderBy: { payrunId: 'asc' },
      });
      // Held against paying twice, and against reopening meanwhile.
      for (const { payrunId } of payruns) {
        await tx.$queryRaw`SELECT id FROM payruns WHERE id = ${payrunId} FOR UPDATE`;
      }
      const slips = await tx.payslip.findMany({
        where,
        select: {
          id: true,
          branchId: true,
          netSalary: true,
          paymentId: true,
          payrun: { select: { name: true, status: true } },
        },
      });
      assertApproved(slips, dto);
      if (slips.some((slip) => slip.paymentId)) {
        throw new ConflictException('Some of these payslips are already paid.');
      }
      const names = [...new Set(slips.map((slip) => slip.payrun.name))];
      const memo = names.join(', ').slice(0, 1000);
      const saved: PaymentRow[] = [];
      for (const [branchId, amount] of perBranch(slips)) {
        if (amount.isZero()) continue;
        const method = await this.finance.method(dto.paymentMethodId, branchId);
        const entry = await this.posting.post(tx, {
          branchId,
          date,
          sourceType: JournalSource.SalaryPayment,
          memo,
          userId: actor.id,
          lines: [
            debit({ system: SystemAccount.SALARIES_PAYABLE }, amount),
            credit(await this.posting.moneyAccount(tx, method), amount, {
              paymentMethodId: method.id,
            }),
          ],
        });
        const payment = await tx.salaryPayment.create({
          data: {
            branchId,
            paymentMethodId: method.id,
            date,
            amount: amount.toFixed(2),
            note: dto.note ?? null,
            journalEntryId: entry.id,
            createdById: actor.id,
            payslips: {
              connect: slips
                .filter((s) => s.branchId === branchId && !s.netSalary.isZero())
                .map(({ id }) => ({ id })),
            },
          },
          include: paymentInclude,
        });
        await this.recordPayment(tx, AuditAction.CREATED, payment, memo);
        saved.push(payment);
      }
      if (saved.length === 0) {
        throw new ConflictException('There is nothing to pay.');
      }
      return saved.map(paymentDto);
    });
  }

  /** Takes a payment back: all its payslips are unpaid again. */
  async voidPayment(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM salary_payments WHERE id = ${id} FOR UPDATE`;
      const row = await tx.salaryPayment.findUnique({
        where: { id },
        include: paymentInclude,
      });
      if (!row || !scope.canAccess(row.branchId)) {
        throw new NotFoundException('Salary payment not found.');
      }
      if (row.voidedAt) {
        throw new ConflictException('This payment is already voided.');
      }
      await this.posting.reverse(tx, row.journalEntryId, {
        date: await this.payruns.openDate(tx, row.branchId, row.date),
        sourceType: JournalSource.SalaryPaymentVoid,
        sourceId: id,
        userId: actor.id,
      });
      await tx.payslip.updateMany({
        where: { paymentId: id },
        data: { paymentId: null },
      });
      await tx.salaryPayment.update({
        where: { id },
        data: { voidedAt: new Date() },
      });
      await this.recordPayment(tx, AuditAction.DELETED, row, 'Salaries');
    });
  }

  private pick(dto: PickPayslipsDto): Prisma.PayslipWhereInput {
    if (Boolean(dto.payrunId) === Boolean(dto.payslipIds)) {
      throw new BadRequestException('Send payrunId or payslipIds.');
    }
    return dto.payslipIds
      ? { id: { in: dto.payslipIds } }
      : { payrunId: dto.payrunId };
  }

  private async page(
    where: Prisma.PayslipWhereInput,
    query: OwnPayslipQueryDto,
  ): Promise<PaginatedResult<PayslipDto>> {
    const filter: Prisma.PayslipWhereInput = query.year
      ? {
          AND: [
            where,
            {
              periodStart: {
                gte: new Date(Date.UTC(query.year, 0, 1)),
                lt: new Date(Date.UTC(query.year + 1, 0, 1)),
              },
            },
          ],
        }
      : where;
    const [rows, count] = await Promise.all([
      this.prisma.payslip.findMany({
        where: filter,
        include,
        orderBy: [{ periodStart: 'desc' }, { employee: { employeeNo: 'asc' } }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.payslip.count({ where: filter }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      count,
      query.page,
      query.limit,
    );
  }

  private recordPayment(
    tx: Tx,
    action: AuditAction,
    row: PaymentRow,
    label: string,
  ): Promise<void> {
    const state = {
      branch: row.branch.name,
      date: toCalendarDate(row.date),
      paymentMethod: row.paymentMethod.name,
      payslips: row._count.payslips,
      note: row.note,
      amount: paymentDto(row).amount,
    };
    return this.audit.record(
      {
        entityType: AuditEntity.SalaryPayment,
        entityId: row.id,
        entityLabel: `${label.slice(0, 150)} ${row.branch.code}`,
        action,
        ...(action === AuditAction.DELETED
          ? { before: state }
          : { after: state }),
        sensitive: { amount: 'payroll:read' },
      },
      tx,
    );
  }
}

/** Every payslip named was found, and none is a draft. */
function assertApproved(
  rows: readonly { payrun: { status: PayrunStatus } }[],
  dto: PickPayslipsDto,
): void {
  if (dto.payslipIds && rows.length !== new Set(dto.payslipIds).size) {
    throw new NotFoundException('Some of these payslips were not found.');
  }
  if (rows.length === 0) {
    throw new ConflictException('This payrun has no payslips left to do.');
  }
  if (rows.some((row) => row.payrun.status !== PayrunStatus.APPROVED)) {
    throw new ConflictException('Approve the payrun first.');
  }
}

const sum = (row: Row, deductions: boolean): string =>
  row.items
    .filter((i) => (i.type === PayslipItemType.DEDUCTION) === deductions)
    .reduce((total, i) => total.plus(i.amount.toString()), new Decimal(0))
    .toFixed(2);

const statusOf = (row: Row): PayslipStatus => {
  if (row.payrun.status === PayrunStatus.DRAFT) return 'DRAFT';
  return row.payment || row.netSalary.isZero() ? 'PAID' : 'APPROVED';
};

const toDto = (row: Row): PayslipDto => ({
  id: row.id,
  payrun: {
    id: row.payrun.id,
    name: row.payrun.name,
    basis: row.payrun.basis,
  },
  employee: { ...employeeRef(row.employee), department: row.department },
  branch: row.branch,
  from: toCalendarDate(row.periodStart),
  to: toCalendarDate(row.periodEnd),
  status: statusOf(row),
  basicSalary: row.basicSalary.toFixed(2),
  earnings: sum(row, false),
  deductions: sum(row, true),
  netSalary: row.netSalary.toFixed(2),
  items: row.items.map((item) => ({
    id: item.id,
    type: item.type,
    label: item.label,
    amount: item.amount.toFixed(2),
    isManual: item.isManual,
  })),
  // Payslips from before this work was paid extra don't have these.
  work: {
    holidayMinutes: 0,
    dayOffMinutes: 0,
    ...(row.work as unknown as Omit<
      PayWorkDto,
      'holidayMinutes' | 'dayOffMinutes'
    >),
  },
  sentAt: row.sentAt,
  payment: row.payment && {
    ...row.payment,
    date: toCalendarDate(row.payment.date),
  },
});

const paymentDto = (row: PaymentRow): SalaryPaymentDto => ({
  id: row.id,
  branch: row.branch,
  paymentMethod: row.paymentMethod,
  date: toCalendarDate(row.date),
  amount: row.amount.toFixed(2),
  payslips: row._count.payslips,
  note: row.note,
});

const snapshot = (row: Row) => ({
  lines: row.items
    .filter((item) => item.isManual)
    .map((item) => `${item.type} ${item.label} ${item.amount.toFixed(2)}`),
  netSalary: row.netSalary.toFixed(2),
});
