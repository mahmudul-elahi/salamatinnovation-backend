// The hero studio's rules, ported from the frontend (utils/heroStudio/
// liveCampaign.ts and campaignState.ts) so the storefront and the studio agree.
// Pure: "now" is always an input.
import { HeroCampaignStatus } from '@prisma/client';

/** The largest content document a campaign, snapshot or template may hold. */
export const HERO_CONTENT_MAX_BYTES = 1_000_000;

/** Why a content document is refused, or null when its envelope is fine. */
export function contentProblem(content: unknown): string | null {
  if (!isObject(content)) return 'must be an object';
  if (!isObject(content.topology)) return 'needs a topology object';
  if (!Array.isArray(content.zones)) return 'needs a zones array';
  const bytes = Buffer.byteLength(JSON.stringify(content));
  if (bytes > HERO_CONTENT_MAX_BYTES) {
    return `is ${bytes} bytes; the limit is ${HERO_CONTENT_MAX_BYTES}`;
  }
  return null;
}

export interface ContentReferences {
  productIds: string[];
  variantIds: string[];
  couponIds: string[];
}

/** Every product, variant and coupon id the content points at. */
export function contentReferences(content: unknown): ContentReferences {
  const found = {
    productId: new Set<string>(),
    variantId: new Set<string>(),
    couponId: new Set<string>(),
  };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!isObject(value)) return;
    for (const [key, child] of Object.entries(value)) {
      if (key in found && typeof child === 'string' && child) {
        found[key as keyof typeof found].add(child);
      } else {
        walk(child);
      }
    }
  };
  walk(content);
  return {
    productIds: [...found.productId],
    variantIds: [...found.variantId],
    couponIds: [...found.couponId],
  };
}

/** What the live-campaign and schedule rules need of a campaign. */
export interface CampaignTimes {
  id: string;
  status: HeroCampaignStatus;
  hasPublished: boolean;
  publishedAt: Date | null;
  startsAt: Date | null;
  endsAt: Date | null;
}

const hasWindow = (c: CampaignTimes) =>
  c.startsAt !== null || c.endsAt !== null;

/** True when `now` is inside the campaign's window; open ends are unbounded. */
export function inWindow(c: CampaignTimes, now: Date): boolean {
  if (c.startsAt && now < c.startsAt) return false;
  if (c.endsAt && now > c.endsAt) return false;
  return true;
}

const newestFirst = (a: CampaignTimes, b: CampaignTimes) =>
  (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0);

/**
 * The live campaign of a placement: a scheduled campaign inside its window
 * wins; otherwise the most recently published one without a schedule.
 * Archived campaigns and campaigns outside their window never show.
 */
export function pickLive<T extends CampaignTimes>(
  campaigns: T[],
  now: Date,
): T | null {
  const candidates = campaigns.filter(
    (c) =>
      c.hasPublished &&
      c.status !== HeroCampaignStatus.ARCHIVED &&
      inWindow(c, now),
  );
  const scheduled = candidates.filter(hasWindow).sort(newestFirst);
  if (scheduled.length) return scheduled[0]!;
  return candidates.filter((c) => !hasWindow(c)).sort(newestFirst)[0] ?? null;
}

/**
 * The other scheduled, published campaign whose window overlaps
 * [startsAt, endsAt] (ends included; null ends are open), if any.
 */
export function scheduleConflict<T extends CampaignTimes>(
  others: T[],
  ownId: string,
  startsAt: Date | null,
  endsAt: Date | null,
): T | null {
  const start = startsAt?.getTime() ?? -Infinity;
  const end = endsAt?.getTime() ?? Infinity;
  return (
    others.find(
      (o) =>
        o.id !== ownId &&
        o.status === HeroCampaignStatus.SCHEDULED &&
        o.hasPublished &&
        (o.startsAt?.getTime() ?? -Infinity) <= end &&
        start <= (o.endsAt?.getTime() ?? Infinity),
    ) ?? null
  );
}

export const DISPLAY_STATUSES = [
  'LIVE',
  'PUBLISHED',
  'SCHEDULED',
  'ENDED',
  'DRAFT',
  'ARCHIVED',
] as const;
export type DisplayStatus = (typeof DISPLAY_STATUSES)[number];

/** The campaign manager's status: the campaign on the storefront is LIVE. */
export function displayStatus(
  c: CampaignTimes,
  isLive: boolean,
  now: Date,
): DisplayStatus {
  if (c.status === HeroCampaignStatus.ARCHIVED) return 'ARCHIVED';
  if (!c.hasPublished) return 'DRAFT';
  if (isLive) return 'LIVE';
  if (c.status === HeroCampaignStatus.SCHEDULED) {
    if (c.endsAt && now > c.endsAt) return 'ENDED';
    if (!inWindow(c, now)) return 'SCHEDULED';
  }
  return 'PUBLISHED';
}

/** The layout preset and how many zones and slides the content has. */
export function contentSummary(content: unknown): {
  preset: string | null;
  zoneCount: number;
  slideCount: number;
} {
  const doc = isObject(content) ? content : {};
  const preset =
    isObject(doc.topology) && typeof doc.topology.preset === 'string'
      ? doc.topology.preset
      : null;
  const zones = Array.isArray(doc.zones) ? doc.zones : [];
  const slideCount = zones.reduce<number>(
    (sum, zone) =>
      sum +
      (isObject(zone) && Array.isArray(zone.slides) ? zone.slides.length : 0),
    0,
  );
  return { preset, zoneCount: zones.length, slideCount };
}

/** Draft and published content differ (deep compare). */
export function hasUnpublishedChanges(
  draft: unknown,
  published: unknown,
): boolean {
  if (published === null || published === undefined) return false;
  return stableJson(draft) !== stableJson(published);
}

/** JSON with object keys sorted, so key order (jsonb reorders) never counts. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    isObject(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
