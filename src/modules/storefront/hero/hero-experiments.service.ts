import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AuditAction,
  HeroCampaignStatus,
  HeroEventType,
  HeroVariant,
  Prisma,
  type HeroExperiment,
} from '@prisma/client';
import {
  fromCalendarDate,
  toCalendarDate,
  todayIn,
} from '../../../common/time/calendar-date.js';
import type { Env } from '../../../config/env.schema.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import type { AuditSnapshot } from '../../audit/audit.service.js';
import { AuditService } from '../../audit/audit.service.js';
import type {
  HeroArmDto,
  HeroEventsDto,
  HeroEventsResultDto,
  HeroExperimentDto,
  HeroStatsDto,
  HeroStatsQueryDto,
  StartHeroExperimentDto,
} from './hero.dto.js';

const ARM = { select: { id: true, name: true } } as const;
const WITH_ARMS = { campaignA: ARM, campaignB: ARM } as const;
type Row = Prisma.HeroExperimentGetPayload<{ include: typeof WITH_ARMS }>;
type Counts = Record<HeroEventType, number>;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Days the stats cover by default. */
const DEFAULT_DAYS = 30;
const CLICKS: HeroEventType[] = [
  HeroEventType.CTA_CLICK,
  HeroEventType.HOTSPOT_CLICK,
  HeroEventType.COUPON_CLICK,
];

