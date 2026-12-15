import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuditAction,
  DocumentType,
  type Partner,
  PartnerEventType,
  PartnerStatus,
  PartnerTier,
  PartnerType,
  Prisma,
} from '@prisma/client';
import { hasPermission } from '../../common/authorization/can-grant.js';
import { toOrderBy } from '../../common/pagination/order-by.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import { todayIn, utcOffset } from '../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import type { Plain } from '../../common/types/plain.js';
import type { Env } from '../../config/env.schema.js';
import { PrismaService } from '../../database/prisma.service.js';
import { SecretBox } from '../../infrastructure/crypto/secret-box.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import { PartyFilesService } from '../contacts/party-files.service.js';
import { DocumentSequenceService } from '../document-sequences/document-sequence.service.js';
import { maskIdNumber } from '../employees/services/employee-details.service.js';
import { fileLinkSelect } from '../files/files.service.js';
import { GeoService } from '../geo/geo.service.js';
import {
  type ApprovePartnerDto,
  type CreatePartnerDto,
  PARTNER_SORT_FIELDS,
  type PartnerDetailDto,
  type PartnerDto,
  type PartnerMetricsDto,
  type PartnerQueryDto,
  type PartnerStatusDto,
  type UpdatePartnerDto,
} from './dto/partner.dto.js';

export const partnerInclude = {
  district: { select: { id: true, name: true } },
  area: { select: { id: true, name: true, thana: true, postcode: true } },
  logo: { select: fileLinkSelect },
  ownerPhoto: { select: fileLinkSelect },
  tradeLicenseFile: { select: fileLinkSelect },
  ownerNidFile: { select: fileLinkSelect },
  createdBy: { select: { id: true, name: true } },
} as const satisfies Prisma.PartnerInclude;

export type PartnerRow = Prisma.PartnerGetPayload<{
  include: typeof partnerInclude;
}>;

/** The four files a partner can have, by URL slot. */
export const PARTNER_FILE_SLOTS = {
  logo: { field: 'logoFileId', image: 'logo' },
  'owner-photo': { field: 'ownerPhotoFileId', image: 'photo' },
  'trade-license': { field: 'tradeLicenseFileId', image: null },
  'owner-nid': { field: 'ownerNidFileId', image: null },
} as const;
export type PartnerFileSlot = keyof typeof PARTNER_FILE_SLOTS;

const label = (row: Pick<Partner, 'code' | 'businessName'>) =>
  `${row.businessName} (${row.code})`;

/**
 * Dealers, retailers, B2B buyers and franchises, and applications to
 * become one: a code, a type, a tier, a status and their history.
 */
