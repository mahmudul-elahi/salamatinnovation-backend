import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma, type HeroTemplate } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import type { AuditSnapshot } from '../../audit/audit.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { checkContent } from './hero-campaigns.service.js';
import { contentSummary } from './hero-rules.js';
import type {
  CreateHeroTemplateDto,
  HeroTemplateDto,
  HeroTemplateSummaryDto,
  UpdateHeroTemplateDto,
} from './hero.dto.js';

const ORDER = [
  { sortOrder: 'asc' },
  { name: 'asc' },
] satisfies Prisma.HeroTemplateOrderByWithRelationInput[];

/** The starters the studio offers for new campaigns. */
@Injectable()
export class HeroTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<HeroTemplateSummaryDto[]> {
    const rows = await this.prisma.heroTemplate.findMany({ orderBy: ORDER });
    return rows.map(summary);
  }

  async get(id: string): Promise<HeroTemplateDto> {
    const row = await this.load(id);
    return { ...summary(row), content: row.content as Record<string, unknown> };
  }

  async create(dto: CreateHeroTemplateDto): Promise<HeroTemplateDto> {
    let content: unknown = dto.content;
    let schemaVersion = dto.schemaVersion;
    if (dto.campaignId) {
      const campaign = await this.prisma.heroCampaign.findUnique({
        where: { id: dto.campaignId },
        select: { draft: true, schemaVersion: true },
      });
      if (!campaign)
        throw new NotFoundException('No hero campaign with this ID.');
      content = campaign.draft;
      schemaVersion = campaign.schemaVersion;
    }
    checkContent(content, 'content');
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.heroTemplate.create({
        data: {
          name: dto.name,
          description: dto.description ?? '',
          thumbnailUrl: dto.thumbnailUrl ?? null,
          sortOrder: dto.sortOrder ?? 0,
          schemaVersion: schemaVersion!,
          content: content as Prisma.InputJsonObject,
        },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.HeroTemplate,
          entityId: created.id,
          entityLabel: created.name,
          action: AuditAction.CREATED,
          after: snapshot(created),
        },
        tx,
      );
      return created;
    });
    return this.get(row.id);
  }

  async update(
    id: string,
    dto: UpdateHeroTemplateDto,
  ): Promise<HeroTemplateDto> {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      const updated = await tx.heroTemplate.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
          thumbnailUrl: dto.thumbnailUrl,
          sortOrder: dto.sortOrder,
        },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.HeroTemplate,
          entityId: id,
          entityLabel: updated.name,
          action: AuditAction.UPDATED,
          before: snapshot(current),
          after: snapshot(updated),
        },
        tx,
      );
    });
    return this.get(id);
  }

  /** Campaigns made from it keep their content; they just lose the link. */
  async remove(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      await tx.heroTemplate.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.HeroTemplate,
          entityId: id,
          entityLabel: current.name,
          action: AuditAction.DELETED,
          before: snapshot(current),
        },
        tx,
      );
    });
  }

  private async load(
    id: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<HeroTemplate> {
    const row = await db.heroTemplate.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('No hero template with this ID.');
    return row;
  }
}

const summary = (row: HeroTemplate): HeroTemplateSummaryDto => ({
  id: row.id,
  name: row.name,
  description: row.description,
  thumbnailUrl: row.thumbnailUrl,
  schemaVersion: row.schemaVersion,
  ...contentSummary(row.content),
  sortOrder: row.sortOrder,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const snapshot = (row: HeroTemplate): AuditSnapshot => ({
  name: row.name,
  description: row.description,
  thumbnailUrl: row.thumbnailUrl,
  sortOrder: row.sortOrder,
});
