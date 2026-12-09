import type { Prisma } from '@prisma/client';
import { AuditEntity } from '../../audit/audit.constants.js';

export const WEBSITE_REFRESH_QUEUE = 'website-refresh';

/** What the website's /api/revalidate knows. */
export type RefreshType =
  | 'brand'
  | 'category'
  | 'product'
  | 'review'
  | 'featured-products'
  | 'offer'
  | 'coupon'
  | 'gift-product'
  | 'slider'
  | 'settings'
  | 'shop'
  | 'policies'
  | 'reel-video'
  | 'news'
  | 'blog'
  | 'faq'
  | 'used-device'
  | 'outlet'
  | 'popup-dialog'
  | 'page-seo';

export interface RefreshJob {
  type: RefreshType;
  slug: string | null;
  /** The record whose slug is looked up once more, if it was not saved yet. */
  record?: { entityType: string; id: string };
}

type Db = Prisma.TransactionClient;
interface Rule {
  type: RefreshType;
  slug?: (db: Db, id: string) => Promise<string | undefined>;
}

const select = { slug: true } as const;
const product = { select: { product: { select } } } as const;

/** What to refresh when a record changes, by its audit entity. */
export const REFRESH_RULES: Partial<Record<string, Rule>> = {
  [AuditEntity.Slider]: { type: 'slider' },
  [AuditEntity.Popup]: { type: 'popup-dialog' },
  [AuditEntity.Reel]: { type: 'reel-video' },
  [AuditEntity.Faq]: { type: 'faq' },
  [AuditEntity.FaqCategory]: { type: 'faq' },
  [AuditEntity.BlogCategory]: { type: 'blog' },
  [AuditEntity.BlogTag]: { type: 'blog' },
  [AuditEntity.Coupon]: { type: 'coupon' },
  [AuditEntity.GiftRule]: { type: 'gift-product' },
  [AuditEntity.Setting]: { type: 'settings' },
  [AuditEntity.PolicyText]: { type: 'policies' },
  // The price filter chips sit on the shop page.
  [AuditEntity.PriceRange]: { type: 'shop' },
  // Site name, title template, share image: every page's head.
  [AuditEntity.SeoConfig]: { type: 'settings' },
  // The home hero replaces the sliders; publishing, scheduling, archiving and
  // A/B tests change what the home page shows.
  [AuditEntity.HeroCampaign]: { type: 'slider' },
  [AuditEntity.HeroExperiment]: { type: 'slider' },
  [AuditEntity.NewsPost]: {
    type: 'news',
    slug: async (db, id) =>
      (await db.newsPost.findUnique({ where: { id }, select }))?.slug,
  },
  [AuditEntity.BlogPost]: {
    type: 'blog',
    slug: async (db, id) =>
      (await db.blogPost.findUnique({ where: { id }, select }))?.slug,
  },
  [AuditEntity.Outlet]: {
    type: 'outlet',
    slug: async (db, id) =>
      (await db.outlet.findUnique({ where: { id }, select }))?.slug,
  },
  [AuditEntity.Page]: {
    type: 'page-seo',
    slug: async (db, id) =>
      (await db.page.findUnique({ where: { id }, select }))?.slug,
  },
  [AuditEntity.Offer]: {
    type: 'offer',
    slug: async (db, id) =>
      (await db.offer.findUnique({ where: { id }, select }))?.slug,
  },
  [AuditEntity.Review]: {
    type: 'review',
    slug: async (db, id) =>
      (await db.review.findUnique({ where: { id }, ...product }))?.product.slug,
  },
  [AuditEntity.PreOwned]: {
    type: 'used-device',
    slug: async (db, id) =>
      (
        await db.preOwned.findUnique({
          where: { id },
          select: {
            serialUnit: { select: { variant: product } },
          },
        })
      )?.serialUnit.variant.product.slug,
  },
};

/** A product's page, its brand and category, and the lists it is in. */
export function productRefreshes(row: {
  slug: string;
  brand: { slug: string } | null;
  category: { slug: string };
}): RefreshJob[] {
  return [
    { type: 'product', slug: row.slug },
    { type: 'category', slug: row.category.slug },
    ...(row.brand ? [{ type: 'brand' as const, slug: row.brand.slug }] : []),
    { type: 'featured-products', slug: null },
    { type: 'shop', slug: null },
  ];
}
