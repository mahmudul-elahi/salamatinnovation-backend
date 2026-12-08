import {
  ConflictException,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { AuditAction, type EliteTier } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { type ImageSlots, slotOf } from '../../catalog/catalog-images.js';
import { isInUse, isUniqueViolation } from '../../catalog/prisma-errors.js';
import { LookupRegistry } from '../../lookups/lookup.registry.js';
import type {
  CreateEliteTierDto,
  EliteTierDto,
  UpdateEliteTierDto,
} from '../dto/loyalty.dto.js';
import { PromotionImages } from '../promotion-images.js';

export const TIER_IMAGES: ImageSlots<'logoFileId' | 'bannerFileId'> = {
  logo: { field: 'logoFileId', label: 'Logo', maxEdge: 320 },
  banner: { field: 'bannerFileId', label: 'Banner', maxEdge: 1600 },
};

@Injectable()
export class EliteTiersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PromotionImages,
    private readonly lookups: LookupRegistry,
  ) {}

  onModuleInit(): void {
    this.lookups.register({
      kind: 'elite-tiers',
      description: 'Elite tiers, lowest first (Laravel customer levels)',
      find: async ({ search, limit, ids }) => {
        const rows = await this.prisma.eliteTier.findMany({
          where: ids
            ? { id: { in: ids } }
            : { name: { contains: search, mode: 'insensitive' } },
          orderBy: { minPoints: 'asc' },
          take: limit,
        });
        return rows.map(({ id, name, minPoints }) => ({
          id,
          label: name,
          minPoints,
        }));
      },
    });
  }

  async list(): Promise<EliteTierDto[]> {
    const rows = await this.prisma.eliteTier.findMany({
      orderBy: { minPoints: 'asc' },
    });
    return rows.map((row) => this.toDto(row));
  }

  async findById(id: string): Promise<EliteTierDto> {
    return this.toDto(await this.load(id));
  }

  async create(dto: CreateEliteTierDto): Promise<EliteTierDto> {
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.eliteTier.create({ data: dto });
        await this.audit.record(
          {
            entityType: AuditEntity.EliteTier,
            entityId: created.id,
            entityLabel: created.name,
            action: AuditAction.CREATED,
            after: snapshot(created),
          },
          tx,
        );
        return created;
      }),
    );
    return this.toDto(row);
  }

  async update(id: string, dto: UpdateEliteTierDto): Promise<EliteTierDto> {
    const current = await this.load(id);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const updated = await tx.eliteTier.update({ where: { id }, data: dto });
        await this.audit.record(
          {
            entityType: AuditEntity.EliteTier,
            entityId: id,
            entityLabel: updated.name,
            action: AuditAction.UPDATED,
            before: snapshot(current),
            after: snapshot(updated),
          },
          tx,
        );
        return updated;
      }),
    );
    return this.toDto(row);
  }

  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.eliteTier.delete({ where: { id } });
        await this.audit.record(
          {
            entityType: AuditEntity.EliteTier,
            entityId: id,
            entityLabel: current.name,
            action: AuditAction.DELETED,
            before: snapshot(current),
          },
          tx,
        );
      });
    } catch (err) {
      if (isInUse(err)) {
        throw new ConflictException(
          `Coupons are for ${current.name} members; change them first.`,
        );
      }
      throw err;
    }
    await this.images.delete(current.logoFileId, current.bannerFileId);
  }

  async setImage(
    id: string,
    key: string,
    buffer: Buffer | null,
  ): Promise<EliteTierDto> {
    const slot = slotOf(TIER_IMAGES, key);
    const current = await this.load(id);
    const row = await this.images.replace(
      { type: AuditEntity.EliteTier, id, label: current.name },
      slot,
      buffer,
      current[slot.field],
      (tx, fileId) =>
        tx.eliteTier.update({ where: { id }, data: { [slot.field]: fileId } }),
    );
    return this.toDto(row);
  }

  private async load(id: string): Promise<EliteTier> {
    const row = await this.prisma.eliteTier.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Elite tier not found.');
    return row;
  }

  private async unique<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          'A tier with this name or number of points already exists.',
        );
      }
      throw err;
    }
  }

  private toDto(row: EliteTier): EliteTierDto {
    return {
      id: row.id,
      name: row.name,
      tagline: row.tagline,
      benefits: row.benefits,
      minPoints: row.minPoints,
      logoUrl: this.images.url(row.logoFileId),
      bannerUrl: this.images.url(row.bannerFileId),
    };
  }
}

const snapshot = (row: EliteTier): AuditSnapshot => ({
  name: row.name,
  tagline: row.tagline,
  benefits: row.benefits,
  minPoints: row.minPoints,
});