/** A/B tests of the hero, and the storefront's event counts. */
@Injectable()
export class HeroExperimentsService {
  private readonly timeZone: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    config: ConfigService<Env, true>,
  ) {
    this.timeZone = config.get('APP_TIMEZONE', { infer: true });
  }

  async list(): Promise<HeroExperimentDto[]> {
    const rows = await this.prisma.heroExperiment.findMany({
      include: WITH_ARMS,
      orderBy: { startedAt: 'desc' },
    });
    rows.sort(
      (a, b) => Number(a.stoppedAt !== null) - Number(b.stoppedAt !== null),
    );
    return Promise.all(rows.map((row) => this.dto(row)));
  }

  /** Starts an A/B test of two published campaigns; one per placement. */
  async start(dto: StartHeroExperimentDto): Promise<HeroExperimentDto> {
    if (dto.campaignAId === dto.campaignBId) {
      throw new BadRequestException('Pick two different campaigns.');
    }
    const arms = await this.prisma.heroCampaign.findMany({
      where: { id: { in: [dto.campaignAId, dto.campaignBId] } },
      select: { id: true, placement: true, status: true, published: true },
    });
    if (arms.length !== 2) {
      throw new NotFoundException('No hero campaign with one of these IDs.');
    }
    if (
      arms.some(
        (c) => c.published === null || c.status === HeroCampaignStatus.ARCHIVED,
      )
    ) {
      throw new BadRequestException('Both campaigns must be published first.');
    }
    if (arms[0]!.placement !== arms[1]!.placement) {
      throw new BadRequestException(
        'Both campaigns must be for the same placement.',
      );
    }
    const placement = arms[0]!.placement;
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.heroExperiment.create({
          data: {
            placement,
            campaignAId: dto.campaignAId,
            campaignBId: dto.campaignBId,
            splitA: dto.splitA ?? 50,
          },
          include: WITH_ARMS,
        });
        await this.record(tx, created, AuditAction.CREATED, null);
        return created;
      });
      return this.dto(row);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'An A/B test is already running on this placement. Stop it first.',
        );
      }
      throw err;
    }
  }

  /** Stops the test; its numbers stay. */
  async stop(id: string): Promise<HeroExperimentDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await tx.heroExperiment.findUnique({
        where: { id },
        include: WITH_ARMS,
      });
      if (!current) throw new NotFoundException('No A/B test with this ID.');
      if (current.stoppedAt) return current;
      const updated = await tx.heroExperiment.update({
        where: { id },
        data: { stoppedAt: new Date() },
        include: WITH_ARMS,
      });
      await this.record(tx, updated, AuditAction.UPDATED, current);
      return updated;
    });
    return this.dto(row);
  }

  /** Daily numbers of one campaign. */
  async stats(
    campaignId: string,
    query: HeroStatsQueryDto,
  ): Promise<HeroStatsDto> {
    const found = await this.prisma.heroCampaign.count({
      where: { id: campaignId },
    });
    if (!found) throw new NotFoundException('No hero campaign with this ID.');
    const to = query.to ? fromCalendarDate(query.to) : todayIn(this.timeZone);
    const from = query.from
      ? fromCalendarDate(query.from)
      : new Date(to.getTime() - (DEFAULT_DAYS - 1) * DAY_MS);
    if (from > to) throw new BadRequestException('from must not be after to.');
    const rows = await this.prisma.heroStat.findMany({
      where: { campaignId, day: { gte: from, lte: to } },
      orderBy: [{ day: 'asc' }, { variant: 'asc' }],
    });
    const totals = emptyCounts();
    const days = new Map<
      string,
      { day: string; variant: HeroVariant; counts: Counts }
    >();
    for (const row of rows) {
      const day = toCalendarDate(row.day);
      const key = `${day}:${row.variant}`;
      const entry = days.get(key) ?? {
        day,
        variant: row.variant,
        counts: emptyCounts(),
      };
      entry.counts[row.event] += row.count;
      totals[row.event] += row.count;
      days.set(key, entry);
    }
    return {
      from: toCalendarDate(from),
      to: toCalendarDate(to),
      totals,
      days: [...days.values()],
    };
  }

  /**
   * Counts the storefront's hero events (impressions and clicks) per
   * campaign, arm and day. Events for unknown campaigns are dropped.
   */
  async countEvents(dto: HeroEventsDto): Promise<HeroEventsResultDto> {
    const ids = [...new Set(dto.events.map((e) => e.campaignId))];
    const known = new Set(
      (
        await this.prisma.heroCampaign.findMany({
          where: { id: { in: ids } },
          select: { id: true },
        })
      ).map((c) => c.id),
    );
    const groups = new Map<
      string,
      {
        campaignId: string;
        variant: HeroVariant;
        event: HeroEventType;
        count: number;
      }
    >();
    let accepted = 0;
    for (const e of dto.events) {
      if (!known.has(e.campaignId)) continue;
      accepted++;
      const variant = e.variant ? HeroVariant[e.variant] : HeroVariant.NONE;
      const key = `${e.campaignId}:${variant}:${e.event}`;
      const group = groups.get(key) ?? {
        campaignId: e.campaignId,
        variant,
        event: e.event,
        count: 0,
      };
      group.count++;
      groups.set(key, group);
    }
    if (groups.size) {
      const day = todayIn(this.timeZone);
      const values = [...groups.values()].map(
        (g) =>
          Prisma.sql`(${g.campaignId}, ${g.variant}::"HeroVariant", ${day}::date, ${g.event}::"HeroEventType", ${g.count})`,
      );
      // One statement, so concurrent batches add up instead of racing.
      await this.prisma.$executeRaw`
        INSERT INTO "hero_stats" ("campaignId", "variant", "day", "event", "count")
        VALUES ${Prisma.join(values)}
        ON CONFLICT ("campaignId", "variant", "day", "event")
        DO UPDATE SET "count" = "hero_stats"."count" + EXCLUDED."count"`;
    }
    return { accepted, ignored: dto.events.length - accepted };
  }

  // ----------------------------------------------------------------- helpers

  private async dto(row: Row): Promise<HeroExperimentDto> {
    const from = todayIn(this.timeZone, row.startedAt);
    const to = todayIn(this.timeZone, row.stoppedAt ?? new Date());
    const [a, b] = await Promise.all([
      this.arm(row.campaignA, HeroVariant.A, from, to),
      this.arm(row.campaignB, HeroVariant.B, from, to),
    ]);
    return {
      id: row.id,
      placement: row.placement,
      splitA: row.splitA,
      startedAt: row.startedAt,
      stoppedAt: row.stoppedAt,
      a,
      b,
    };
  }

  private async arm(
    campaign: { id: string; name: string },
    variant: HeroVariant,
    from: Date,
    to: Date,
  ): Promise<HeroArmDto> {
    const sums = await this.prisma.heroStat.groupBy({
      by: ['event'],
      where: { campaignId: campaign.id, variant, day: { gte: from, lte: to } },
      _sum: { count: true },
    });
    const counts = emptyCounts();
    for (const s of sums) counts[s.event] = s._sum.count ?? 0;
    const clicks = CLICKS.reduce((sum, event) => sum + counts[event], 0);
    const impressions = counts[HeroEventType.IMPRESSION];
    return {
      campaign,
      counts,
      clickRate: impressions
        ? Math.round((clicks / impressions) * 1000) / 10
        : null,
    };
  }

  private record(
    tx: Prisma.TransactionClient,
    row: Row,
    action: AuditAction,
    before: Row | null,
  ): Promise<void> {
    return this.audit.record(
      {
        entityType: AuditEntity.HeroExperiment,
        entityId: row.id,
        entityLabel: `${row.campaignA.name} vs ${row.campaignB.name}`,
        action,
        before: before ? snapshot(before) : undefined,
        after: snapshot(row),
      },
      tx,
    );
  }
}

const emptyCounts = (): Counts =>
  Object.fromEntries(Object.values(HeroEventType).map((e) => [e, 0])) as Counts;

const snapshot = (row: HeroExperiment): AuditSnapshot => ({
  placement: row.placement,
  campaignAId: row.campaignAId,
  campaignBId: row.campaignBId,
  splitA: row.splitA,
  stoppedAt: row.stoppedAt?.toISOString() ?? null,
});
