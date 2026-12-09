import { describe, expect, it } from 'vitest';
import {
  defaultSettings,
  indexXml,
  mergeSettings,
  readSettings,
  renderPath,
  robotsTxt,
  urlsetXml,
} from '../../../../../src/modules/storefront/seo/sitemap.js';

describe('SEO settings', () => {
  it('uses the store name in the defaults', () => {
    const s = defaultSettings('TEKZO');
    expect(s.site.siteName).toBe('TEKZO');
    expect(s.site.titleTemplate).toBe('%s | TEKZO');
    expect(s.sitemapRules.products.pathTemplate).toBe('/product/{slug}');
  });

  it('fills keys a saved row lacks from the defaults', () => {
    const s = readSettings('TEKZO', {
      site: { siteName: 'Tekzo BD' },
      social: {},
      robotsTxt: 'User-agent: *',
      sitemapRules: { products: { priority: 0.5 } },
    });
    expect(s.site).toMatchObject({
      siteName: 'Tekzo BD',
      titleTemplate: '%s | TEKZO',
    });
    expect(s.sitemapRules.products).toMatchObject({
      priority: 0.5,
      pathTemplate: '/product/{slug}',
      include: true,
    });
  });

  it('changes only what is sent, and keeps explicit nulls', () => {
    const base = mergeSettings(defaultSettings('TEKZO'), {
      site: { canonicalDomain: 'https://tekzo.com' },
    });
    const next = mergeSettings(base, {
      site: { canonicalDomain: null, siteName: undefined },
      sitemapRules: { brands: { include: false } },
    });
    expect(next.site.canonicalDomain).toBeNull();
    expect(next.site.siteName).toBe('TEKZO');
    expect(next.sitemapRules.brands).toMatchObject({
      include: false,
      priority: 0.6,
    });
    expect(next.sitemapRules.products.include).toBe(true);
  });
});

describe('robots.txt', () => {
  it('adds a Sitemap line once the domain is known', () => {
    const s = mergeSettings(defaultSettings('TEKZO'), {
      site: { canonicalDomain: 'https://tekzo.com' },
    });
    expect(robotsTxt(s)).toBe(
      'User-agent: *\nAllow: /\n\nSitemap: https://tekzo.com/sitemap.xml\n',
    );
  });

  it('keeps a Sitemap line the store wrote, and adds none without a domain', () => {
    const own = mergeSettings(defaultSettings('T'), {
      site: { canonicalDomain: 'https://tekzo.com' },
      robotsTxt: 'User-agent: *\r\nsitemap: https://cdn.tekzo.com/s.xml',
    });
    expect(robotsTxt(own)).toBe(
      'User-agent: *\nsitemap: https://cdn.tekzo.com/s.xml\n',
    );
    expect(robotsTxt(defaultSettings('T'))).toBe('User-agent: *\nAllow: /\n');
  });
});

describe('sitemap XML', () => {
  const rules = defaultSettings('T').sitemapRules;

  it('renders paths with the slug encoded', () => {
    expect(renderPath('/p/{slug}/x', 'a b&c')).toBe('/p/a%20b%26c/x');
  });

  it('lists each URL with its rule, escaped', () => {
    const xml = urlsetXml(
      'https://t.com',
      [
        {
          source: 'products',
          path: '/product/a&b',
          lastmod: new Date('2026-12-01T00:00:00Z'),
        },
      ],
      rules,
    );
    expect(xml).toContain(
      '<url><loc>https://t.com/product/a&amp;b</loc><lastmod>2026-12-01T00:00:00.000Z</lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>',
    );
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });

  it('indexes the parts on the store domain', () => {
    const xml = indexXml('https://t.com', 2);
    expect(xml).toContain('<loc>https://t.com/sitemap-1.xml</loc>');
    expect(xml).toContain('<loc>https://t.com/sitemap-2.xml</loc>');
    expect(xml).toContain('<sitemapindex');
  });
});
