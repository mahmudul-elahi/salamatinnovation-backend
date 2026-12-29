import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuditAction,
  HeroCampaignStatus,
  HeroPlacement,
  Prisma,
  type HeroCampaign,
} from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { RequestContext } from '../../../common/context/request-context.js';
import type { Env } from '../../../config/env.schema.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import type { AuditSnapshot } from '../../audit/audit.service.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  contentProblem,
  contentReferences,
  contentSummary,
  displayStatus,
  hasUnpublishedChanges,
  pickLive,
  scheduleConflict,
  type CampaignTimes,
} from './hero-rules.js';
import type {
  CreateHeroCampaignDto,
  CreateHeroSnapshotDto,
  HeroCampaignDto,
  HeroCampaignListDto,
  HeroCampaignQueryDto,
  HeroCampaignSummaryDto,
  HeroMissingReferencesDto,
  HeroPreviewLinkDto,
  HeroPreviewQueryDto,
  HeroSnapshotDetailsDto,
  HeroSnapshotDto,
  PublicHeroCampaignDto,
  PublicHeroDto,
  PublishedHeroCampaignDto,
  SaveHeroDraftDto,
  ScheduleHeroCampaignDto,
} from './hero.dto.js';

const USER = { select: { id: true, name: true } } as const;
const WITH_USERS = { createdBy: USER, updatedBy: USER } as const;
type Row = Prisma.HeroCampaignGetPayload<{ include: typeof WITH_USERS }>;
type Tx = Prisma.TransactionClient;

/** How long a preview link works. */
const PREVIEW_TTL_SECONDS = 24 * 60 * 60;

/**
 * The storefront's home hero campaigns, built in the frontend's Slider
 * Studio: drafts, publishing, schedules, snapshots and the live campaign.
 */
