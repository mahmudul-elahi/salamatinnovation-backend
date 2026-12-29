import type { Prisma } from '@prisma/client';
import type { PaginationDto } from '../../common/pagination/pagination.dto.js';
import { AuditEntity } from '../audit/audit.constants.js';
import type { ContentDef, ContentRow } from './content.js';
import * as Dto from './dto/content.dto.js';

const ref = { select: { id: true, name: true } } as const;
const slugRef = { select: { id: true, name: true, slug: true } } as const;
const newest = [{ createdAt: 'desc' }];
const inOrder = [{ sortOrder: 'asc' }, ...newest];
const postCount = { _count: { select: { posts: true } } } as const;
const withPostCount = (row: ContentRow) => ({
  postCount: (row._count as { posts: number }).posts,
  _count: undefined,
});
const byDate = [{ date: 'desc' }, ...newest];

const ofStore = (query: PaginationDto) => ({
  storefrontId: (query as Dto.StoreContentQueryDto).storefrontId,
});

export const PAGES: ContentDef = {
  model: 'page',
  entity: AuditEntity.Page,
  noun: 'Page',
  path: 'cms/pages',
  tag: 'Website: pages',
  permission: 'pages',
  create: Dto.CreatePageDto,
  update: Dto.UpdatePageDto,
  dto: Dto.PageDto,
  query: Dto.StoreContentQueryDto,
  label: 'title',
  search: ['title', 'slug'],
  filter: ofStore,
  orderBy: newest,
  include: { storefront: ref, createdBy: ref },
  prepare(data, { current, actorId }) {
    if (!current) data.createdById = actorId;
  },
  slug: 'per-store',
  images: {
    'primary-logo': {
      field: 'primaryLogoFileId',
      label: 'Primary logo',
      maxEdge: 1200,
    },
    'secondary-logo': {
      field: 'secondaryLogoFileId',
      label: 'Secondary logo',
      maxEdge: 1200,
    },
    'shop-banner': {
      field: 'shopBannerFileId',
      label: 'Shop banner',
      maxEdge: 1920,
    },
    'info-banner': {
      field: 'infoBannerFileId',
      label: 'Info banner',
      maxEdge: 1920,
    },
  },
  // Lists and edits leave the tree out: GET /:id/blocks.
  extra: () => ({ blocks: undefined }),
};

export const SLIDERS: ContentDef = {
  model: 'slider',
  entity: AuditEntity.Slider,
  noun: 'Slider',
  path: 'cms/sliders',
  tag: 'Website: content',
  permission: 'sliders',
  create: Dto.CreateSliderDto,
  update: Dto.UpdateSliderDto,
  dto: Dto.SliderDto,
  query: Dto.StoreContentQueryDto,
  label: 'heading',
  search: ['heading', 'text'],
  filter: ofStore,
  orderBy: inOrder,
  include: { storefront: ref },
  images: { image: { field: 'imageFileId', label: 'Image', maxEdge: 1920 } },
};

export const POPUPS: ContentDef = {
  model: 'popup',
  entity: AuditEntity.Popup,
  noun: 'Popup',
  path: 'cms/popups',
  tag: 'Website: content',
  permission: 'popup_dialogs',
  create: Dto.CreatePopupDto,
  update: Dto.UpdatePopupDto,
  dto: Dto.PopupDto,
  label: 'name',
  search: ['name'],
  orderBy: newest,
  images: {
    image: { field: 'imageFileId', label: 'Image', maxEdge: 1200 },
    'mobile-image': {
      field: 'mobileImageFileId',
      label: 'Mobile image',
      maxEdge: 1000,
    },
  },
  async after(tx, row) {
    if (!row.isActive) return;
    await tx.popup.updateMany({
      where: { isActive: true, id: { not: row.id } },
      data: { isActive: false },
    });
  },
};

export const REELS: ContentDef = {
  model: 'reel',
  entity: AuditEntity.Reel,
  noun: 'Reel',
  path: 'cms/reels',
  tag: 'Website: content',
  permission: 'reels_videos',
  create: Dto.CreateReelDto,
  update: Dto.UpdateReelDto,
  dto: Dto.ReelDto,
  label: 'videoUrl',
  search: ['videoUrl'],
  orderBy: newest,
  include: { product: ref },
};

export const FAQ_CATEGORIES: ContentDef = {
  model: 'faqCategory',
  entity: AuditEntity.FaqCategory,
  noun: 'FAQ category',
  path: 'cms/faq-categories',
  tag: 'Website: content',
  permission: 'faq_categories',
  create: Dto.CreateFaqCategoryDto,
  update: Dto.UpdateFaqCategoryDto,
  dto: Dto.FaqCategoryDto,
  query: Dto.ActiveQueryDto,
  label: 'name',
  search: ['name'],
  filter: (query) => ({ isActive: (query as Dto.ActiveQueryDto).isActive }),
  orderBy: inOrder,
  slug: 'unique',
};

