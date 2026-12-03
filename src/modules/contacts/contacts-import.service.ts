import { Injectable } from '@nestjs/common';
import {
  AuditAction,
  ContactOrigin,
  FileKind,
  FilePurpose,
} from '@prisma/client';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import { normalizePhone } from '../../common/validation/phone.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  ExcelImportService,
  type ImportFailure,
  type ImportSchema,
} from '../../infrastructure/documents/excel-import.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { MIME_TYPES } from '../documents/document-kind.js';
import { FilesService } from '../files/files.service.js';
import { contactLabel } from './contact-row.js';
import { importStart } from './contact-types.js';
import type { ContactImportResultDto } from './dto/contact-timeline.dto.js';

/** A cell as trimmed text; null when empty. Dates as YYYY-MM-DD. */
function cellText(v: unknown): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
}

const optional = (max: number) =>
  z.preprocess(
    cellText,
    z.string().max(max, `At most ${max} characters`).nullable(),
  );

const yesNo = z.preprocess(
  (v) => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'boolean') return v;
    const word = cellText(v)?.toLowerCase();
    if (word && ['yes', 'y', 'true', '1'].includes(word)) return true;
    if (word && ['no', 'n', 'false', '0'].includes(word)) return false;
    return v;
  },
  z.boolean({ error: 'Write yes or no' }).nullable(),
);

const phone = z.preprocess(
  cellText,
  z.string({ error: 'Required' }).transform((raw, ctx) => {
    const normalized = normalizePhone(raw);
    if (!normalized) {
      ctx.addIssue({ code: 'custom', message: 'Not a valid phone number' });
      return z.NEVER;
    }
    return normalized;
  }),
);

const optionalPhone = z.preprocess(
  cellText,
  z
    .string()
    .nullable()
    .transform((raw, ctx) => {
      if (raw === null) return null;
      const normalized = normalizePhone(raw);
      if (!normalized) {
        ctx.addIssue({ code: 'custom', message: 'Not a valid phone number' });
        return z.NEVER;
      }
      return normalized;
    }),
);

const row = z
  .object({
    name: optional(150).refine((v) => v !== null, 'Required'),
    businessName: optional(150),
    phone,
    secondaryPhone: optionalPhone,
    email: z.preprocess(
      (v) => cellText(v)?.toLowerCase() ?? null,
      z.email('Not a valid email').nullable(),
    ),
    customer: yesNo,
    supplier: yesNo,
    address: optional(500),
    note: optional(2000),
  })
  .transform((r) => {
    // Neither column filled: a customer, like the People screen's default.
    const supplier = r.supplier ?? false;
    const customer = r.customer ?? !supplier;
    return { ...r, name: r.name as string, customer, supplier };
  })
  .superRefine((r, ctx) => {
    if (!r.customer && !r.supplier) {
      ctx.addIssue({
        code: 'custom',
        path: ['customer'],
        message: 'A contact must be a customer or a supplier',
      });
    }
    if (r.supplier) {
      if (!r.businessName)
        ctx.addIssue({
          code: 'custom',
          path: ['businessName'],
          message: 'A supplier needs a business name',
        });
      if (!r.address)
        ctx.addIssue({
          code: 'custom',
          path: ['address'],
          message: 'A supplier needs an address',
        });
    }
  });

type ImportRow = z.infer<typeof row>;

export const CONTACT_IMPORT: ImportSchema<ImportRow> = {
  columns: [
    { key: 'name', heading: 'Name', required: true },
    {
      key: 'businessName',
      heading: 'Business Name',
      aliases: ['Company', 'Shop Name'],
    },
    {
      key: 'phone',
      heading: 'Phone',
      required: true,
      aliases: ['Mobile', 'Phone Number', 'Primary Phone'],
    },
    {
      key: 'secondaryPhone',
      heading: 'Secondary Phone',
      aliases: ['Other Phone', 'Alternate Phone'],
    },
    { key: 'email', heading: 'Email' },
    { key: 'customer', heading: 'Customer' },
    { key: 'supplier', heading: 'Supplier' },
    { key: 'address', heading: 'Address', aliases: ['Street Address'] },
    { key: 'note', heading: 'Note', aliases: ['Notes'] },
  ],
  row,
  maxRows: 5_000,
};