@Injectable()
export class HeroCampaignsService {
  private readonly secret: string;
  private readonly timeZone: string;
  private readonly previewPage?: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    config: ConfigService<Env, true>,
  ) {
    this.secret = config.get('JWT_SECRET', { infer: true });
    this.timeZone = config.get('APP_TIMEZONE', { infer: true });
    this.previewPage = config.get('HERO_PREVIEW_URL', { infer: true });
  }

  // --------------------------------------------------------------- campaigns

  async list(query: HeroCampaignQueryDto): Promise<HeroCampaignListDto> {
    const placement = query.placement ?? HeroPlacement.HOME_HERO;
    const now = new Date();
    const [rows, experiment] = await Promise.all([
      this.prisma.heroCampaign.findMany({
        where: { placement },
        include: WITH_USERS,
        orderBy: { updatedAt: 'desc' },
      }),
      this.runningExperiment(placement),
    ]);
    const live = pickLive(rows.map(times), now);
    const all = rows.map((row) =>
      this.summary(row, experiment, live?.id ?? null, now),
    );
    const count = (statuses: string[]) =>
      all.filter((item) => statuses.includes(item.displayStatus)).length;
    const search = query.search?.toLowerCase();
    return {
      items: all
        .filter(
          (item) =>
            (!query.status || item.status === query.status) &&
            (!search || item.name.toLowerCase().includes(search)),
        )
        .slice(0, query.limit),
      liveCampaignId: live?.id ?? null,
      kpis: {
        active: count(['LIVE', 'PUBLISHED']),
        scheduled: count(['SCHEDULED']),
        drafts: count(['DRAFT']),
      },
    };
  }

  async get(id: string): Promise<HeroCampaignDto> {
    const row = await this.load(id);
    const now = new Date();
    const [siblings, experiment] = await Promise.all([
      this.prisma.heroCampaign.findMany({
        where: { placement: row.placement },
        select: TIMES,
      }),
      this.runningExperiment(row.placement),
    ]);
    const live = pickLive(siblings.map(times), now);
    return {
      ...this.summary(row, experiment, live?.id ?? null, now),
      draft: row.draft as Record<string, unknown>,
      published: row.published as Record<string, unknown> | null,
    };
  }

  async create(dto: CreateHeroCampaignDto): Promise<HeroCampaignDto> {
    let draft = dto.draft;
    let schemaVersion = dto.schemaVersion;
    if (dto.templateId) {
      const template = await this.prisma.heroTemplate.findUnique({
        where: { id: dto.templateId },
      });
      if (!template)
        throw new NotFoundException('No hero template with this ID.');
      if (draft === undefined) {
        draft = template.content as Record<string, unknown>;
        schemaVersion = template.schemaVersion;
      }
    }
    checkContent(draft, 'draft');
    const actorId = actor();
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.heroCampaign.create({
        data: {
          name: dto.name,
          placement: dto.placement ?? HeroPlacement.HOME_HERO,
          schemaVersion: schemaVersion!,
          draft: draft as Prisma.InputJsonObject,
          templateId: dto.templateId ?? null,
          createdById: actorId,
          updatedById: actorId,
        },
      });
      await this.record(tx, created, AuditAction.CREATED, null);
      return created;
    });
    return this.get(row.id);
  }

  async rename(id: string, name: string): Promise<HeroCampaignDto> {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      const updated = await tx.heroCampaign.update({
        where: { id },
        data: { name, updatedById: actor() },
      });
      await this.record(tx, updated, AuditAction.UPDATED, current);
    });
    return this.get(id);
  }

  /** Deletes the campaign with its snapshots, stats and A/B tests. */
  async remove(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      await tx.heroCampaign.delete({ where: { id } });
      await this.record(tx, current, AuditAction.DELETED, current);
    });
  }

  /**
   * Saves the studio's draft. Only a save from the current version passes,
   * so a second editor's stale copy never overwrites the first one's work.
   * Not audited: the studio saves often, and the storefront does not change.
   */
  async saveDraft(id: string, dto: SaveHeroDraftDto): Promise<HeroCampaignDto> {
    checkContent(dto.draft, 'draft');
    if (dto.templateId) await this.templateExists(dto.templateId);
    const { count } = await this.prisma.heroCampaign.updateMany({
      where: { id, version: dto.version },
      data: {
        draft: dto.draft as Prisma.InputJsonObject,
        schemaVersion: dto.schemaVersion,
        templateId: dto.templateId,
        version: { increment: 1 },
        updatedById: actor(),
      },
    });
    if (count === 0) {
      const current = await this.load(id);
      throw new ConflictException(
        `The campaign was saved by someone else (version ${current.version}, yours is ${dto.version}). Reload it before saving.`,
      );
    }
    return this.get(id);
  }

  /** Puts the draft on the storefront now, with no schedule. */
  async publish(id: string): Promise<PublishedHeroCampaignDto> {
    const published = await this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      const updated = await tx.heroCampaign.update({
        where: { id },
        data: {
          published: current.draft as Prisma.InputJsonValue,
          status: HeroCampaignStatus.PUBLISHED,
          startsAt: null,
          endsAt: null,
          publishedAt: new Date(),
          updatedById: actor(),
        },
      });
      await this.record(tx, updated, AuditAction.UPDATED, current);
      return updated.published;
    });
    return {
      ...(await this.get(id)),
      missingReferences: await this.missingReferences(published),
    };
  }

  /**
   * Publishes the draft for a window: refused when another scheduled
   * campaign of the placement overlaps it (ends included).
   */
  async schedule(
    id: string,
    dto: ScheduleHeroCampaignDto,
  ): Promise<PublishedHeroCampaignDto> {
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : null;
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : null;
    if (!startsAt && !endsAt) {
      throw new BadRequestException('Pick a start or an end.');
    }
    if (startsAt && endsAt && endsAt <= startsAt) {
      throw new BadRequestException('The end must be after the start.');
    }
    const published = await this.serializable(async (tx) => {
      const current = await this.load(id, tx);
      const others = await tx.heroCampaign.findMany({
        where: { placement: current.placement, id: { not: id } },
        select: { ...TIMES, name: true },
      });
      const clash = scheduleConflict(
        others.map((o) => ({ ...times(o), name: o.name })),
        id,
        startsAt,
        endsAt,
      );
      if (clash) {
        throw new ConflictException(
          `It overlaps "${clash.name}", already scheduled for this placement.`,
        );
      }
      const updated = await tx.heroCampaign.update({
        where: { id },
        data: {
          published: current.draft as Prisma.InputJsonValue,
          status: HeroCampaignStatus.SCHEDULED,
          startsAt,
          endsAt,
          publishedAt: new Date(),
          updatedById: actor(),
        },
      });
      await this.record(tx, updated, AuditAction.UPDATED, current);
      return updated.published;
    });
    return {
      ...(await this.get(id)),
      missingReferences: await this.missingReferences(published),
    };
  }

  /**
   * Takes the campaign off the storefront and stops its A/B test. Publishing
   * or scheduling it again brings it back.
   */
  async archive(id: string): Promise<HeroCampaignDto> {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      const updated = await tx.heroCampaign.update({
        where: { id },
        data: {
          status: HeroCampaignStatus.ARCHIVED,
          startsAt: null,
          endsAt: null,
          updatedById: actor(),
        },
      });
      await tx.heroExperiment.updateMany({
        where: {
          stoppedAt: null,
          OR: [{ campaignAId: id }, { campaignBId: id }],
        },
        data: { stoppedAt: new Date() },
      });
      await this.record(tx, updated, AuditAction.UPDATED, current);
    });
    return this.get(id);
  }

  // --------------------------------------------------------------- snapshots

  async snapshots(campaignId: string): Promise<HeroSnapshotDto[]> {
    await this.load(campaignId);
    const rows = await this.prisma.heroSnapshot.findMany({
      where: { campaignId },
      orderBy: { createdAt: 'desc' },
      include: { createdBy: USER },
    });
    return rows.map(snapshotDto);
  }

  async snapshot(
    campaignId: string,
    snapshotId: string,
  ): Promise<HeroSnapshotDetailsDto> {
    const row = await this.loadSnapshot(campaignId, snapshotId);
    return {
      ...snapshotDto(row),
      content: row.content as Record<string, unknown>,
    };
  }

  /** Saves the current draft under a name. */
  async saveSnapshot(
    campaignId: string,
    dto: CreateHeroSnapshotDto,
  ): Promise<HeroSnapshotDto> {
    const campaign = await this.load(campaignId);
    const row = await this.prisma.heroSnapshot.create({
      data: {
        campaignId,
        name: dto.name || `Snapshot ${stamp(new Date(), this.timeZone)}`,
        schemaVersion: campaign.schemaVersion,
        content: campaign.draft as Prisma.InputJsonValue,
        createdById: actor(),
      },
      include: { createdBy: USER },
    });
    return snapshotDto(row);
  }

  /** Makes the snapshot the draft again (a new version). */
  async restoreSnapshot(
    campaignId: string,
    snapshotId: string,
  ): Promise<HeroCampaignDto> {
    const snapshot = await this.loadSnapshot(campaignId, snapshotId);
    await this.prisma.heroCampaign.update({
      where: { id: campaignId },
      data: {
        draft: snapshot.content as Prisma.InputJsonValue,
        schemaVersion: snapshot.schemaVersion,
        version: { increment: 1 },
        updatedById: actor(),
      },
    });
    return this.get(campaignId);
  }

  async removeSnapshot(campaignId: string, snapshotId: string): Promise<void> {
    await this.loadSnapshot(campaignId, snapshotId);
    await this.prisma.heroSnapshot.delete({ where: { id: snapshotId } });
  }

  // ----------------------------------------------------------------- preview

  /** A link that shows the draft or published content without signing in. */
  async previewLink(
    id: string,
    source: 'DRAFT' | 'PUBLISHED',
  ): Promise<HeroPreviewLinkDto> {
    const campaign = await this.load(id);
    if (source === 'PUBLISHED' && campaign.published === null) {
      throw new BadRequestException('The campaign is not published yet.');
    }
    const expires = Math.floor(Date.now() / 1000) + PREVIEW_TTL_SECONDS;
    const token = this.sign(id, source, expires);
    const query = `source=${source}&expires=${expires}&token=${token}`;
    const page = this.previewPage?.replace(/\{id\}|%7Bid%7D/, id);
    return {
      path: `/api/storefront/hero/preview/${id}?${query}`,
      url: page ? `${page}${page.includes('?') ? '&' : '?'}${query}` : null,
      source,
      expires,
      token,
      expiresAt: new Date(expires * 1000),
    };
  }

  async preview(
    id: string,
    query: HeroPreviewQueryDto,
  ): Promise<PublicHeroCampaignDto> {
    const wanted = Buffer.from(this.sign(id, query.source, query.expires));
    const given = Buffer.from(query.token);
    const valid =
      given.length === wanted.length && timingSafeEqual(given, wanted);
    if (!valid || query.expires * 1000 < Date.now()) {
      throw new ForbiddenException('This preview link is not valid any more.');
    }
    const row = await this.prisma.heroCampaign.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('No hero campaign with this ID.');
    const content = query.source === 'DRAFT' ? row.draft : row.published;
    if (content === null) {
      throw new NotFoundException('The campaign is not published yet.');
    }
    return publicCampaign(row, content);
  }

  // ------------------------------------------------------------------ public

  /** What the storefront shows in a placement now. */
  async live(placement: HeroPlacement): Promise<PublicHeroDto> {
    const experiment = await this.runningExperiment(placement);
    if (experiment) {
      const arms = await this.prisma.heroCampaign.findMany({
        where: { id: { in: [experiment.campaignAId, experiment.campaignBId] } },
      });
      const a = arms.find((c) => c.id === experiment.campaignAId);
      const b = arms.find((c) => c.id === experiment.campaignBId);
      if (a?.published && b?.published) {
        return {
          experiment: {
            id: experiment.id,
            splitA: experiment.splitA,
            a: publicCampaign(a, a.published),
            b: publicCampaign(b, b.published),
          },
          campaign: null,
        };
      }
    }
    const rows = await this.prisma.heroCampaign.findMany({
      where: {
        placement,
        published: { not: Prisma.AnyNull },
        status: { not: HeroCampaignStatus.ARCHIVED },
      },
      select: TIMES,
    });
    const live = pickLive(rows.map(times), new Date());
    if (!live) return { experiment: null, campaign: null };
    const row = await this.prisma.heroCampaign.findUniqueOrThrow({
      where: { id: live.id },
    });
    return { experiment: null, campaign: publicCampaign(row, row.published!) };
  }

  // ----------------------------------------------------------------- helpers

  private summary(
    row: Row,
    experiment: { campaignAId: string; campaignBId: string } | null,
    liveId: string | null,
    now: Date,
  ): HeroCampaignSummaryDto {
    const abVariant =
      experiment?.campaignAId === row.id
        ? 'A'
        : experiment?.campaignBId === row.id
          ? 'B'
          : null;
    // While an A/B test runs, its two arms are what the storefront shows.
    const isLive = abVariant !== null || (!experiment && row.id === liveId);
    return {
      id: row.id,
      name: row.name,
      placement: row.placement,
      status: row.status,
      displayStatus: displayStatus(times(row), isLive, now),
      abVariant,
      schemaVersion: row.schemaVersion,
      schedule: { startsAt: row.startsAt, endsAt: row.endsAt },
      publishedAt: row.publishedAt,
      templateId: row.templateId,
      version: row.version,
      hasUnpublishedChanges: hasUnpublishedChanges(row.draft, row.published),
      ...contentSummary(row.draft),
      createdAt: row.createdAt,
      createdBy: row.createdBy,
      updatedAt: row.updatedAt,
      updatedBy: row.updatedBy,
    };
  }

  /** The placement's running A/B test, when both arms are published. */
  private async runningExperiment(placement: HeroPlacement) {
    const experiment = await this.prisma.heroExperiment.findFirst({
      where: { placement, stoppedAt: null },
      include: {
        campaignA: { select: { published: true } },
        campaignB: { select: { published: true } },
      },
    });
    if (!experiment?.campaignA.published || !experiment.campaignB.published) {
      return null;
    }
    return experiment;
  }

  private async missingReferences(
    content: Prisma.JsonValue,
  ): Promise<HeroMissingReferencesDto> {
    const refs = contentReferences(content);
    const [products, variants, coupons] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: refs.productIds }, deletedAt: null },
        select: { id: true },
      }),
      this.prisma.productVariant.findMany({
        where: { id: { in: refs.variantIds } },
        select: { id: true },
      }),
      this.prisma.coupon.findMany({
        where: { id: { in: refs.couponIds } },
        select: { id: true },
      }),
    ]);
    const missing = (ids: string[], found: { id: string }[]) => {
      const have = new Set(found.map((f) => f.id));
      return ids.filter((id) => !have.has(id));
    };
    return {
      productIds: missing(refs.productIds, products),
      variantIds: missing(refs.variantIds, variants),
      couponIds: missing(refs.couponIds, coupons),
    };
  }

  private sign(id: string, source: string, expires: number): string {
    return createHmac('sha256', this.secret)
      .update(`hero-preview:${id}:${source}:${expires}`)
      .digest('hex');
  }

  private async templateExists(id: string): Promise<void> {
    const found = await this.prisma.heroTemplate.count({ where: { id } });
    if (!found) throw new NotFoundException('No hero template with this ID.');
  }

  private async load(id: string, db: Tx = this.prisma): Promise<Row> {
    const row = await db.heroCampaign.findUnique({
      where: { id },
      include: WITH_USERS,
    });
    if (!row) throw new NotFoundException('No hero campaign with this ID.');
    return row;
  }

  private async loadSnapshot(campaignId: string, snapshotId: string) {
    const row = await this.prisma.heroSnapshot.findFirst({
      where: { id: snapshotId, campaignId },
      include: { createdBy: USER },
    });
    if (!row) throw new NotFoundException('No snapshot with this ID.');
    return row;
  }

  private record(
    tx: Tx,
    row: HeroCampaign,
    action: AuditAction,
    before: HeroCampaign | null,
  ): Promise<void> {
    return this.audit.record(
      {
        entityType: AuditEntity.HeroCampaign,
        entityId: row.id,
        entityLabel: row.name,
        action,
        before: before ? auditSnapshot(before) : undefined,
        after: action === AuditAction.DELETED ? undefined : auditSnapshot(row),
      },
      tx,
    );
  }

  /** Serializable, retried once, so two schedules cannot both pass the check. */
  private async serializable<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(work, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (err) {
        const conflict =
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2034';
        if (!conflict || attempt >= 2) throw err;
      }
    }
  }
}