export const FAQS: ContentDef = {
  model: 'faq',
  entity: AuditEntity.Faq,
  noun: 'FAQ',
  path: 'cms/faqs',
  tag: 'Website: content',
  permission: 'faqs',
  create: Dto.CreateFaqDto,
  update: Dto.UpdateFaqDto,
  dto: Dto.FaqDto,
  query: Dto.StoreContentQueryDto,
  label: 'question',
  search: ['question', 'answer', 'questionBn'],
  filter: ofStore,
  orderBy: inOrder,
  include: { storefront: ref, category: ref },
};

export const NEWS: ContentDef = {
  model: 'newsPost',
  entity: AuditEntity.NewsPost,
  noun: 'News post',
  path: 'cms/news',
  tag: 'Website: content',
  permission: 'news',
  create: Dto.CreateNewsDto,
  update: Dto.UpdateNewsDto,
  dto: Dto.NewsDto,
  query: Dto.StoreContentQueryDto,
  label: 'heading',
  search: ['heading', 'name'],
  filter: ofStore,
  orderBy: newest,
  include: { storefront: ref },
  slug: 'unique',
  images: { image: { field: 'imageFileId', label: 'Image', maxEdge: 1600 } },
};

export const BLOG_CATEGORIES: ContentDef = {
  model: 'blogCategory',
  entity: AuditEntity.BlogCategory,
  noun: 'Blog category',
  path: 'cms/blog-categories',
  tag: 'Website: blog',
  permission: 'blog_categories',
  create: Dto.CreateBlogCategoryDto,
  update: Dto.UpdateBlogCategoryDto,
  dto: Dto.BlogCategoryDto,
  label: 'name',
  search: ['name'],
  orderBy: newest,
  include: postCount,
  extra: withPostCount,
  slug: 'unique',
};

export const BLOG_TAGS: ContentDef = {
  model: 'blogTag',
  entity: AuditEntity.BlogTag,
  noun: 'Blog tag',
  path: 'cms/blog-tags',
  tag: 'Website: blog',
  permission: 'blog_tags',
  create: Dto.CreateBlogTagDto,
  update: Dto.UpdateBlogTagDto,
  dto: Dto.BlogTagDto,
  label: 'name',
  search: ['name'],
  orderBy: newest,
  include: postCount,
  extra: withPostCount,
  slug: 'unique',
};

export const PINNED_FIRST = [
  { pinnedPosition: { sort: 'asc', nulls: 'last' } },
  { publishedAt: { sort: 'desc', nulls: 'last' } },
];

export const BLOG_POSTS: ContentDef = {
  model: 'blogPost',
  entity: AuditEntity.BlogPost,
  noun: 'Blog post',
  path: 'cms/blog-posts',
  tag: 'Website: blog',
  permission: 'blog_posts',
  create: Dto.CreateBlogPostDto,
  update: Dto.UpdateBlogPostDto,
  dto: Dto.BlogPostDto,
  query: Dto.BlogPostQueryDto,
  label: 'title',
  search: ['title'],
  filter(query) {
    const { categoryId, isPublished, isPinned } = query as Dto.BlogPostQueryDto;
    return {
      categoryId,
      isPublished,
      pinnedPosition:
        isPinned === undefined ? undefined : isPinned ? { not: null } : null,
    };
  },
  orderBy: [{ pinnedPosition: { sort: 'asc', nulls: 'last' } }, ...newest],
  include: {
    category: slugRef,
    author: ref,
    tags: { select: { tag: slugRef }, orderBy: { tag: { name: 'asc' } } },
  },
  slug: 'unique',
  images: {
    thumbnail: { field: 'thumbnailFileId', label: 'Thumbnail', maxEdge: 960 },
    banner: { field: 'bannerFileId', label: 'Banner', maxEdge: 1920 },
  },
  async prepare(data, { tx, current, actorId }) {
    if (!current) data.authorId = actorId;
    if (
      data.isPublished &&
      !data.publishedAt &&
      (data.publishedAt === null || !current?.publishedAt)
    ) {
      data.publishedAt = new Date();
    }
    const isPinned = data.isPinned as boolean | undefined;
    delete data.isPinned;
    const wasPinned = typeof current?.pinnedPosition === 'number';
    if (isPinned === false) data.pinnedPosition = null;
    if (isPinned && !wasPinned) {
      const { _max } = await tx.blogPost.aggregate({
        _max: { pinnedPosition: true },
      });
      data.pinnedPosition = (_max.pinnedPosition ?? 0) + 1;
    }
    const tagIds = data.tagIds as string[] | undefined;
    delete data.tagIds;
    if (tagIds) {
      data.tags = {
        ...(current && { deleteMany: {} }),
        create: tagIds.map((tagId) => ({ tagId })),
      } satisfies Prisma.BlogPostTagUncheckedUpdateManyWithoutPostNestedInput;
    }
  },
  extra: (row) => ({
    isPinned: row.pinnedPosition !== null,
    tags: (row.tags as { tag: object }[]).map(({ tag }) => tag),
  }),
};

