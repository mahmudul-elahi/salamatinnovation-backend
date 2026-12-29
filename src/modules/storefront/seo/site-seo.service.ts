import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  AuditAction,
  BranchType,
  FileKind,
  FileStatus,
  type Prisma,
  SeoEntityType,
} from '@prisma/client';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { CatalogEvent } from '../../catalog/catalog.events.js';
import type { CategoryTreeNodeDto } from '../../catalog/dto/category.dto.js';
import { CategoriesService } from '../../catalog/services/categories.service.js';
import { FilesService } from '../../files/files.service.js';
import { SHOWN } from '../catalogue/catalogue.service.js';
import {
  type MetaEntityType,
  type SeoConfigDto,
  type SeoMetaListDto,
  type SeoMetaQueryDto,
  type SeoMetaRowDto,
  type SitemapPreviewDto,
  type SitemapSource,
  SITEMAP_SOURCES,
  type StoreSeoDto,
  type UpdateSeoConfigDto,
} from './seo-config.dto.js';
import {
  indexXml,
  mergeSettings,
  readSettings,
  renderPath,
  robotsTxt,
  type SeoSettings,
  SITEMAP_LIMIT,
  type SitemapEntry,
  urlsetXml,
} from './sitemap.js';

interface Store {
  id: string;
  slug: string;
  name: string;
}

/** How long a built sitemap is kept when nothing changes (catalog changes clear it). */
const SITEMAP_TTL_MS = 10 * 60_000;
const PREVIEW_URLS = 1000;
const SHARED = '';

/**
 * Each online store's site-wide SEO (step 32): site name and title template,
 * share defaults, robots.txt and the sitemap rules, plus the sitemap itself.
 * Meta tags of single records stay where step 13 put them (SeoService) and
 * on the CMS pages; the meta list here only reads them.
 */
