import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { ContactStatus, ContactType } from '@prisma/client';
import { z } from 'zod';
import { PrismaService } from '../../database/prisma.service.js';
import {
  type CellValue,
  ExcelService,
  type SheetColumn,
} from '../../infrastructure/documents/excel.service.js';
import {
  type DocumentContext,
  type DocumentKind,
  DocumentKindRegistry,
} from '../documents/document-kind.js';
import { DocumentLayoutService } from '../documents/document-layout.service.js';
import { GeoService } from '../geo/geo.service.js';
import { roleWords } from './contact-row.js';
import { CONTACT_ROLES, TYPE_LABELS } from './contact-types.js';
import { contactWhere } from './contacts.service.js';

const MAX_ROWS = 50_000;

/** The contacts list's filters (GET /contacts), as document params. */
const params = z
  .object({
    search: z.string().trim().max(100).optional(),
    role: z.enum(CONTACT_ROLES).optional(),
    types: z.array(z.enum(ContactType)).max(3).optional(),
    online: z.boolean().optional(),
    status: z.enum(ContactStatus).optional(),
    districtId: z.number().int().optional(),
    areaId: z.number().int().optional(),
    branchId: z.uuid().optional(),
    deleted: z.boolean().optional(),
  })
  .strict();

type Params = z.infer<typeof params>;

interface Row {
  name: string;
  businessName: string | null;
  phone: string;
  secondaryPhone: string | null;
  email: string | null;
  type: ContactType;
  roles: string;
  status: ContactStatus;
  rating: number | null;
  address: string;
  note: string | null;
  createdAt: Date;
}

/** `contacts.list`: customers and suppliers as Excel, CSV or PDF (⭐ new). */
@Injectable()
export class ContactsListDocument
  implements DocumentKind<Params, Params>, OnModuleInit
{
  readonly kind = 'contacts.list';
  readonly description = 'Contacts list with the filters of the People screen';
  readonly formats = ['xlsx', 'csv', 'pdf'] as const;
  readonly permission = 'contacts:read' as const;
  readonly params = params;

  constructor(
    private readonly registry: DocumentKindRegistry,
    private readonly prisma: PrismaService,
    private readonly excel: ExcelService,
    private readonly layout: DocumentLayoutService,
    private readonly geo: GeoService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  prepare({ params: filters }: { params: Params }): Params {
    return filters;
  }

  async generate({
    params: filters,
    format,
    progress,
  }: DocumentContext<Params>) {
    const where = contactWhere(filters);
    const total = await this.prisma.contact.count({ where });
    if (total > MAX_ROWS) {
      throw new BadRequestException(
        `${total} contacts match; at most ${MAX_ROWS} fit in one file. Narrow the filters.`,
      );
    }
    const contacts = await this.prisma.contact.findMany({
      where,
      orderBy: { name: 'asc' },
    });
    const rows: Row[] = await Promise.all(
      contacts.map(async (c) => ({
        ...c,
        roles: roleWords(c),
        address: await this.geo.addressLine({ ...c, street: c.address }),
      })),
    );
    await progress(60);

    const columns: SheetColumn<Row>[] = [
      { header: 'Name', value: (r) => r.name, width: 24 },
      { header: 'Business', value: (r) => r.businessName, width: 22 },
      { header: 'Phone', value: (r) => r.phone, width: 16 },
      { header: 'Other phone', value: (r) => r.secondaryPhone, width: 16 },
      { header: 'Email', value: (r) => r.email, width: 26 },
      { header: 'Type', value: (r) => TYPE_LABELS[r.type], width: 15 },
      { header: 'Roles', value: (r) => r.roles, width: 18 },
      {
        header: 'Status',
        value: (r) => (r.status === 'ACTIVE' ? 'Active' : 'Inactive'),
        width: 9,
      },
      { header: 'Rating', value: (r) => r.rating, format: 'number', width: 7 },
      { header: 'Address', value: (r) => r.address, width: 40 },
      { header: 'Note', value: (r) => r.note, width: 30 },
      { header: 'Added', value: (r) => r.createdAt, format: 'date', width: 12 },
    ];
    const fileName = `contacts-${new Date().toISOString().slice(0, 10)}`;
    if (format === 'xlsx') {
      return {
        fileName,
        buffer: await this.excel.xlsx([{ name: 'Contacts', columns, rows }]),
      };
    }
    if (format === 'csv') {
      return {
        fileName,
        buffer: await this.excel.csv({ name: 'Contacts', columns, rows }),
      };
    }
    const formatter = await this.layout.formatter();
    const printed = columns.filter((c) =>
      ['Name', 'Business', 'Phone', 'Type', 'Status', 'Address'].includes(
        c.header,
      ),
    );
    const text = (value: CellValue) =>
      value === null || value === undefined
        ? ''
        : value instanceof Date
          ? formatter.date(value)
          : String(value as string | number);
    return {
      fileName,
      buffer: await this.layout.render({
        title: 'Contacts',
        subtitle: `${rows.length} contact${rows.length === 1 ? '' : 's'}`,
        page: 'A4_LANDSCAPE',
        content: DocumentLayoutService.table(
          printed.map((c) => ({
            header: c.header,
            weight: (c.width ?? 12) / 12,
          })),
          rows.map((row) => printed.map((c) => text(c.value(row)))),
          'A4_LANDSCAPE',
        ),
      }),
    };
  }
}
