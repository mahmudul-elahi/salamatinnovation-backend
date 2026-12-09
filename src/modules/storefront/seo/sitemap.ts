import type {
  ChangeFrequency,
  SitemapRuleDto,
  SitemapRulesDto,
  SitemapSource,
  UpdateSeoConfigDto,
} from './seo-config.dto.js';

/** Most URLs one sitemap file may hold (sitemaps.org). */
export const SITEMAP_LIMIT = 50_000;

export interface SeoSite {
  siteName: string;
  canonicalDomain: string | null;
  titleTemplate: string;
  defaultMetaDescription: string | null;
  googleVerificationCode: string | null;
}

export interface SeoSocial {
  ogImageFileId: string | null;
  ogTitleTemplate: string;
  twitterHandle: string | null;
}

export interface SeoSettings {
  site: SeoSite;
  social: SeoSocial;
  robotsTxt: string;
  sitemapRules: SitemapRulesDto;
}

const rule = (
  pathTemplate: string,
  priority: number,
  changeFrequency: ChangeFrequency,
): SitemapRuleDto => ({
  include: true,
  pathTemplate,
  priority,
  changeFrequency,
});

/** What a store uses until its settings are saved. */
export function defaultSettings(storeName: string): SeoSettings {
  return {
    site: {
      siteName: storeName,
      canonicalDomain: null,
      titleTemplate: `%s | ${storeName}`,
      defaultMetaDescription: null,
      googleVerificationCode: null,
    },
    social: {
      ogImageFileId: null,
      ogTitleTemplate: `%s | ${storeName}`,
      twitterHandle: null,
    },
    robotsTxt: 'User-agent: *\nAllow: /\n',
    sitemapRules: {
      products: rule('/product/{slug}', 0.8, 'daily'),
      categories: rule('/category/{slug}', 0.7, 'weekly'),
      brands: rule('/brand/{slug}', 0.6, 'weekly'),
    },
  };
}

/**
 * The saved settings over the defaults, section by section, so a key added
 * to the defaults later has a value for stores saved before.
 */
export function readSettings(
  storeName: string,
  saved: {
    site: unknown;
    social: unknown;
    robotsTxt: string;
    sitemapRules: unknown;
  } | null,
): SeoSettings {
  const base = defaultSettings(storeName);
  if (!saved) return base;
  const rules = (saved.sitemapRules ?? {}) as Partial<SitemapRulesDto>;
  return {
    site: { ...base.site, ...(saved.site as Partial<SeoSite>) },
    social: { ...base.social, ...(saved.social as Partial<SeoSocial>) },
    robotsTxt: saved.robotsTxt,
    sitemapRules: {
      products: { ...base.sitemapRules.products, ...rules.products },
      categories: { ...base.sitemapRules.categories, ...rules.categories },
      brands: { ...base.sitemapRules.brands, ...rules.brands },
    },
  };
}

/** The settings with the changes sent; fields left out keep their value. */
export function mergeSettings(
  current: SeoSettings,
  dto: UpdateSeoConfigDto,
): SeoSettings {
  const defined = <T extends object>(value: T | undefined) =>
    Object.fromEntries(
      Object.entries(value ?? {}).filter(([, v]) => v !== undefined),
    ) as Partial<T>;
  const rules = dto.sitemapRules ?? {};
  return {
    site: { ...current.site, ...defined(dto.site) },
    social: { ...current.social, ...defined(dto.social) },
    robotsTxt: dto.robotsTxt ?? current.robotsTxt,
    sitemapRules: {
      products: {
        ...current.sitemapRules.products,
        ...defined(rules.products),
      },
      categories: {
        ...current.sitemapRules.categories,
        ...defined(rules.categories),
      },
      brands: { ...current.sitemapRules.brands, ...defined(rules.brands) },
    },
  };
}

export const renderPath = (template: string, slug: string): string =>
  template.replace('{slug}', encodeURIComponent(slug));

/** robots.txt, with a Sitemap line when it has none and the domain is known. */
export function robotsTxt(settings: SeoSettings): string {
  const text = settings.robotsTxt.replace(/\r\n/g, '\n').trimEnd();
  const domain = settings.site.canonicalDomain;
  const hasSitemap = /^\s*sitemap\s*:/im.test(text);
  return domain && !hasSitemap
    ? `${text}\n\nSitemap: ${domain}/sitemap.xml\n`
    : `${text}\n`;
}

export interface SitemapEntry {
  source: SitemapSource;
  path: string;
  lastmod: Date;
}

const escapeXml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';

export function urlsetXml(
  domain: string,
  entries: readonly SitemapEntry[],
  rules: SitemapRulesDto,
): string {
  const urls = entries.map((entry) => {
    const r = rules[entry.source];
    return (
      `  <url><loc>${escapeXml(domain + entry.path)}</loc>` +
      `<lastmod>${entry.lastmod.toISOString()}</lastmod>` +
      `<changefreq>${r.changeFrequency}</changefreq>` +
      `<priority>${r.priority.toFixed(1)}</priority></url>`
    );
  });
  return `${HEAD}<urlset xmlns="${NS}">\n${urls.join('\n')}\n</urlset>\n`;
}

/** An index of /sitemap-1.xml, /sitemap-2.xml… on the store's domain. */
export function indexXml(domain: string, parts: number): string {
  const items = Array.from(
    { length: parts },
    (_, i) =>
      `  <sitemap><loc>${escapeXml(`${domain}/sitemap-${i + 1}.xml`)}</loc></sitemap>`,
  );
  return `${HEAD}<sitemapindex xmlns="${NS}">\n${items.join('\n')}\n</sitemapindex>\n`;
}
