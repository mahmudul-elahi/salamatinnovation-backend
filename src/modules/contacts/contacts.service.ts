import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  type Contact,
  PartnerStatus,
  PartnerType,
  Prisma,
} from '@prisma/client';
import { toOrderBy } from '../../common/pagination/order-by.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import type { Plain } from '../../common/types/plain.js';
import { normalizePhone } from '../../common/validation/phone.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import type { CustomerType } from '../catalog/pricing/selling-price.js';
import { GeoService } from '../geo/geo.service.js';
import {
  CONTACT_SORT_FIELDS,
  type ContactDto,
  type ContactQueryDto,
  type CreateContactDto,
  type PhoneLookupDto,
  type UpdateContactDto,
} from './dto/contact.dto.js';
import { ORIGIN_START, roleWhere } from './contact-types.js';
import {
  contactInclude,
  contactLabel,
  type ContactRow,
  money,
  roleWords,
} from './contact-row.js';
import { PartyFilesService } from './party-files.service.js';

/** Fields a create or update may set, as stored. */
type ContactData = Omit<
  Prisma.ContactUncheckedCreateInput,
  'id' | 'createdAt' | 'updatedAt'
>;

/**
 * Customers, suppliers and used-device sellers: one contact per phone
 * number, with roles (a supplier who also buys is one contact).
 */
