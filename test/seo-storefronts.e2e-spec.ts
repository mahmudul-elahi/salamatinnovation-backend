import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { SeoConfig } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { SHOWN } from '../src/modules/storefront/catalogue/catalogue.service.js';
import { SiteSeoService } from '../src/modules/storefront/seo/site-seo.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`): the online stores salamat and tekzo, and demo
// products shown on the storefront.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const CASHIER = {
  email: 'cashier@salamatinnovation.com',
  password: 'Cashier@123456',
};

describe('SEO for both storefronts (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let cashier: string;
  const saved: SeoConfig[] = [];
  let product: { id: string; slug: string };

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const put = (store: string, body: object) =>
    http()
      .put(`/api/seo/storefronts/${store}/config`)
      .set(as(admin))
      .send(body);

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(RedisThrottlerStorage)
      .useValue({
        increment: async () => ({
          totalHits: 1,
          timeToExpire: 60,
          isBlocked: false,
          timeToBlockExpire: 0,
        }),
      })
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    admin = data(await http().post('/api/auth/login').send(ADMIN)).accessToken;
    cashier = data(
      await http().post('/api/auth/login').send(CASHIER),
    ).accessToken;
    saved.push(...(await prisma.seoConfig.findMany()));
    await prisma.seoConfig.deleteMany();
    product = await prisma.product.findFirstOrThrow({
      where: SHOWN,
      select: { id: true, slug: true },
    });
  });

  afterAll(async () => {
    await prisma.product.update({
      where: { id: product.id },
      data: { isOnline: true },
    });
    await prisma.seoConfig.deleteMany();
    for (const row of saved) {
      await prisma.seoConfig.create({
        data: {
          ...row,
          site: row.site as object,
          social: row.social as object,
          sitemapRules: row.sitemapRules as object,
        },
      });
    }
    await app.close();
  });

  it('gives a store that never saved its settings the defaults', async () => {
    const res = await http()
      .get('/api/seo/storefronts/tekzo/config')
      .set(as(admin));
    expect(res.status).toBe(200);
    expect(data(res)).toMatchObject({
      storefront: { slug: 'tekzo' },
      site: { canonicalDomain: null },
      sitemapRules: { products: { pathTemplate: '/product/{slug}' } },
      updatedAt: null,
    });
    expect(data(res).site.titleTemplate).toContain('%s');
  });

  it('checks the rules and saves only what is sent', async () => {
    for (const body of [
      { site: { titleTemplate: 'No placeholder' } },
      { site: { canonicalDomain: 'http://tekzo.com' } },
      { site: { canonicalDomain: 'https://tekzo.com/' } },
      { sitemapRules: { products: { pathTemplate: '/product/x' } } },
      { sitemapRules: { brands: { priority: 1.5 } } },
    ]) {
      expect((await put('tekzo', body)).status).toBe(400);
    }

    const res = await put('tekzo', {
      site: { canonicalDomain: 'https://tekzo.example', siteName: 'TEKZO' },
      social: { twitterHandle: 'tekzobd' },
      sitemapRules: { products: { pathTemplate: '/p/{slug}' } },
    });
    expect(res.status).toBe(200);
    expect(data(res)).toMatchObject({
      site: { canonicalDomain: 'https://tekzo.example', siteName: 'TEKZO' },
      social: { twitterHandle: '@tekzobd' },
      sitemapRules: {
        products: { pathTemplate: '/p/{slug}', priority: 0.8 },
        brands: { pathTemplate: '/brand/{slug}' },
      },
    });
    expect(data(res).updatedAt).not.toBeNull();
  });

  it('keeps the two stores apart', async () => {
    const salamat = await http()
      .get('/api/seo/storefronts/salamat/config')
      .set(as(admin));
    expect(data(salamat).site.canonicalDomain).toBeNull();

    const missing = await http().get(
      '/api/storefront/sitemap.xml?store=salamat',
    );
    expect(missing.status).toBe(404);
  });

  it('serves robots.txt as text, with the sitemap line', async () => {
    const res = await http().get('/api/storefront/robots.txt?store=tekzo');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('Sitemap: https://tekzo.example/sitemap.xml');
  });

  it('lists shown products in the sitemap, and drops a hidden one', async () => {
    const res = await http().get('/api/storefront/sitemap.xml?store=tekzo');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/xml');
    const loc = `<loc>https://tekzo.example/p/${encodeURIComponent(product.slug)}</loc>`;
    expect(res.text).toContain(loc);
    expect(res.text).toMatch(/<lastmod>\d{4}-\d\d-\d\dT/);

    await prisma.product.update({
      where: { id: product.id },
      data: { isOnline: false },
    });
    // The admin API emits the catalog event; here the row changed directly.
    app.get(SiteSeoService).forgetSitemaps();
    const after = await http().get('/api/storefront/sitemap.xml?store=tekzo');
    expect(after.text).not.toContain(loc);
  });

  it('previews the sitemap for staff', async () => {
    const res = await http()
      .get('/api/seo/storefronts/tekzo/sitemap-preview')
      .set(as(admin));
    expect(res.status).toBe(200);
    expect(data(res).total).toBe(
      data(res).counts.products +
        data(res).counts.categories +
        data(res).counts.brands,
    );
    expect(data(res).warnings).toEqual([]);
  });

  it('lists products with their effective meta and path', async () => {
    await prisma.product.update({
      where: { id: product.id },
      data: { isOnline: true },
    });
    const res = await http()
      .get(
        `/api/seo/storefronts/tekzo/meta?entityType=PRODUCT&search=${encodeURIComponent(product.slug)}`,
      )
      .set(as(admin));
    expect(res.status).toBe(200);
    const row = (data(res).items as { entityId: string }[]).find(
      (r) => r.entityId === product.id,
    );
    expect(row).toMatchObject({
      path: `/p/${product.slug}`,
      isActive: true,
      hasOwn: false,
      category: { id: expect.any(String), name: expect.any(String) },
    });
    expect(row).toHaveProperty('brand');
  });

  it('gives the storefront its settings without signing in', async () => {
    const res = await http().get(
      '/api/storefront/seo?store=tekzo&page=no-such-page',
    );
    expect(res.status).toBe(200);
    expect(data(res)).toMatchObject({
      site: { siteName: 'TEKZO' },
      social: { twitterHandle: '@tekzobd', ogImageUrl: null },
      page: null,
    });
    expect(data(res).social.ogImageFileId).toBeUndefined();
  });

  it('needs seo permissions to manage the settings', async () => {
    const res = await http()
      .get('/api/seo/storefronts/tekzo/config')
      .set(as(cashier));
    expect(res.status).toBe(403);
    const none = await http()
      .get('/api/seo/storefronts/nowhere/config')
      .set(as(admin));
    expect(none.status).toBe(404);
  });
});