export const TEAM: ContentDef = {
  model: 'teamMember',
  entity: AuditEntity.TeamMember,
  noun: 'Team member',
  path: 'cms/team',
  tag: 'Website: content',
  permission: 'our_teams',
  create: Dto.CreateTeamMemberDto,
  update: Dto.UpdateTeamMemberDto,
  dto: Dto.TeamMemberDto,
  query: Dto.StoreContentQueryDto,
  label: 'name',
  search: ['name', 'designation'],
  filter: ofStore,
  orderBy: inOrder,
  include: { storefront: ref },
  images: { photo: { field: 'photoFileId', label: 'Photo', maxEdge: 800 } },
};

export const OUTLETS: ContentDef = {
  model: 'outlet',
  entity: AuditEntity.Outlet,
  noun: 'Outlet',
  path: 'cms/outlets',
  tag: 'Website: content',
  permission: 'outlets',
  create: Dto.CreateOutletDto,
  update: Dto.UpdateOutletDto,
  dto: Dto.OutletDto,
  label: 'name',
  search: ['name', 'phone', 'email'],
  orderBy: newest,
  include: {
    district: ref,
    area: ref,
    images: {
      select: { id: true, fileId: true, sortOrder: true },
      orderBy: { sortOrder: 'asc' },
    },
  },
  slug: 'unique',
  images: { image: { field: 'imageFileId', label: 'Image', maxEdge: 1600 } },
  /** An area says which district it is in. */
  async prepare(data, { tx }) {
    if (typeof data.areaId !== 'number') return;
    const area = await tx.area.findUnique({ where: { id: data.areaId } });
    if (area) data.districtId = area.districtId;
  },
  extra: (row, url) => ({
    images: (row.images as { id: string; fileId: string }[]).map((image) => ({
      id: image.id,
      url: url(image.fileId),
    })),
  }),
};

export const CAREERS: ContentDef = {
  model: 'career',
  entity: AuditEntity.Career,
  noun: 'Job',
  path: 'careers',
  tag: 'Website: careers',
  permission: 'careers',
  create: Dto.CreateCareerDto,
  update: Dto.UpdateCareerDto,
  dto: Dto.CareerDto,
  label: 'heading',
  search: ['heading'],
  orderBy: newest,
  slug: 'unique',
  days: ['deadline'],
  images: { image: { field: 'imageFileId', label: 'Image', maxEdge: 1600 } },
};

export const HAPPY_CUSTOMERS: ContentDef = {
  model: 'happyCustomer',
  entity: AuditEntity.HappyCustomer,
  noun: 'Happy customer',
  path: 'cms/happy-customers',
  tag: 'Website: content',
  permission: 'blog_posts',
  create: Dto.CreateHappyCustomerDto,
  update: Dto.UpdateHappyCustomerDto,
  dto: Dto.HappyCustomerDto,
  label: 'name',
  search: ['name', 'quote', 'product'],
  orderBy: byDate,
  days: ['date'],
  images: { photo: { field: 'photoFileId', label: 'Photo', maxEdge: 800 } },
};

export const PRESS: ContentDef = {
  model: 'pressArticle',
  entity: AuditEntity.PressArticle,
  noun: 'Press article',
  path: 'cms/press',
  tag: 'Website: content',
  permission: 'blog_posts',
  create: Dto.CreatePressArticleDto,
  update: Dto.UpdatePressArticleDto,
  dto: Dto.PressArticleDto,
  label: 'headline',
  search: ['headline', 'outlet'],
  orderBy: byDate,
  days: ['date'],
  images: { logo: { field: 'logoFileId', label: 'Logo', maxEdge: 480 } },
};

export const VLOGS: ContentDef = {
  model: 'vlog',
  entity: AuditEntity.Vlog,
  noun: 'Vlog',
  path: 'cms/vlogs',
  tag: 'Website: content',
  permission: 'news',
  create: Dto.CreateVlogDto,
  update: Dto.UpdateVlogDto,
  dto: Dto.VlogDto,
  label: 'title',
  search: ['title'],
  orderBy: byDate,
  days: ['date'],
  include: { createdBy: ref },
  prepare(data, { current, actorId }) {
    if (!current) data.createdById = actorId;
  },
  images: {
    thumbnail: { field: 'thumbnailFileId', label: 'Thumbnail', maxEdge: 1280 },
  },
};

export const CONTENT: readonly ContentDef[] = [
  PAGES,
  SLIDERS,
  POPUPS,
  REELS,
  FAQ_CATEGORIES,
  FAQS,
  NEWS,
  BLOG_CATEGORIES,
  BLOG_TAGS,
  BLOG_POSTS,
  TEAM,
  OUTLETS,
  CAREERS,
  HAPPY_CUSTOMERS,
  PRESS,
  VLOGS,
];
