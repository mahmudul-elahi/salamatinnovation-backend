import { HeroCampaignStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  contentProblem,
  contentReferences,
  contentSummary,
  displayStatus,
  hasUnpublishedChanges,
  pickLive,
  scheduleConflict,
  type CampaignTimes,
} from '../../../../../src/modules/storefront/hero/hero-rules.js';

const at = (iso: string) => new Date(iso);
const NOW = at('2026-12-10T12:00:00Z');

const campaign = (over: Partial<CampaignTimes>): CampaignTimes => ({
  id: 'x',
  status: HeroCampaignStatus.PUBLISHED,
  hasPublished: true,
  publishedAt: at('2026-12-01T00:00:00Z'),
  startsAt: null,
  endsAt: null,
  ...over,
});

describe('pickLive', () => {
  it('prefers a scheduled campaign inside its window', () => {
    const plain = campaign({
      id: 'plain',
      publishedAt: at('2026-12-09T00:00:00Z'),
    });
    const window = campaign({
      id: 'window',
      status: HeroCampaignStatus.SCHEDULED,
      startsAt: at('2026-12-10T00:00:00Z'),
      endsAt: at('2026-12-11T00:00:00Z'),
    });
    expect(pickLive([plain, window], NOW)?.id).toBe('window');
  });

  it('falls back to the newest unscheduled one outside the window', () => {
    const old = campaign({ id: 'old' });
    const recent = campaign({
      id: 'recent',
      publishedAt: at('2026-12-05T00:00:00Z'),
    });
    const later = campaign({
      id: 'later',
      status: HeroCampaignStatus.SCHEDULED,
      startsAt: at('2026-12-20T00:00:00Z'),
    });
    expect(pickLive([old, recent, later], NOW)?.id).toBe('recent');
  });

  it('never shows drafts or archived campaigns', () => {
    expect(
      pickLive(
        [
          campaign({ id: 'draft', hasPublished: false }),
          campaign({ id: 'gone', status: HeroCampaignStatus.ARCHIVED }),
        ],
        NOW,
      ),
    ).toBeNull();
  });
});

describe('scheduleConflict', () => {
  const other = campaign({
    id: 'other',
    status: HeroCampaignStatus.SCHEDULED,
    startsAt: at('2026-12-10T00:00:00Z'),
    endsAt: at('2026-12-12T00:00:00Z'),
  });

  it('finds an overlap, ends included', () => {
    expect(
      scheduleConflict([other], 'me', at('2026-12-12T00:00:00Z'), null)?.id,
    ).toBe('other');
  });

  it('allows a window after the other ends, and ignores itself', () => {
    expect(
      scheduleConflict([other], 'me', at('2026-12-12T00:00:01Z'), null),
    ).toBeNull();
    expect(scheduleConflict([other], 'other', null, null)).toBeNull();
  });

  it('ignores campaigns that are only published', () => {
    const published = { ...other, status: HeroCampaignStatus.PUBLISHED };
    expect(scheduleConflict([published], 'me', null, null)).toBeNull();
  });
});

describe('displayStatus', () => {
  it('tells the campaign manager states apart', () => {
    expect(displayStatus(campaign({ hasPublished: false }), false, NOW)).toBe(
      'DRAFT',
    );
    expect(displayStatus(campaign({}), true, NOW)).toBe('LIVE');
    expect(displayStatus(campaign({}), false, NOW)).toBe('PUBLISHED');
    const scheduled = { status: HeroCampaignStatus.SCHEDULED };
    expect(
      displayStatus(
        campaign({ ...scheduled, endsAt: at('2026-12-01T00:00:00Z') }),
        false,
        NOW,
      ),
    ).toBe('ENDED');
    expect(
      displayStatus(
        campaign({ ...scheduled, startsAt: at('2026-12-20T00:00:00Z') }),
        false,
        NOW,
      ),
    ).toBe('SCHEDULED');
    expect(
      displayStatus(
        campaign({ status: HeroCampaignStatus.ARCHIVED }),
        true,
        NOW,
      ),
    ).toBe('ARCHIVED');
  });
});

describe('content', () => {
  it('checks the envelope', () => {
    expect(contentProblem({ topology: {}, zones: [] })).toBeNull();
    expect(contentProblem([])).toBe('must be an object');
    expect(contentProblem({ zones: [] })).toBe('needs a topology object');
    expect(contentProblem({ topology: {} })).toBe('needs a zones array');
    expect(
      contentProblem({ topology: {}, zones: ['x'.repeat(1_000_001)] }),
    ).toMatch(/limit is 1000000/);
  });

  it('collects product, variant and coupon ids at any depth', () => {
    const content = {
      topology: {},
      zones: [
        {
          slides: [
            {
              layers: [
                { binding: { productId: 'p1', variantId: null } },
                { binding: { productId: 'p1', variantId: 'v1' } },
                { widget: { couponId: 'c1' } },
              ],
            },
          ],
        },
      ],
    };
    expect(contentReferences(content)).toEqual({
      productIds: ['p1'],
      variantIds: ['v1'],
      couponIds: ['c1'],
    });
  });

  it('summarizes the layout', () => {
    expect(
      contentSummary({
        topology: { preset: 'cinema' },
        zones: [{ slides: [1, 2] }, { slides: [3] }],
      }),
    ).toEqual({ preset: 'cinema', zoneCount: 2, slideCount: 3 });
  });

  it('compares content whatever the key order', () => {
    expect(hasUnpublishedChanges({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
    expect(hasUnpublishedChanges({ a: 1 }, { a: 2 })).toBe(true);
    expect(hasUnpublishedChanges({ a: 1 }, null)).toBe(false);
  });
});