@Injectable()
export class ContactsService {
  private bangladeshId: number | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly geo: GeoService,
    private readonly files: PartyFilesService,
  ) {}

  async list(query: ContactQueryDto): Promise<PaginatedResult<ContactDto>> {
    const where = contactWhere(query);
    const [rows, total] = await Promise.all([
      this.prisma.contact.findMany({
        where,
        include: contactInclude,
        orderBy: [
          toOrderBy(query, CONTACT_SORT_FIELDS, 'createdAt'),
          { id: 'asc' },
        ],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.contact.count({ where }),
    ]);
    const priceTypes = await this.priceTypes(rows.map((row) => row.phone));
    return createPaginatedResult(
      await Promise.all(
        rows.map((row) => this.toDto(row, priceTypes.get(row.phone))),
      ),
      total,
      query.page,
      query.limit,
    );
  }

  /** A contact, deleted ones included (they show as deleted). */
  async get(id: string): Promise<ContactRow> {
    const row = await this.prisma.contact.findUnique({
      where: { id },
      include: contactInclude,
    });
    if (!row) throw new NotFoundException('Contact not found.');
    return row;
  }

  /** A contact that is not deleted: what every change works on. */
  async live(id: string): Promise<ContactRow> {
    const row = await this.get(id);
    if (row.deletedAt) throw new NotFoundException('Contact not found.');
    return row;
  }

  /** The POS and order screens look a person up by phone before adding them. */
  async byPhone(raw: string): Promise<PhoneLookupDto> {
    const phone = normalizePhone(raw);
    if (!phone) {
      return { status: 'invalid', normalizedPhone: null, contact: null };
    }
    const row = await this.prisma.contact.findUnique({
      where: { phone },
      include: contactInclude,
    });
    return row && !row.deletedAt
      ? {
          status: 'matched',
          normalizedPhone: phone,
          contact: await this.toDto(row),
        }
      : { status: 'not_found', normalizedPhone: phone, contact: null };
  }

  async create(
    actor: AuthenticatedUser,
    dto: CreateContactDto,
  ): Promise<ContactRow> {
    const start = ORIGIN_START[dto.origin];
    const { origin, creditLimit, dateOfBirth, ...fields } =
      await this.placeIds(dto);
    // First: "already on file" is more useful than "fill in the business name".
    await this.assertFree(dto.phone, dto.email ?? null);
    const data = await this.prepare({
      ...fields,
      ...start,
      origin,
      isUsedSeller: dto.isUsedSeller ?? false,
      creditLimit: decimal(creditLimit),
      dateOfBirth: day(dateOfBirth),
      createdById: actor.id,
    } as ContactData);

    const created = await this.saveUnique(() =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.contact.create({ data, include: contactInclude });
        await this.audit.record(
          {
            entityType: AuditEntity.Contact,
            entityId: row.id,
            entityLabel: contactLabel(row),
            action: AuditAction.CREATED,
            after: await this.snapshot(row),
          },
          tx,
        );
        return row;
      }),
    );
    return created;
  }

  async update(id: string, dto: UpdateContactDto): Promise<ContactRow> {
    const before = await this.live(id);
    const { creditLimit, dateOfBirth, ...fields } = await this.placeIds(
      dto,
      before.districtId,
    );
    const data = await this.prepare({
      ...pick(before),
      ...stripUndefined(fields),
      ...(creditLimit !== undefined && { creditLimit: decimal(creditLimit) }),
      ...(dateOfBirth !== undefined && { dateOfBirth: day(dateOfBirth) }),
    } as ContactData);
    await this.assertFree(
      data.phone !== before.phone ? data.phone : null,
      data.email && data.email !== before.email ? data.email : null,
      id,
    );
    return this.saveUnique(() =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.contact.update({
          where: { id },
          data,
          include: contactInclude,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Contact,
            entityId: id,
            entityLabel: contactLabel(row),
            action: AuditAction.UPDATED,
            before: await this.snapshot(before),
            after: await this.snapshot(row),
          },
          tx,
        );
        return row;
      }),
    );
  }

  /**
   * Deletes contacts (kept, marked deleted, so the sales and purchases that
   * name them stay readable; they can be restored). Returns how many.
   */
  async remove(ids: string[]): Promise<number> {
    const rows = await this.prisma.contact.findMany({
      where: { id: { in: ids }, deletedAt: null },
    });
    if (rows.length === 0) return 0;
    await this.prisma.$transaction(async (tx) => {
      await tx.contact.updateMany({
        where: { id: { in: rows.map((r) => r.id) }, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      for (const row of rows) {
        await this.audit.record(
          {
            entityType: AuditEntity.Contact,
            entityId: row.id,
            entityLabel: contactLabel(row),
            action: AuditAction.DELETED,
          },
          tx,
        );
      }
    });
    return rows.length;
  }

  async restore(id: string): Promise<ContactRow> {
    const row = await this.get(id);
    if (!row.deletedAt) return row;
    if (row.email) await this.assertFree(null, row.email, id);
    return this.prisma.$transaction(async (tx) => {
      const restored = await tx.contact.update({
        where: { id },
        data: { deletedAt: null },
        include: contactInclude,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Contact,
          entityId: id,
          entityLabel: contactLabel(row),
          action: AuditAction.RESTORED,
        },
        tx,
      );
      return restored;
    });
  }

  /** The branches a supplier serves (replaces the list). */
  async setBranches(id: string, branchIds: string[]): Promise<ContactRow> {
    const before = await this.live(id);
    if (!before.isSupplier) {
      throw new BadRequestException('Only suppliers serve branches.');
    }
    const wanted = [...new Set(branchIds)];
    const found = await this.prisma.branch.count({
      where: { id: { in: wanted } },
    });
    if (found !== wanted.length) {
      throw new BadRequestException('One or more branches do not exist.');
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.contactBranch.deleteMany({ where: { contactId: id } });
      await tx.contactBranch.createMany({
        data: wanted.map((branchId) => ({ contactId: id, branchId })),
      });
      const row = await tx.contact.findUniqueOrThrow({
        where: { id },
        include: contactInclude,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Contact,
          entityId: id,
          entityLabel: contactLabel(row),
          action: AuditAction.UPDATED,
          before: { branches: branchCodes(before) },
          after: { branches: branchCodes(row) },
        },
        tx,
      );
      return row;
    });
  }

  /**
   * The price each phone buys at: DEALER or B2B when an active partner of
   * that type has it as primary phone, else RETAIL (missing from the map).
   * The same rule as `SaleDraftsService.customerType`.
   */
  async priceTypes(phones: string[]): Promise<Map<string, CustomerType>> {
    if (phones.length === 0) return new Map();
    const partners = await this.prisma.partner.findMany({
      where: {
        primaryPhone: { in: [...new Set(phones)] },
        status: PartnerStatus.ACTIVE,
        type: { in: [PartnerType.DEALER, PartnerType.B2B] },
      },
      select: { primaryPhone: true, type: true },
    });
    return new Map(
      partners.map((p) => [
        p.primaryPhone,
        p.type === PartnerType.DEALER ? 'DEALER' : 'B2B',
      ]),
    );
  }

  /** `priceType` when already known: lists work it out for all rows at once. */
  async toDto(
    row: ContactRow,
    priceType?: CustomerType,
  ): Promise<Plain<ContactDto>> {
    const priceList = row.documents[0];
    const [photoUrl, photoThumbUrl, logoUrl, addressLine, types, priceUrl] =
      await Promise.all([
        this.files.link(row.photo),
        this.files.link(row.photo, 128),
        this.files.link(row.logo),
        this.geo.addressLine({ ...row, street: row.address }),
        priceType ? null : this.priceTypes([row.phone]),
        this.files.link(priceList?.file),
      ]);
    return {
      id: row.id,
      name: row.name,
      businessName: row.businessName,
      phone: row.phone,
      secondaryPhone: row.secondaryPhone,
      email: row.email,
      type: row.type,
      origin: row.origin,
      roles: {
        customer: row.isCustomer,
        supplier: row.isSupplier,
        usedSeller: row.isUsedSeller,
        online: row.isOnline,
      },
      status: row.status,
      rating: row.rating,
      note: row.note,
      gender: row.gender,
      dateOfBirth: row.dateOfBirth?.toISOString().slice(0, 10) ?? null,
      platformUrl: row.platformUrl,
      orderChannel: row.orderChannel,
      tradeLicenseNo: row.tradeLicenseNo,
      tinNo: row.tinNo,
      address: row.address,
      country: row.country && {
        id: row.country.id,
        name: row.country.name,
        code: row.country.code,
      },
      district: row.district && {
        id: row.district.id,
        name: row.district.name,
      },
      area: row.area && {
        id: row.area.id,
        name: row.area.name,
        thana: row.area.thana,
        postcode: row.area.postcode,
      },
      postcode: row.postcode,
      addressLine,
      photoUrl,
      photoThumbUrl,
      logoUrl,
      creditLimit: money(row.creditLimit),
      priceType: priceType ?? types?.get(row.phone) ?? 'RETAIL',
      priceDocument: priceList
        ? { id: priceList.id, name: priceList.name, url: priceUrl! }
        : null,
      branches: row.branches.map((b) => b.branch),
      createdBy: row.createdBy,
      deletedAt: row.deletedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  /** Display values for the audit log. */
  async snapshot(row: Contact): Promise<AuditSnapshot> {
    return {
      name: row.name,
      businessName: row.businessName,
      phone: row.phone,
      secondaryPhone: row.secondaryPhone,
      email: row.email,
      roles: roleWords(row),
      status: row.status,
      rating: row.rating,
      note: row.note,
      address: await this.geo.addressLine({ ...row, street: row.address }),
      tradeLicenseNo: row.tradeLicenseNo,
      tinNo: row.tinNo,
      creditLimit: money(row.creditLimit),
    };
  }

  /**
   * Checks the merged fields: places exist, at least one role, and a
   * supplier has a business name and an address (Laravel SupplierRequest;
   * the country defaults to Bangladesh).
   */
  /**
   * Turns `districtName` / `areaName` into ids where the id is left out, and
   * drops the names. On an update the stored district narrows an area name.
   */
  private async placeIds<
    T extends {
      districtId?: number | null;
      areaId?: number | null;
      districtName?: string;
      areaName?: string;
    },
  >(
    dto: T,
    storedDistrictId?: number | null,
  ): Promise<Omit<T, 'districtName' | 'areaName'>> {
    const { districtName, areaName, ...rest } = dto;
    const ids = await this.geo.idsByName({
      districtName: rest.districtId === undefined ? districtName : undefined,
      areaName: rest.areaId === undefined ? areaName : undefined,
      districtId:
        rest.districtId !== undefined ? rest.districtId : storedDistrictId,
    });
    return {
      ...rest,
      ...(ids.districtId !== undefined && { districtId: ids.districtId }),
      ...(ids.areaId !== undefined && { areaId: ids.areaId }),
    };
  }

  private async prepare(data: ContactData): Promise<ContactData> {
    const place = await this.geo.check({
      countryId: data.countryId ?? null,
      districtId: data.districtId ?? null,
      areaId: data.areaId ?? null,
    });
    const merged = { ...data, ...place };
    if (!merged.isCustomer && !merged.isSupplier && !merged.isUsedSeller) {
      throw new BadRequestException(
        'A contact must be a customer, a supplier or a used-device seller.',
      );
    }
    if (merged.isSupplier) {
      const missing = [
        !merged.businessName && 'businessName',
        !merged.address && 'address',
      ].filter(Boolean);
      if (missing.length > 0) {
        throw new BadRequestException(
          `A supplier needs ${missing.join(' and ')}.`,
        );
      }
      merged.countryId ??= await this.bangladesh();
    }
    return merged;
  }

  /** 409 with the existing contact when the phone or email is taken. */
  private async assertFree(
    phone: string | null,
    email: string | null,
    exceptId?: string,
  ): Promise<void> {
    if (phone) {
      const existing = await this.prisma.contact.findUnique({
        where: { phone },
      });
      if (existing && existing.id !== exceptId) {
        throw new ConflictException({
          code: 'PHONE_EXISTS',
          message: existing.deletedAt
            ? `${phone} belongs to a deleted contact, ${existing.name}; restore it instead.`
            : `${phone} already belongs to ${existing.name}.`,
          existing: existingRef(existing),
        });
      }
    }
    if (email) {
      const existing = await this.prisma.contact.findFirst({
        where: {
          email,
          deletedAt: null,
          ...(exceptId && { id: { not: exceptId } }),
        },
      });
      if (existing) {
        throw new ConflictException({
          code: 'EMAIL_EXISTS',
          message: `${email} already belongs to ${existing.name}.`,
          existing: existingRef(existing),
        });
      }
    }
  }

  /** A save that lost a race for the phone number answers 409 too. */
  private async saveUnique<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'PHONE_EXISTS',
          message: 'This phone number was just added to another contact.',
        });
      }
      throw err;
    }
  }

  private async bangladesh(): Promise<number | null> {
    if (this.bangladeshId === null) {
      this.bangladeshId =
        (await this.geo.countries()).find((c) => c.code === 'BD')?.id ?? null;
    }
    return this.bangladeshId;
  }
}

