import { Injectable } from '@nestjs/common';
import type { SliderPlacement } from '@prisma/client';
import type { PaginationDto } from '../../common/pagination/pagination.dto.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AccountingSupport } from '../accounting/services/accounting-support.js';
import type { Where } from '../cms/content.js';
import { ContentService } from '../cms/content.service.js';
import {
  BLOG_CATEGORIES,
  BLOG_POSTS,
  CAREERS,
  FAQS,
  HAPPY_CUSTOMERS,
  NEWS,
  OUTLETS,
  PAGES,
  PINNED_FIRST,
  POPUPS,
  PRESS,
  REELS,
  SLIDERS,
  TEAM,
  VLOGS,
} from '../cms/definitions.js';
import { type PageBlock, shownBlocks } from '../cms/page-blocks.js';
import { Catalogue } from './catalogue/catalogue.service.js';
import type { BlogQueryDto, StorePageQueryDto } from './content.dto.js';

const ACTIVE = { isActive: true };
const MAX_REELS = 50;
const RELATED = 4;

/** The content of the website that is switched on. */
@Injectable()
export class SiteContent {
  constructor(
    private readonly prisma: PrismaService,
    private readonly content: ContentService,
    private readonly catalogue: Catalogue,
    private readonly accounting: AccountingSupport,
  ) {}

  async sliders(store?: string, placement?: SliderPlacement) {
    const where = { ...ACTIVE, placement, ...(await this.of(store)) };
    return { items: await this.content.all(SLIDERS, where) };
  }

  async popup() {
    const [popup = null] = await this.content.all(POPUPS, ACTIVE, 1);
    return { popup };
  }

  /** Of products the website shows. */
  async reels() {
    const rows = (await this.content.all(REELS, ACTIVE, MAX_REELS)) as {
      id: string;
      videoUrl: string;
      productId: string;
    }[];
    const cards = await this.catalogue.cards(rows.map((r) => r.productId));
    return {
      items: rows.flatMap(({ id, videoUrl, productId }) => {
        const product = cards.get(productId);
        return product ? [{ id, videoUrl, product }] : [];
      }),
    };
  }

  async faqs(store?: string) {
    const where = {
      ...ACTIVE,
      AND: [
        await this.of(store),
        { OR: [{ categoryId: null }, { category: ACTIVE }] },
      ],
    };
    return { items: await this.content.all(FAQS, where) };
  }

  /** Counts one opening of an answer the website shows. */
  async faqViewed(id: string): Promise<void> {
    // Not an edit: updatedAt stays.
    await this.prisma.$executeRaw`
      UPDATE "faqs" SET "views" = "views" + 1 WHERE "id" = ${id} AND "isActive"`;
  }

  async news(query: StorePageQueryDto) {
    const where = { ...ACTIVE, ...(await this.of(query.store)) };
    return this.content.page(NEWS, where, query);
  }

  newsPost(slug: string) {
    return this.content.find(NEWS, { ...ACTIVE, slug });
  }

  async posts(query: BlogQueryDto) {
    const search = query.search?.trim();
    const like = { contains: search, mode: 'insensitive' };
    const page = await this.content.page(
      BLOG_POSTS,
      {
        ...published(),
        isFeatured: query.list === 'featured' || undefined,
        isTrending: query.list === 'trending' || undefined,
        isPopular: query.list === 'popular' || undefined,
        category: { ...ACTIVE, slug: query.category },
        tags: query.tag ? { some: { tag: { slug: query.tag } } } : undefined,
        OR: search ? [{ title: like }, { excerpt: like }] : undefined,
      },
      query,
      PINNED_FIRST,
    );
    return { ...page, items: page.items.map(withoutText) };
  }

  async post(slug: string) {
    const where = { ...published(), category: ACTIVE };
    const row = await this.content.load(BLOG_POSTS, { ...where, slug });
    const others = await this.content.page(
      BLOG_POSTS,
      { ...where, categoryId: row.categoryId, id: { not: row.id } },
      { page: 1, limit: RELATED, skip: 0 },
      PINNED_FIRST.slice(1),
    );
    // Not an edit: updatedAt stays.
    await this.prisma.$executeRaw`
      UPDATE "blog_posts" SET "views" = "views" + 1 WHERE "id" = ${row.id}`;
    return {
      ...this.content.toDto(BLOG_POSTS, row),
      related: others.items.map(withoutText),
    };
  }

  async blogCategories() {
    const rows = await this.content.all(BLOG_CATEGORIES, ACTIVE);
    // It counts drafts too.
    return { items: rows.map((row) => ({ ...row, postCount: undefined })) };
  }

  async team(store?: string) {
    const where = { ...ACTIVE, ...(await this.of(store)) };
    return { items: await this.content.all(TEAM, where) };
  }

  outlets(query: PaginationDto) {
    return this.content.page(OUTLETS, ACTIVE, query);
  }

  outlet(slug: string) {
    return this.content.find(OUTLETS, { ...ACTIVE, slug });
  }

  /** Closed ones stay up, with their deadline. */
  careers(query: PaginationDto) {
    return this.content.page(CAREERS, ACTIVE, query);
  }

  career(slug: string) {
    return this.content.find(CAREERS, { ...ACTIVE, slug });
  }

  async happyCustomers() {
    return { items: await this.content.all(HAPPY_CUSTOMERS, ACTIVE, 100) };
  }

  async press() {
    return { items: await this.content.all(PRESS, ACTIVE, 100) };
  }

  async vlogs(query: PaginationDto) {
    const date = { lte: await this.accounting.today() };
    const page = await this.content.page(VLOGS, { ...ACTIVE, date }, query);
    // Who added it is for staff.
    return {
      ...page,
      items: page.items.map((vlog) => ({
        ...vlog,
        createdBy: undefined,
        createdById: undefined,
      })),
    };
  }

  async page(slug: string, store: string) {
    const storefrontId = await this.catalogue.storeId(store);
    const row = await this.content.load(PAGES, {
      ...ACTIVE,
      slug,
      storefrontId,
    });
    return {
      ...this.content.toDto(PAGES, row),
      // Who made it is for staff.
      createdBy: undefined,
      createdById: undefined,
      blocks: shownBlocks(row.blocks as PageBlock[]),
    };
  }

  /** A store's own and what is for every store. */
  private async of(store?: string): Promise<Where> {
    const storefrontId = await this.catalogue.storeId(store);
    return storefrontId
      ? { OR: [{ storefrontId: null }, { storefrontId }] }
      : { storefrontId: null };
  }
}

const published = () => ({
  isPublished: true,
  publishedAt: { lte: new Date() },
});

const withoutText = (post: object) => ({ ...post, content: undefined });
