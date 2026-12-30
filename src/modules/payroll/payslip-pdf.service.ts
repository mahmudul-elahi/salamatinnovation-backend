import { Injectable } from '@nestjs/common';
import { PayslipItemType } from '@prisma/client';
import type { Content } from '../../infrastructure/documents/pdf.service.js';
import { amountInWords } from '../accounting/ledger/amount-in-words.js';
import type { GeneratedDocument } from '../documents/document-kind.js';
import { DocumentLayoutService } from '../documents/document-layout.service.js';
import type { PayslipDto } from './payroll.dto.js';
import { periodName } from './payroll-period.js';

const MUTED = '#4f5867';

/** The payslip as employees get it. */
@Injectable()
export class PayslipPdfService {
  constructor(private readonly layout: DocumentLayoutService) {}

  async render(slip: PayslipDto): Promise<GeneratedDocument> {
    const format = await this.layout.formatter();
    const period = periodName(slip);
    const field = (label: string, value: string): Content => ({
      stack: [{ text: label, color: MUTED, fontSize: 8 }, { text: value }],
    });
    const side = (title: string, deductions: boolean, total: string): Content =>
      DocumentLayoutService.table(
        [
          { header: title, weight: 3 },
          { header: 'Amount', weight: 2, align: 'right' },
        ],
        [
          ...slip.items
            .filter(
              (item) =>
                (item.type === PayslipItemType.DEDUCTION) === deductions,
            )
            .map((item) => [item.label, format.money(item.amount)]),
          [`Total ${title.toLowerCase()}`, format.money(total)],
        ],
        'A4',
        { boldLast: true },
      );
    const { work } = slip;
    const hours = (minutes: number) => format.number(minutes / 60, 1);
    const content: Content[] = [
      {
        columns: [
          field('Employee', `${slip.employee.name}\n${slip.employee.code}`),
          field(
            'Department',
            `${slip.employee.department}\n${slip.employee.designation}`,
          ),
          field('Branch', slip.branch.name),
          field('Basic salary', format.money(slip.basicSalary)),
        ],
        margin: [0, 0, 0, 16],
      },
      side('Earnings', false, slip.earnings),
      { text: ' ' },
    ];
    if (slip.items.some((item) => item.type === PayslipItemType.DEDUCTION)) {
      content.push(side('Deductions', true, slip.deductions), { text: ' ' });
    }
    content.push(
      {
        text: `Net salary: ${format.money(slip.netSalary)}`,
        bold: true,
        fontSize: 13,
        alignment: 'right',
      },
      {
        text: amountInWords(slip.netSalary),
        color: MUTED,
        alignment: 'right',
        margin: [0, 2, 0, 16],
      },
    );
    if (slip.payrun.basis !== 'NONE') {
      content.push({
        text: [
          `${work.days} days: ${work.attendedDays} attended, ${work.paidDays} days off, holidays and paid leave, ${work.absentDays} absent, ${work.lateDays} late.`,
          ` Counted ${hours(work.countedMinutes)} of ${hours(work.scheduledMinutes)} hours`,
          work.overtimeMinutes > 0
            ? `, ${hours(work.overtimeMinutes)} overtime.`
            : '.',
          work.holidayMinutes > 0
            ? ` ${hours(work.holidayMinutes)} hours worked on holidays.`
            : '',
          work.dayOffMinutes > 0
            ? ` ${hours(work.dayOffMinutes)} hours worked on days off.`
            : '',
        ].join(''),
        color: MUTED,
      });
    }
    content.push({
      text: 'Made by the system; no signature needed.',
      color: MUTED,
      fontSize: 8,
      margin: [0, 24, 0, 0],
    });
    return {
      fileName: `payslip-${slip.employee.code}-${slip.from}`,
      buffer: await this.layout.render({
        title: 'Payslip',
        subtitle: period,
        branchId: slip.branch.id,
        content,
      }),
    };
  }
}