const FAILURES_SHOWN = 100;

/**
 * Contacts from a spreadsheet (⭐ new): new phone numbers are added (origin
 * IMPORT); rows with a phone already on file, a repeated phone or bad
 * values are left out and returned as a spreadsheet to fix.
 */
@Injectable()
export class ContactsImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly importer: ExcelImportService,
    private readonly files: FilesService,
    private readonly audit: AuditService,
  ) {}

  /** The empty template with an example row. */
  async template(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Contacts');
    sheet.columns = CONTACT_IMPORT.columns.map((c) => ({
      header: c.heading,
      width: Math.max(c.heading.length + 6, 16),
    }));
    sheet.getRow(1).font = { bold: true };
    sheet.addRow([
      'Rahim Uddin',
      'Rahim Telecom',
      '01712345678',
      null,
      'rahim@example.com',
      'yes',
      'no',
      'Shop 12, Bashundhara City, Panthapath',
      null,
    ]);
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  async import(
    actorId: string,
    file: FileToUpload,
  ): Promise<ContactImportResultDto> {
    const read = await this.importer.read(file.buffer, CONTACT_IMPORT);
    const failures: ImportFailure[] = [...read.failures];

    const phones = read.rows.map((r) => r.data.phone);
    const taken = new Map(
      (
        await this.prisma.contact.findMany({
          where: { phone: { in: phones } },
          select: { phone: true, name: true, deletedAt: true },
        })
      ).map((c) => [c.phone, c]),
    );
    const seen = new Map<string, number>();
    const accepted: ImportRow[] = [];
    for (const { row: at, data } of read.rows) {
      const existing = taken.get(data.phone);
      const earlier = seen.get(data.phone);
      const problem = existing
        ? `Already belongs to ${existing.name}${existing.deletedAt ? ' (deleted)' : ''}`
        : earlier
          ? `Same phone as row ${earlier}`
          : null;
      if (problem) {
        failures.push({
          row: at,
          values: raw(data),
          errors: [{ column: 'Phone', message: problem }],
        });
        continue;
      }
      seen.set(data.phone, at);
      accepted.push(data);
    }

    if (accepted.length > 0) {
      await this.prisma.$transaction(
        async (tx) => {
          const created = await tx.contact.createManyAndReturn({
            data: accepted.map((r) => ({
              ...importStart({ customer: r.customer, supplier: r.supplier }),
              origin: ContactOrigin.IMPORT,
              name: r.name,
              businessName: r.businessName,
              phone: r.phone,
              secondaryPhone: r.secondaryPhone,
              email: r.email,
              address: r.address,
              note: r.note,
              createdById: actorId,
            })),
            select: { id: true, name: true, phone: true },
          });
          for (const contact of created) {
            await this.audit.record(
              {
                entityType: AuditEntity.Contact,
                entityId: contact.id,
                entityLabel: contactLabel(contact),
                action: AuditAction.CREATED,
                after: { origin: 'Import' },
              },
              tx,
            );
          }
        },
        { timeout: 60_000 },
      );
    }

    failures.sort((a, b) => a.row - b.row);
    let failureReportUrl: string | null = null;
    if (failures.length > 0) {
      const report = await this.files.storeGenerated({
        purpose: FilePurpose.EXPORT,
        buffer: await this.importer.failureReport(
          failures,
          CONTACT_IMPORT as ImportSchema<unknown>,
        ),
        kind: FileKind.SPREADSHEET,
        mimeType: MIME_TYPES.xlsx,
        originalName: 'contacts-import-failures.xlsx',
        uploadedById: actorId,
      });
      failureReportUrl = await this.files.url(report);
    }
    return {
      total: read.total,
      imported: accepted.length,
      failedCount: failures.length,
      failures: failures
        .slice(0, FAILURES_SHOWN)
        .map(({ row: at, errors }) => ({ row: at, errors })),
      failureReportUrl,
    };
  }
}

function raw(data: ImportRow): ImportFailure['values'] {
  return {
    ...data,
    customer: data.customer ? 'yes' : 'no',
    supplier: data.supplier ? 'yes' : 'no',
  };
}