const TIMES = {
  id: true,
  status: true,
  published: true,
  publishedAt: true,
  startsAt: true,
  endsAt: true,
} as const;

function times(row: {
  id: string;
  status: HeroCampaignStatus;
  published: Prisma.JsonValue;
  publishedAt: Date | null;
  startsAt: Date | null;
  endsAt: Date | null;
}): CampaignTimes {
  return {
    id: row.id,
    status: row.status,
    hasPublished: row.published !== null,
    publishedAt: row.publishedAt,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
  };
}

function publicCampaign(
  row: HeroCampaign,
  content: Prisma.JsonValue,
): PublicHeroCampaignDto {
  return {
    id: row.id,
    name: row.name,
    schemaVersion: row.schemaVersion,
    content: content as Record<string, unknown>,
    publishedAt: row.publishedAt,
    schedule: { startsAt: row.startsAt, endsAt: row.endsAt },
  };
}

function snapshotDto(row: {
  id: string;
  name: string;
  schemaVersion: number;
  createdAt: Date;
  createdBy: { id: string; name: string } | null;
}): HeroSnapshotDto {
  return {
    id: row.id,
    name: row.name,
    schemaVersion: row.schemaVersion,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
  };
}

const auditSnapshot = (row: HeroCampaign): AuditSnapshot => ({
  name: row.name,
  status: row.status,
  startsAt: row.startsAt?.toISOString() ?? null,
  endsAt: row.endsAt?.toISOString() ?? null,
  publishedAt: row.publishedAt?.toISOString() ?? null,
});

/** Refuses content whose envelope is wrong. */
export function checkContent(content: unknown, field: string): void {
  const problem = contentProblem(content);
  if (problem) throw new BadRequestException(`${field} ${problem}.`);
}

const actor = (): string | null => RequestContext.current()?.actorId ?? null;

/** "09 Dec 2026, 18:30", as the studio names snapshots. */
function stamp(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}