@Injectable()
export class PartnersService {
  private readonly timeZone: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly geo: GeoService,
    private readonly files: PartyFilesService,
    private readonly sequences: DocumentSequenceService,
    private readonly secrets: SecretBox,
    config: ConfigService<Env, true>,
  ) {
    this.timeZone = config.get('APP_TIMEZONE', { infer: true });
  }

  async list(
    user: AuthenticatedUser,
    query: PartnerQueryDto,
  ): Promise<PaginatedResult<PartnerDto>> {
    const where = partnerWhere(query);
    const [rows, total] = await Promise.all([
      this.prisma.partner.findMany({
        where,
        include: partnerInclude,
        orderBy: [
          toOrderBy(query, PARTNER_SORT_FIELDS, 'createdAt'),
          { id: 'asc' },
        ],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.partner.count({ where }),
    ]);
    return createPaginatedResult(
      await Promise.all(rows.map((row) => this.toDto(user, row))),
      total,
      query.page,
      query.limit,
    );
  }

  /** Totals by status and tier, and how many were added this month. */
  async metrics(types?: PartnerType[]): Promise<PartnerMetricsDto> {
    const where: Prisma.PartnerWhereInput = types?.length
      ? { type: { in: types } }
      : {};
    const [byStatus, byTier, byType, newThisMonth] = await Promise.all([
      this.prisma.partner.groupBy({ by: ['status'], where, _count: true }),
      this.prisma.partner.groupBy({ by: ['tier'], where, _count: true }),
      this.prisma.partner.groupBy({ by: ['type'], where, _count: true }),
      this.prisma.partner.count({
        where: { ...where, createdAt: { gte: this.monthStart() } },
      }),
    ]);
    const status = Object.fromEntries(
      Object.values(PartnerStatus).map((s) => [s, 0]),
    ) as Record<PartnerStatus, number>;
    for (const row of byStatus) status[row.status] = row._count;
    const tier = Object.fromEntries(
      Object.values(PartnerTier).map((t) => [t, 0]),
    ) as Record<PartnerTier, number>;
    for (const row of byTier) tier[row.tier] = row._count;
    const type = Object.fromEntries(
      Object.values(PartnerType).map((t) => [t, 0]),
    ) as Record<PartnerType, number>;
    for (const row of byType) type[row.type] = row._count;
    return {
      total: Object.values(status).reduce((a, b) => a + b, 0),
      byStatus: status,
      byTier: tier,
      byType: type,
      newThisMonth,
    };
  }

  async get(id: string): Promise<PartnerRow> {
    const row = await this.prisma.partner.findUnique({
      where: { id },
      include: partnerInclude,
    });
    if (!row) throw new NotFoundException('Partner not found.');
    return row;
  }

  async detail(
    user: AuthenticatedUser,
    row: PartnerRow,
  ): Promise<PartnerDetailDto> {
    const [dto, history] = await Promise.all([
      this.toDto(user, row),
      this.prisma.partnerEvent.findMany({
        where: { partnerId: row.id },
        include: { actor: { select: { id: true, name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);
    return {
      ...dto,
      history: history.map(({ actorId: _a, partnerId: _p, ...event }) => event),
    };
  }

  async create(
    actor: AuthenticatedUser,
    dto: Plain<CreatePartnerDto>,
  ): Promise<PartnerRow> {
    const place = await this.geo.check({
      districtId: dto.districtId ?? null,
      areaId: dto.areaId ?? null,
    });
    await this.assertPhoneFree(dto.primaryPhone);
    const status =
      dto.type === PartnerType.APPLICATION
        ? PartnerStatus.PENDING
        : PartnerStatus.ACTIVE;
    return this.saveUnique(() =>
      this.prisma.$transaction(async (tx) => {
        const { number } = await this.sequences.next(tx, DocumentType.PARTNER);
        const row = await tx.partner.create({
          data: {
            ...dto,
            ...place,
            code: number,
            status,
            ownerNidNo: this.seal(dto.ownerNidNo),
            createdById: actor.id,
          },
          include: partnerInclude,
        });
        await tx.partnerEvent.create({
          data: {
            partnerId: row.id,
            event: PartnerEventType.CREATED,
            toValue: status,
            actorId: actor.id,
          },
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Partner,
            entityId: row.id,
            entityLabel: label(row),
            action: AuditAction.CREATED,
            after: this.snapshot(row),
          },
          tx,
        );
        return row;
      }),
    );
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdatePartnerDto,
  ): Promise<PartnerRow> {
    const before = await this.get(id);
    if (dto.type && before.type === PartnerType.APPLICATION) {
      throw new BadRequestException(
        'An application gets its type when it is approved.',
      );
    }
    const place = await this.geo.check({
      districtId:
        dto.districtId !== undefined ? dto.districtId : before.districtId,
      areaId: dto.areaId !== undefined ? dto.areaId : before.areaId,
    });
    if (dto.primaryPhone && dto.primaryPhone !== before.primaryPhone) {
      await this.assertPhoneFree(dto.primaryPhone, id);
    }
    const { ownerNidNo, ...fields } = dto;
    return this.saveUnique(() =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.partner.update({
          where: { id },
          data: {
            ...fields,
            ...place,
            ...(ownerNidNo !== undefined && {
              ownerNidNo: this.seal(ownerNidNo),
            }),
          },
          include: partnerInclude,
        });
        const events = [
          dto.type &&
            dto.type !== before.type && {
              event: PartnerEventType.TYPE_CHANGED,
              fromValue: before.type,
              toValue: dto.type,
            },
          dto.tier &&
            dto.tier !== before.tier && {
              event: PartnerEventType.TIER_CHANGED,
              fromValue: before.tier,
              toValue: dto.tier,
            },
        ].filter((e) => !!e);
        if (events.length > 0) {
          await tx.partnerEvent.createMany({
            data: events.map((e) => ({
              ...e,
              partnerId: id,
              actorId: actor.id,
            })),
          });
        }
        await this.audit.record(
          {
            entityType: AuditEntity.Partner,
            entityId: id,
            entityLabel: label(row),
            action: AuditAction.UPDATED,
            before: this.snapshot(before),
            after: this.snapshot(row),
          },
          tx,
        );
        return row;
      }),
    );
  }

  /** Active or inactive; applications move by approve or reject. */
  async setStatus(
    actor: AuthenticatedUser,
    id: string,
    dto: PartnerStatusDto,
  ): Promise<PartnerRow> {
    const before = await this.get(id);
    if (before.type === PartnerType.APPLICATION) {
      throw new BadRequestException(
        'Approve or reject an application instead.',
      );
    }
    if (before.status === dto.status) return before;
    return this.transition(actor, before, {
      data: { status: dto.status },
      event: PartnerEventType.STATUS_CHANGED,
      fromValue: before.status,
      toValue: dto.status,
      note: dto.note ?? null,
    });
  }

  /** A pending (or rejected) application becomes an active partner. */
  async approve(
    actor: AuthenticatedUser,
    id: string,
    dto: ApprovePartnerDto,
  ): Promise<PartnerRow> {
    const before = await this.get(id);
    if (before.type !== PartnerType.APPLICATION) {
      throw new ConflictException({
        code: 'NOT_AN_APPLICATION',
        message: 'This partner is already approved.',
      });
    }
    return this.transition(actor, before, {
      data: {
        type: dto.type,
        status: PartnerStatus.ACTIVE,
        ...(dto.tier && { tier: dto.tier }),
      },
      event: PartnerEventType.APPROVED,
      fromValue: before.status,
      toValue: dto.type,
      note: dto.note ?? null,
    });
  }

  async reject(
    actor: AuthenticatedUser,
    id: string,
    reason: string,
  ): Promise<PartnerRow> {
    const before = await this.get(id);
    if (
      before.type !== PartnerType.APPLICATION ||
      before.status !== PartnerStatus.PENDING
    ) {
      throw new ConflictException({
        code: 'NOT_PENDING',
        message: 'Only a pending application can be rejected.',
      });
    }
    return this.transition(actor, before, {
      data: { status: PartnerStatus.REJECTED },
      event: PartnerEventType.REJECTED,
      fromValue: before.status,
      toValue: PartnerStatus.REJECTED,
      note: reason,
    });
  }

  /** Deletes partners and their files; returns how many. */
  async remove(ids: string[]): Promise<number> {
    const rows = await this.prisma.partner.findMany({
      where: { id: { in: ids } },
    });
    if (rows.length === 0) return 0;
    await this.prisma.$transaction(async (tx) => {
      await tx.partner.deleteMany({
        where: { id: { in: rows.map((r) => r.id) } },
      });
      for (const row of rows) {
        await this.audit.record(
          {
            entityType: AuditEntity.Partner,
            entityId: row.id,
            entityLabel: label(row),
            action: AuditAction.DELETED,
            before: this.snapshot(row),
          },
          tx,
        );
      }
    });
    await this.files.discard(
      ...rows.flatMap((r) => [
        r.logoFileId,
        r.ownerPhotoFileId,
        r.tradeLicenseFileId,
        r.ownerNidFileId,
      ]),
    );
    return rows.length;
  }

  async setFile(
    actor: AuthenticatedUser,
    id: string,
    slot: PartnerFileSlot,
    file: FileToUpload | undefined,
  ): Promise<PartnerRow> {
    const before = await this.get(id);
    const { field, image } = PARTNER_FILE_SLOTS[slot];
    const stored = image
      ? await this.files.storeImage(file, image, actor.id)
      : await this.files.storeDocument(file, actor.id);
    return this.files.replace(stored, before[field], () =>
      this.saveFile(before, slot, stored),
    );
  }

  async removeFile(id: string, slot: PartnerFileSlot): Promise<PartnerRow> {
    const before = await this.get(id);
    const { field } = PARTNER_FILE_SLOTS[slot];
    if (!before[field]) return before;
    const row = await this.saveFile(before, slot, null);
    await this.files.discard(before[field]);
    return row;
  }

  async toDto(
    user: AuthenticatedUser,
    row: PartnerRow,
  ): Promise<Plain<PartnerDto>> {
    const [addressLine, logoUrl, ownerPhotoUrl, tradeLicenseUrl, ownerNidUrl] =
      await Promise.all([
        this.geo.addressLine({ ...row, street: row.address }),
        this.files.link(row.logo, 256),
        this.files.link(row.ownerPhoto, 128),
        this.files.link(row.tradeLicenseFile),
        this.files.link(row.ownerNidFile),
      ]);
    const nid = row.ownerNidNo && this.secrets.openOrPlain(row.ownerNidNo);
    return {
      id: row.id,
      code: row.code,
      type: row.type,
      tier: row.tier,
      status: row.status,
      name: row.name,
      businessName: row.businessName,
      email: row.email,
      primaryPhone: row.primaryPhone,
      secondaryPhone: row.secondaryPhone,
      tradeLicenseNo: row.tradeLicenseNo,
      tinNo: row.tinNo,
      ownerNidNo: hasPermission(user, 'partners:write')
        ? nid
        : maskIdNumber(nid),
      address: row.address,
      district: row.district,
      area: row.area && { id: row.area.id, name: row.area.name },
      addressLine,
      platformUrl: row.platformUrl,
      orderChannel: row.orderChannel,
      note: row.note,
      logoUrl,
      ownerPhotoUrl,
      tradeLicenseUrl,
      ownerNidUrl,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private async transition(
    actor: AuthenticatedUser,
    before: PartnerRow,
    change: {
      data: Prisma.PartnerUpdateInput;
      event: PartnerEventType;
      fromValue: string;
      toValue: string;
      note: string | null;
    },
  ): Promise<PartnerRow> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.partner.update({
        where: { id: before.id },
        data: change.data,
        include: partnerInclude,
      });
      await tx.partnerEvent.create({
        data: {
          partnerId: row.id,
          event: change.event,
          fromValue: change.fromValue,
          toValue: change.toValue,
          note: change.note,
          actorId: actor.id,
        },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Partner,
          entityId: row.id,
          entityLabel: label(row),
          action: AuditAction.UPDATED,
          before: this.snapshot(before),
          after: {
            ...this.snapshot(row),
            ...(change.note && { note: change.note }),
          },
        },
        tx,
      );
      return row;
    });
  }

  private async saveFile(
    before: PartnerRow,
    slot: PartnerFileSlot,
    fileId: string | null,
  ): Promise<PartnerRow> {
    const { field } = PARTNER_FILE_SLOTS[slot];
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.partner.update({
        where: { id: before.id },
        data: { [field]: fileId },
        include: partnerInclude,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Partner,
          entityId: row.id,
          entityLabel: label(row),
          action: AuditAction.UPDATED,
          before: { [slot]: before[field] ? 'set' : null },
          after: {
            [slot]: fileId ? (before[field] ? 'replaced' : 'set') : null,
          },
        },
        tx,
      );
      return row;
    });
  }

  private snapshot(row: Partner): AuditSnapshot {
    return {
      code: row.code,
      type: row.type,
      tier: row.tier,
      status: row.status,
      name: row.name,
      businessName: row.businessName,
      email: row.email,
      primaryPhone: row.primaryPhone,
      secondaryPhone: row.secondaryPhone,
      tradeLicenseNo: row.tradeLicenseNo,
      tinNo: row.tinNo,
      ownerNidNo: maskIdNumber(
        row.ownerNidNo && this.secrets.openOrPlain(row.ownerNidNo),
      ),
      address: row.address,
      districtId: row.districtId,
      areaId: row.areaId,
      platformUrl: row.platformUrl,
      orderChannel: row.orderChannel,
      note: row.note,
    };
  }

  private seal(value: string | null | undefined): string | null {
    return value ? this.secrets.seal(value) : null;
  }

  /** Midnight on the 1st of this month in the business's time zone. */
  private monthStart(): Date {
    const month = todayIn(this.timeZone).toISOString().slice(0, 7);
    return new Date(`${month}-01T00:00:00${utcOffset(this.timeZone)}`);
  }

  private async assertPhoneFree(
    phone: string,
    exceptId?: string,
  ): Promise<void> {
    const existing = await this.prisma.partner.findUnique({
      where: { primaryPhone: phone },
      select: { id: true, code: true, businessName: true },
    });
    if (existing && existing.id !== exceptId) {
      throw new ConflictException({
        code: 'PHONE_EXISTS',
        message: `${phone} already belongs to ${label(existing)}.`,
        existing,
      });
    }
  }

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
          message: 'This phone number was just added to another partner.',
        });
      }
      throw err;
    }
  }
}

export function partnerWhere(query: {
  search?: string;
  type?: PartnerType[];
  status?: PartnerStatus[];
  tier?: PartnerTier[];
  districtId?: number;
  areaId?: number;
}): Prisma.PartnerWhereInput {
  const search = query.search?.trim();
  const digits = search?.replace(/\D/g, '') ?? '';
  const phoneDigits = digits.replace(/^(00)?880/, '').replace(/^0/, '');
  return {
    ...(query.type?.length && { type: { in: query.type } }),
    ...(query.status?.length && { status: { in: query.status } }),
    ...(query.tier?.length && { tier: { in: query.tier } }),
    ...(query.districtId !== undefined && { districtId: query.districtId }),
    ...(query.areaId !== undefined && { areaId: query.areaId }),
    ...(search && {
      OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { businessName: { contains: search, mode: 'insensitive' } },
        { code: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        ...(phoneDigits.length >= 4
          ? [
              { primaryPhone: { contains: phoneDigits } },
              { secondaryPhone: { contains: phoneDigits } },
            ]
          : []),
      ],
    }),
  };
}