@Injectable()
export class SiteSeoService {
  /** By store: built entries, and the rules they were built with. */
  private readonly sitemaps = new Map<
    string,
    { at: number; rules: string; entries: Promise<SitemapEntry[]> }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly categories: CategoriesService,
  ) {}

  @OnEvent(CatalogEvent.ProductChanged)
  @OnEvent(CatalogEvent.CategoryChanged)
  @OnEvent(CatalogEvent.BrandChanged)
  forgetSitemaps(): void {
    this.sitemaps.clear();
  }

  // ------------------------------------------------------------------ admin

  async config(storeSlug: string): Promise<SeoConfigDto> {
    const store = await this.store(storeSlug);
    return this.view(store);
  }

  async update(
    actor: AuthenticatedUser,
    storeSlug: string,
    dto: UpdateSeoConfigDto,
  ): Promise<SeoConfigDto> {
    const store = await this.store(storeSlug);
    const current = await this.settings(store);
    const next = mergeSettings(current, dto);
    if (
      dto.social?.ogImageFileId &&
      dto.social.ogImageFileId !== current.social.ogImageFileId
    ) {
      await this.checkImage(dto.social.ogImageFileId);
    }
    await this.prisma.$transaction(async (tx) => {
      const data = {
        site: next.site as unknown as Prisma.InputJsonObject,
        social: next.social as unknown as Prisma.InputJsonObject,
        robotsTxt: next.robotsTxt,
        sitemapRules: next.sitemapRules as unknown as Prisma.InputJsonObject,
        updatedById: actor.id,
      };
      const existed = await tx.seoConfig.findUnique({
        where: { storefrontId: store.id },
        select: { storefrontId: true },
      });
      await tx.seoConfig.upsert({
        where: { storefrontId: store.id },
        create: { storefrontId: store.id, ...data },
        update: data,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.SeoConfig,
          entityId: store.id,
          entityLabel: `SEO settings of ${store.name}`,
          action: existed ? AuditAction.UPDATED : AuditAction.CREATED,
          before: snapshot(current),
          after: snapshot(next),
        },
        tx,
      );
    });
    this.sitemaps.delete(store.id);
    return this.view(store);
  }

  /** Records of one kind with the meta tags the store shows for them. */
  async meta(
    storeSlug: string,
    query: SeoMetaQueryDto,
  ): Promise<SeoMetaListDto> {
    const store = await this.store(storeSlug);
    if (query.entityType === 'PAGE') return this.pageMeta(store, query);
    const { sitemapRules } = await this.settings(store);
    const { rows, total, shown } = await this.records(query);
    const type = SeoEntityType[query.entityType];
    const metas = await this.prisma.seoMeta.findMany({
      where: {
        entityType: type,
        entityId: { in: rows.map((r) => r.id) },
        storefrontId: { in: [SHARED, store.id] },
      },
    });
    const rule = sitemapRules[SOURCE_OF[query.entityType]];
    const items: SeoMetaRowDto[] = rows.map((row) => {
      const shared = metas.find(
        (m) => m.entityId === row.id && m.storefrontId === SHARED,
      );
      const own = metas.find(
        (m) => m.entityId === row.id && m.storefrontId === store.id,
      );
      return {
        entityType: query.entityType,
        entityId: row.id,
        name: row.name,
        slug: row.slug,
        path: renderPath(rule.pathTemplate, row.slug),
        isActive: shown.has(row.id),
        category: row.category ?? null,
        brand: row.brand ?? null,
        seo: {
          metaTitle: own?.metaTitle ?? shared?.metaTitle ?? null,
          metaDescription:
            own?.metaDescription ?? shared?.metaDescription ?? null,
          tags: own?.tags.length ? own.tags : (shared?.tags ?? []),
          longDescription:
            own?.longDescription ?? shared?.longDescription ?? null,
        },
        hasOwn: Boolean(own),
      };
    });
    return createPaginatedResult(items, total, query.page, query.limit);
  }

  async sitemapPreview(storeSlug: string): Promise<SitemapPreviewDto> {
    const store = await this.store(storeSlug);
    const settings = await this.settings(store);
    const entries = await this.entries(store, settings);
    const domain = settings.site.canonicalDomain;
    const counts = Object.fromEntries(
      SITEMAP_SOURCES.map((source) => [
        source,
        entries.filter((e) => e.source === source).length,
      ]),
    ) as Record<SitemapSource, number>;
    return {
      counts,
      total: entries.length,
      files: Math.max(1, Math.ceil(entries.length / SITEMAP_LIMIT)),
      urls: entries.slice(0, PREVIEW_URLS).map((e) => ({
        ...e,
        loc: domain ? domain + e.path : null,
      })),
      warnings: domain
        ? []
        : [
            'Set site.canonicalDomain: sitemap.xml lists full addresses and is not served without it.',
          ],
    };
  }

  // ----------------------------------------------------------------- public

  async publicSeo(storeSlug: string, pageSlug?: string): Promise<StoreSeoDto> {
    const store = await this.store(storeSlug);
    const settings = await this.settings(store);
    const page = pageSlug
      ? await this.prisma.page.findUnique({
          where: {
            storefrontId_slug: { storefrontId: store.id, slug: pageSlug },
          },
          select: {
            slug: true,
            title: true,
            metaTitle: true,
            metaDescription: true,
            tags: true,
          },
        })
      : null;
    return {
      site: settings.site,
      social: {
        ogImageUrl: await this.imageUrl(settings.social.ogImageFileId),
        ogTitleTemplate: settings.social.ogTitleTemplate,
        twitterHandle: settings.social.twitterHandle,
      },
      page,
    };
  }

  async robots(storeSlug: string): Promise<string> {
    const store = await this.store(storeSlug);
    return robotsTxt(await this.settings(store));
  }

  async sitemap(storeSlug: string, part?: number): Promise<string> {
    const store = await this.store(storeSlug);
    const settings = await this.settings(store);
    const domain = settings.site.canonicalDomain;
    if (!domain) {
      throw new NotFoundException(
        'This store has no canonical domain yet (SEO settings), so it has no sitemap.',
      );
    }
    const entries = await this.entries(store, settings);
    const parts = Math.max(1, Math.ceil(entries.length / SITEMAP_LIMIT));
    if (part === undefined) {
      return parts === 1
        ? urlsetXml(domain, entries, settings.sitemapRules)
        : indexXml(domain, parts);
    }
    if (part > parts) {
      throw new NotFoundException(`The sitemap has ${parts} part(s).`);
    }
    const slice = entries.slice(
      (part - 1) * SITEMAP_LIMIT,
      part * SITEMAP_LIMIT,
    );
    return urlsetXml(domain, slice, settings.sitemapRules);
  }

  // ---------------------------------------------------------------- helpers

  private async store(slug: string): Promise<Store> {
    const store = await this.prisma.branch.findFirst({
      where: { slug, type: BranchType.ONLINE },
      select: { id: true, slug: true, name: true },
    });
    if (!store?.slug) throw new NotFoundException('Online store not found.');
    return { id: store.id, slug: store.slug, name: store.name };
  }

  private async settings(store: Store): Promise<SeoSettings> {
    const saved = await this.prisma.seoConfig.findUnique({
      where: { storefrontId: store.id },
    });
    return readSettings(store.name, saved);
  }

  private async view(store: Store): Promise<SeoConfigDto> {
    const saved = await this.prisma.seoConfig.findUnique({
      where: { storefrontId: store.id },
    });
    const settings = readSettings(store.name, saved);
    return {
      storefront: store,
      site: settings.site,
      social: {
        ...settings.social,
        ogImageUrl: await this.imageUrl(settings.social.ogImageFileId),
      },
      robotsTxt: settings.robotsTxt,
      sitemapRules: settings.sitemapRules,
      updatedAt: saved?.updatedAt ?? null,
    };
  }

  private async checkImage(fileId: string): Promise<void> {
    const file = await this.prisma.file.findUnique({
      where: { id: fileId },
      select: { kind: true, status: true },
    });
    if (
      !file ||
      file.status !== FileStatus.READY ||
      file.kind !== FileKind.IMAGE
    ) {
      throw new BadRequestException(
        'ogImageFileId must be an image in the media library.',
      );
    }
  }

  private async imageUrl(fileId: string | null): Promise<string | null> {
    if (!fileId) return null;
    const file = await this.prisma.file.findUnique({ where: { id: fileId } });
    return file ? this.files.url(file) : null;
  }

  /** The store's sitemap URLs, built once and kept until the catalog changes. */
  private entries(
    store: Store,
    settings: SeoSettings,
  ): Promise<SitemapEntry[]> {
    const rules = JSON.stringify(settings.sitemapRules);
    const cached = this.sitemaps.get(store.id);
    if (
      cached &&
      cached.rules === rules &&
      Date.now() - cached.at < SITEMAP_TTL_MS
    ) {
      return cached.entries;
    }
    const entries = this.buildEntries(settings);
    this.sitemaps.set(store.id, { at: Date.now(), rules, entries });
    // A failure is for who asked; the next request builds again.
    entries.catch(() => {
      if (this.sitemaps.get(store.id)?.entries === entries) {
        this.sitemaps.delete(store.id);
      }
    });
    return entries;
  }

  private async buildEntries(settings: SeoSettings): Promise<SitemapEntry[]> {
    const rules = settings.sitemapRules;
    const [products, categoryIds, brands] = await Promise.all([
      rules.products.include
        ? this.prisma.product.findMany({
            where: SHOWN,
            select: { slug: true, updatedAt: true },
            orderBy: { slug: 'asc' },
          })
        : [],
      rules.categories.include ? this.categories.tree(true).then(flatten) : [],
      rules.brands.include
        ? this.prisma.brand.findMany({
            where: { isActive: true },
            select: { slug: true, updatedAt: true },
            orderBy: { slug: 'asc' },
          })
        : [],
    ]);
    const categories = categoryIds.length
      ? await this.prisma.category.findMany({
          where: { id: { in: categoryIds } },
          select: { slug: true, updatedAt: true },
          orderBy: { slug: 'asc' },
        })
      : [];
    const of = (
      source: SitemapSource,
      rows: { slug: string; updatedAt: Date }[],
    ) =>
      rows.map((row) => ({
        source,
        path: renderPath(rules[source].pathTemplate, row.slug),
        lastmod: row.updatedAt,
      }));
    return [
      ...of('products', products),
      ...of('categories', categories),
      ...of('brands', brands),
    ];
  }

  /** One page of products, categories or brands, and which of them the store shows. */
  private async records(query: SeoMetaQueryDto): Promise<{
    rows: {
      id: string;
      name: string;
      slug: string;
      category?: Ref;
      brand?: Ref | null;
    }[];
    total: number;
    shown: Set<string>;
  }> {
    const search = query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' as const } },
            { slug: { contains: query.search, mode: 'insensitive' as const } },
          ],
        }
      : {};
    const page = {
      select: { id: true, name: true, slug: true },
      orderBy: { name: 'asc' as const },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    };
    if (query.entityType === 'PRODUCT') {
      const where = { deletedAt: null, ...search };
      const [rows, total] = await Promise.all([
        this.prisma.product.findMany({
          where,
          ...page,
          select: { ...page.select, category: REF, brand: REF },
        }),
        this.prisma.product.count({ where }),
      ]);
      const shown = await this.prisma.product.findMany({
        where: { id: { in: rows.map((r) => r.id) }, ...SHOWN },
        select: { id: true },
      });
      return { rows, total, shown: new Set(shown.map((r) => r.id)) };
    }
    if (query.entityType === 'CATEGORY') {
      const [rows, total, tree] = await Promise.all([
        this.prisma.category.findMany({ where: search, ...page }),
        this.prisma.category.count({ where: search }),
        this.categories.tree(true),
      ]);
      return { rows, total, shown: new Set(flatten(tree)) };
    }
    const [rows, total, active] = await Promise.all([
      this.prisma.brand.findMany({ where: search, ...page }),
      this.prisma.brand.count({ where: search }),
      this.prisma.brand.findMany({
        where: { ...search, isActive: true },
        select: { id: true },
      }),
    ]);
    return { rows, total, shown: new Set(active.map((r) => r.id)) };
  }

  private async pageMeta(
    store: Store,
    query: SeoMetaQueryDto,
  ): Promise<SeoMetaListDto> {
    const where = {
      storefrontId: store.id,
      ...(query.search && {
        OR: [
          { title: { contains: query.search, mode: 'insensitive' as const } },
          { slug: { contains: query.search, mode: 'insensitive' as const } },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.page.findMany({
        where,
        select: {
          id: true,
          title: true,
          slug: true,
          metaTitle: true,
          metaDescription: true,
          tags: true,
        },
        orderBy: { title: 'asc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.page.count({ where }),
    ]);
    const items: SeoMetaRowDto[] = rows.map((row) => ({
      entityType: 'PAGE',
      entityId: row.id,
      name: row.title,
      slug: row.slug,
      path: null,
      isActive: true,
      category: null,
      brand: null,
      seo: {
        metaTitle: row.metaTitle,
        metaDescription: row.metaDescription,
        tags: row.tags,
        longDescription: null,
      },
      hasOwn: true,
    }));
    return createPaginatedResult(items, total, query.page, query.limit);
  }
}

const REF = { select: { id: true, name: true } } as const;
type Ref = { id: string; name: string };

const SOURCE_OF: Record<Exclude<MetaEntityType, 'PAGE'>, SitemapSource> = {
  PRODUCT: 'products',
  CATEGORY: 'categories',
  BRAND: 'brands',
};

function flatten(nodes: CategoryTreeNodeDto[]): string[] {
  return nodes.flatMap((node) => [node.id, ...flatten(node.children)]);
}

const snapshot = (s: SeoSettings): AuditSnapshot => ({
  siteName: s.site.siteName,
  canonicalDomain: s.site.canonicalDomain,
  titleTemplate: s.site.titleTemplate,
  defaultMetaDescription: s.site.defaultMetaDescription,
  googleVerificationCode: s.site.googleVerificationCode,
  ogImage: s.social.ogImageFileId,
  ogTitleTemplate: s.social.ogTitleTemplate,
  twitterHandle: s.social.twitterHandle,
  robotsTxt: s.robotsTxt,
  sitemapRules: JSON.stringify(s.sitemapRules),
});
