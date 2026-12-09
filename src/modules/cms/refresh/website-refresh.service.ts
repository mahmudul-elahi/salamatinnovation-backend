import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { OnOneInstance } from '@nestjs/locks';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  AUDIT_RECORDED_EVENT,
  type AuditRecordedEvent,
} from '../../audit/audit.service.js';
import { CatalogEvent } from '../../catalog/catalog.events.js';
import {
  InventoryEvent,
  type StockChangedEvent,
} from '../../inventory/inventory.events.js';
import {
  ORDER_STATUS_EVENT,
  type OrderStatusEvent,
} from '../../orders/orders.events.js';
import { ORDERS_SETTINGS } from '../../settings/definitions/orders.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import {
  productRefreshes,
  REFRESH_RULES,
  type RefreshJob,
  WEBSITE_REFRESH_QUEUE,
} from './refresh.js';

/** Collects changes of one save (and lets it commit) before asking. */
const DELAY = 5000;
const TIMEOUT = 5000;

/**
 * Tells the website which of its saved pages changed (Laravel
 * RevalidatesFrontendTrait). Every audited change passes by here, so no
 * module has to think of it. Off until orders.websiteRefreshSecret is set.
 */
@Injectable()
export class WebsiteRefresh {
  private readonly logger = new Logger(WebsiteRefresh.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    @InjectQueue(WEBSITE_REFRESH_QUEUE)
    private readonly queue: Queue<RefreshJob>,
  ) {}

  @OnEvent(AUDIT_RECORDED_EVENT)
  async onRecord({ entityType, entityId }: AuditRecordedEvent): Promise<void> {
    const rule = REFRESH_RULES[entityType];
    if (!rule) return;
    await this.run(async () => {
      const hasSlug = entityId && rule.slug;
      return [
        {
          type: rule.type,
          // Now: a deleted record is still there until it is committed.
          slug: hasSlug
            ? ((await rule.slug!(this.prisma, entityId)) ?? null)
            : null,
          record: hasSlug ? { entityType, id: entityId } : undefined,
        },
      ];
    });
  }

  @OnEvent(CatalogEvent.ProductChanged)
  async onProduct({ productId }: { productId: string }): Promise<void> {
    await this.run(() => this.products({ id: productId }));
  }

  @OnEvent(InventoryEvent.StockChanged)
  async onStock({ variantIds }: StockChangedEvent): Promise<void> {
    await this.run(() =>
      this.products({
        isOnline: true,
        variants: { some: { id: { in: variantIds } } },
      }),
    );
  }

  /** Goods are set aside for an order, or free again. */
  @OnEvent(ORDER_STATUS_EVENT)
  async onOrder({ orderId }: OrderStatusEvent): Promise<void> {
    await this.run(() =>
      this.products({
        isOnline: true,
        variants: { some: { orderItems: { some: { orderId } } } },
      }),
    );
  }

  @OnEvent(CatalogEvent.CategoryChanged)
  async onCategory({ categoryId }: { categoryId: string | null }) {
    await this.run(async () => [
      {
        type: 'category',
        slug: categoryId
          ? ((
              await this.prisma.category.findUnique({
                where: { id: categoryId },
              })
            )?.slug ?? null)
          : null,
      },
    ]);
  }

  @OnEvent(CatalogEvent.BrandChanged)
  async onBrand({ brandId }: { brandId: string | null }) {
    await this.run(async () => [
      {
        type: 'brand',
        slug: brandId
          ? ((await this.prisma.brand.findUnique({ where: { id: brandId } }))
              ?.slug ?? null)
          : null,
      },
    ]);
  }

  /** An offer that starts or ends changes prices without being saved. */
  @Cron(CronExpression.EVERY_MINUTE, { name: 'website-offers' })
  @OnOneInstance({ key: 'website:offers' })
  async offers(): Promise<void> {
    const now = new Date();
    const lately = { gte: new Date(now.getTime() - 90_000), lte: now };
    await this.run(async () => {
      const rows = await this.prisma.offer.findMany({
        where: {
          isActive: true,
          OR: [{ startsAt: lately }, { endsAt: lately }],
        },
        select: { slug: true },
      });
      return rows.map(({ slug }) => ({ type: 'offer', slug }));
    });
  }

  /** A scheduled hero campaign that starts or ends changes the home page. */
  @Cron(CronExpression.EVERY_MINUTE, { name: 'website-hero' })
  @OnOneInstance({ key: 'website:hero' })
  async heroes(): Promise<void> {
    const now = new Date();
    const lately = { gte: new Date(now.getTime() - 90_000), lte: now };
    await this.run(async () => {
      const crossed = await this.prisma.heroCampaign.count({
        where: {
          status: 'SCHEDULED',
          OR: [{ startsAt: lately }, { endsAt: lately }],
        },
      });
      return crossed ? [{ type: 'slider', slug: null }] : [];
    });
  }

  /** Asks the website; throws so that the queue tries again. */
  async send(job: RefreshJob): Promise<void> {
    const { storefrontUrl, websiteRefreshSecret: secret } =
      await this.settings.get(ORDERS_SETTINGS);
    if (!secret) return;
    const { type, record } = job;
    const slug =
      job.slug ??
      (record &&
        (await REFRESH_RULES[record.entityType]?.slug?.(
          this.prisma,
          record.id,
        )));
    const response = await fetch(`${storefrontUrl}/api/revalidate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret, type, ...(slug && { slug }) }),
      signal: AbortSignal.timeout(TIMEOUT),
      redirect: 'error',
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`The website said ${response.status}`);
  }

  private async products(
    where: Prisma.ProductWhereInput,
  ): Promise<RefreshJob[]> {
    const rows = await this.prisma.product.findMany({
      where,
      select: {
        slug: true,
        brand: { select: { slug: true } },
        category: { select: { slug: true } },
      },
    });
    return rows.flatMap(productRefreshes);
  }

  /** A refresh that can't be asked for never breaks what was saved. */
  private async run(find: () => Promise<RefreshJob[]>): Promise<void> {
    try {
      const { websiteRefreshSecret } = await this.settings.get(ORDERS_SETTINGS);
      if (!websiteRefreshSecret) return;
      const jobs = new Map(
        (await find()).map((job) => [keyOf(job), job] as const),
      );
      await this.queue.addBulk(
        [...jobs].map(([id, data]) => ({
          name: data.type,
          data,
          opts: {
            delay: DELAY,
            // Shorter than the delay, so a late change asks again.
            deduplication: { id, ttl: DELAY - 1000 },
            attempts: 6,
            backoff: { type: 'exponential', delay: 5000 },
            removeOnComplete: true,
            removeOnFail: true,
          },
        })),
      );
    } catch (err) {
      this.logger.warn(
        `[WEBSITE] Refresh not queued: ${(err as Error).message}`,
      );
    }
  }
}

const keyOf = ({ type, slug, record }: RefreshJob) =>
  `${type}/${slug ?? record?.id ?? ''}`;