/** The list filters as a Prisma where. */
export function contactWhere(
  query: Omit<
    ContactQueryDto,
    'page' | 'limit' | 'skip' | 'sortBy' | 'sortOrder' | 'maxLimit'
  >,
): Prisma.ContactWhereInput {
  const search = query.search?.trim();
  const digits = search?.replace(/\D/g, '') ?? '';
  // "01712…", "+8801712…" and "8801712…" all match +8801712….
  const phoneDigits = digits.replace(/^(00)?880/, '').replace(/^0/, '');
  return {
    deletedAt: query.deleted ? { not: null } : null,
    ...(query.role && roleWhere(query.role)),
    ...(query.types?.length && { type: { in: query.types } }),
    ...(query.online !== undefined && { isOnline: query.online }),
    ...(query.status && { status: query.status }),
    ...(query.districtId !== undefined && { districtId: query.districtId }),
    ...(query.areaId !== undefined && { areaId: query.areaId }),
    ...(query.branchId && {
      branches: { some: { branchId: query.branchId } },
    }),
    ...(search && {
      OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { businessName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        ...(phoneDigits.length >= 4
          ? [
              { phone: { contains: phoneDigits } },
              { secondaryPhone: { contains: phoneDigits } },
            ]
          : []),
      ],
    }),
  };
}

function existingRef(row: Contact) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    roles: {
      customer: row.isCustomer,
      supplier: row.isSupplier,
      usedSeller: row.isUsedSeller,
    },
    deleted: row.deletedAt !== null,
  };
}

/** The stored fields an update starts from. */
function pick(row: ContactRow): ContactData {
  const {
    id: _id,
    createdAt: _c,
    updatedAt: _u,
    country: _country,
    district: _district,
    area: _area,
    photo: _photo,
    logo: _logo,
    branches: _branches,
    createdBy: _createdBy,
    documents: _documents,
    ...fields
  } = row;
  return fields as ContactData;
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

function decimal(value: string | null | undefined) {
  return value == null ? null : new Prisma.Decimal(value);
}

function day(value: string | null | undefined) {
  return value == null ? null : new Date(`${value}T00:00:00Z`);
}

function branchCodes(row: ContactRow): string {
  return row.branches.map((b) => b.branch.code).join(', ');
}
