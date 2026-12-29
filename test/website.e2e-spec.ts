import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/bcrypt';
import {
  BranchType,
  OfferType,
  OrderPaymentMethod,
  OrderSource,
  OrderStatus,
} from '@prisma/client';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { CONTENT } from '../src/modules/cms/definitions.js';
import { SettingsService } from '../src/modules/settings/settings.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). The website is a small server of its own.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const PASSWORD = 'Person@123456';
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF',
);

describe('Website content and catalogue (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let website: Server;
  let png: Buffer;
  const refreshes: { secret: string; type: string; slug?: string }[] = [];
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const tokens = { admin: '', viewer: '', shopper: '', other: '' };
  type Who = keyof typeof tokens;
  const ids = {
    store: '',
    product: '',
    variant: '',
    category: '',
    child: '',
    brand: '',
    account: '',
    contact: '',
    item: '',
    pendingItem: '',
    review: '',
    /** Popups and pinned posts that were there before. */
    popups: [] as string[],
  };
  const files: string[] = [];
  const newPhone = () =>
    `+88017${Math.floor(Math.random() * 1e8)
      .toString()
      .padStart(8, '0')}`;

  const data = (res: request.Response) => res.body?.data;
  const call = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    who: Who | null = 'admin',
  ) => {
    const req = request(app.getHttpServer())[method](`/api/${path}`);
    if (who) void req.set('Authorization', `Bearer ${tokens[who]}`);
    return req;
  };
  const send = (
    method: Parameters<typeof call>[0],
    path: string,
    body?: object,
    who: Who | null = 'admin',
  ) => call(method, path, who).send(body);
  const ok = async (req: request.Test, status = 200) => {
    const res = await req;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    return data(res);
  };
  const refuse = async (req: request.Test, status: number, part = '') => {
    const res = await req;
    expect(res.status, JSON.stringify(res.body)).toBe(status);
    expect(JSON.stringify(res.body)).toContain(part);
  };
  const shop = (path: string) => ok(call('get', `storefront/${path}`, null));
  const refreshed = (type: string, slug?: string) =>
    vi.waitFor(
      () =>
        expect(refreshes).toContainEqual({
          secret: 'website-secret',
          type,
          ...(slug && { slug }),
        }),
      { timeout: 20_000, interval: 200 },
    );

  beforeAll(async () => {
    website = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        if (req.url === '/api/revalidate') refreshes.push(JSON.parse(body));
        res.end('{}');
      });
    });
    await new Promise<void>((done) => website.listen(0, '127.0.0.1', done));

    const fixture = await Test.createTestingModule({ imports: [AppModule] })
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
    app = fixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    // The website's address and secret, without touching saved settings.
    const settings = app.get(SettingsService);
    const real = settings.get.bind(settings) as (
      ...args: unknown[]
    ) => Promise<object>;
    vi.spyOn(settings, 'get').mockImplementation((async (
      group: { name: string },
      ...rest: unknown[]
    ) => ({
      ...(await real(group, ...rest)),
      ...(group.name === 'orders' && {
        storefrontUrl: `http://127.0.0.1:${(website.address() as AddressInfo).port}`,
        websiteRefreshSecret: 'website-secret',
      }),
    })) as never);

    png = await sharp({
      create: { width: 20, height: 10, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer();
    ids.popups = (
      await prisma.popup.findMany({ where: { isActive: true } })
    ).map((p) => p.id);
    ids.store = (
      await prisma.branch.create({
        data: {
          code: tag.toUpperCase(),
          slug: tag,
          name: `${tag} Store`,
          type: BranchType.ONLINE,
          timezone: 'Asia/Dhaka',
        },
      })
    ).id;
    const read = await prisma.permission.findUniqueOrThrow({
      where: { name: 'sliders:read' },
    });
    await prisma.user.create({
      data: {
        email: `${tag}-viewer@example.com`,
        password: await hash(PASSWORD),
        name: `${tag} Viewer`,
        role: {
          create: {
            name: `${tag} Viewer`,
            permissions: { create: [{ permissionId: read.id }] },
          },
        },
      },
    });
    const login = async (email: string, password: string) =>
      (await ok(send('post', 'auth/login', { email, password }, null)))
        .accessToken as string;
    tokens.admin = await login(ADMIN.email, ADMIN.password);
    tokens.viewer = await login(`${tag}-viewer@example.com`, PASSWORD);

    ids.category = (
      await ok(send('post', 'categories', { name: `${tag} Top` }), 201)
    ).id;
    ids.child = (
      await ok(
        send('post', 'categories', {
          name: `${tag} Child`,
          parentId: ids.category,
        }),
        201,
      )
    ).id;
    ids.brand = (
      await prisma.brand.create({ data: { name: `${tag} Brand`, slug: tag } })
    ).id;
    const product = await ok(
      send('post', 'products', {
        name: `${tag} Zanyphone Ultra`,
        categoryId: ids.child,
        brandId: ids.brand,
        variants: [
          {
            sku: `${tag}-SKU`.toUpperCase(),
            attributeValueIds: [],
            maxRetailPrice: '1000',
          },
        ],
      }),
      201,
    );
    ids.product = product.id;
    ids.variant = product.variants[0].id;
    await prisma.product.update({
      where: { id: ids.product },
      data: { isOnline: true },
    });
    await prisma.stockLevel.create({
      data: { branchId: ids.store, variantId: ids.variant, quantity: 3 },
    });

    for (const who of ['shopper', 'other'] as const) {
      tokens[who] = (
        await ok(
          send(
            'post',
            'storefront/auth/register',
            {
              name: `${tag} ${who}`,
              email: `${tag}-${who}@example.com`,
              phone: newPhone(),
              password: PASSWORD,
            },
            null,
          ),
          201,
        )
      ).token;
    }
    ids.contact = (
      await prisma.contact.create({
        data: {
          name: `${tag} Buyer`,
          phone: newPhone(),
          isCustomer: true,
          origin: 'PEOPLE_CUSTOMER',
          type: 'ONLINE_CUSTOMER',
        },
      })
    ).id;
    ids.account = (
      await prisma.customerAccount.update({
        where: { email: `${tag}-shopper@example.com` },
        data: { contactId: ids.contact },
      })
    ).id;
    const order = async (status: OrderStatus, n: number) =>
      (
        await prisma.order.create({
          data: {
            number: `${tag}-${n}`,
            numberValue: 0,
            source: OrderSource.STOREFRONT,
            status,
            customerId: ids.contact,
            accountId: ids.account,
            paymentMethod: OrderPaymentMethod.COD,
            goodsTotal: 1000,
            grandTotal: 1000,
            recipientName: tag,
            recipientPhone: '+8801700000000',
            street: 'x',
            items: {
              create: {
                variantId: ids.variant,
                quantity: 1,
                unitPrice: 1000,
                lineTotal: 1000,
              },
            },
          },
          include: { items: true },
        })
      ).items[0].id;
    ids.item = await order(OrderStatus.COMPLETE, 1);
    ids.pendingItem = await order(OrderStatus.PENDING, 2);
  });

  afterAll(async () => {
    if (prisma) {
      const mine = { startsWith: tag };
      await prisma.review.deleteMany({ where: { productId: ids.product } });
      await prisma.order.deleteMany({ where: { customerId: ids.contact } });
      await prisma.customerAccount.deleteMany({ where: { name: mine } });
      await prisma.contact.deleteMany({ where: { name: mine } });
      await prisma.offer.deleteMany({ where: { title: mine } });
      await prisma.jobApplicant.deleteMany({ where: { name: mine } });
      await prisma.career.deleteMany({ where: { heading: mine } });
      await prisma.page.deleteMany({ where: { storefrontId: ids.store } });
      await prisma.slider.deleteMany({ where: { heading: mine } });
      await prisma.popup.deleteMany({ where: { name: mine } });
      await prisma.popup.updateMany({
        where: { id: { in: ids.popups } },
        data: { isActive: true },
      });
      await prisma.faq.deleteMany({ where: { question: mine } });
      await prisma.faqCategory.deleteMany({ where: { name: mine } });
      await prisma.newsPost.deleteMany({ where: { heading: mine } });
      await prisma.blogPost.deleteMany({ where: { title: mine } });
      await prisma.blogCategory.deleteMany({ where: { name: mine } });
      await prisma.blogTag.deleteMany({ where: { name: mine } });
      await prisma.teamMember.deleteMany({ where: { name: mine } });
      await prisma.outlet.deleteMany({ where: { name: mine } });
      await prisma.happyCustomer.deleteMany({ where: { name: mine } });
      await prisma.pressArticle.deleteMany({ where: { headline: mine } });
      await prisma.vlog.deleteMany({ where: { title: mine } });
      await prisma.contactMessage.deleteMany({ where: { name: mine } });
      await prisma.stockLevel.deleteMany({
        where: { variantId: ids.variant },
      });
      await prisma.product.deleteMany({ where: { name: mine } });
      await prisma.category.deleteMany({ where: { parentId: ids.category } });
      await prisma.category.deleteMany({ where: { name: mine } });
      await prisma.brand.deleteMany({ where: { name: mine } });
      await prisma.user.deleteMany({ where: { email: mine } });
      await prisma.role.deleteMany({ where: { name: mine } });
      await prisma.branch.deleteMany({ where: { id: ids.store } });
    }
    await app?.close();
    website?.close();
  });

  // ---------------------------------------------------------------- content

  /** What each kind needs, and a change to it. */
  const samples = (): Record<string, [object, object]> => ({
    page: [
      { title: `${tag} Page`, storefrontId: ids.store },
      { metaTitle: 'Meta' },
    ],
    slider: [{ heading: `${tag} Slider`, url: '/shop' }, { text: 'New' }],
    popup: [{ name: `${tag} Popup` }, { url: 'https://example.com' }],
    reel: [
      { productId: ids.product, videoUrl: 'https://youtu.be/x' },
      { isActive: false },
    ],
    faqCategory: [{ name: `${tag} Faqs` }, { sortOrder: 3 }],
    faq: [{ question: `${tag} Why?`, answer: 'So.' }, { answerBn: 'তাই' }],
    newsPost: [{ heading: `${tag} News` }, { description: '<p>x</p>' }],
    blogCategory: [{ name: `${tag} Blog` }, { color: 'red' }],
    blogTag: [{ name: `${tag} Tag` }, { name: `${tag} Label` }],
    blogPost: [
      { title: `${tag} Post`, content: 'x', categoryId: 'CATEGORY' },
      { excerpt: 'Short' },
    ],
    teamMember: [{ name: `${tag} Ann`, designation: 'CEO' }, { about: 'x' }],
    outlet: [
      { name: `${tag} Outlet`, opensAt: '10:00', closesAt: '20:00' },
      { closedOn: 'FRIDAY' },
    ],
    career: [
      { heading: `${tag} Job`, type: 'Full time', deadline: '2099-01-01' },
      { vacancies: 4 },
    ],
    happyCustomer: [
      { name: `${tag} Bob`, quote: 'Yes', rating: 5, date: '2026-01-02' },
      { rating: 4 },
    ],
    pressArticle: [
      {
        outlet: 'Daily',
        headline: `${tag} Headline`,
        url: 'https://example.com/a',
        date: '2026-01-02',
      },
      { date: '2026-01-03' },
    ],
    vlog: [
      {
        title: `${tag} Vlog`,
        videoUrl: 'https://youtu.be/v',
        date: '2026-01-02',
      },
      { description: 'x' },
    ],
  });

  it.each(CONTENT.map((def) => [def.model, def] as const))(
    'adds, lists, changes and deletes: %s',
    async (model, def) => {
      const [create, change] = samples()[model];
      let body = create;
      let category: { id: string } | null = null;
      if (model === 'blogPost') {
        category = await prisma.blogCategory.create({
          data: { name: `${tag} Crud`, slug: `${tag}-crud` },
        });
        body = { ...create, categoryId: category.id };
      }
      const made = await ok(send('post', def.path, body), 201);
      expect(made).toMatchObject(body);
      if (def.slug) expect(made.slug).toMatch(new RegExp(`^${tag}-`));
      const text = encodeURIComponent(String(made[def.label]));
      const { items } = await ok(
        call('get', `${def.path}?limit=100&search=${text}`),
      );
      expect(items.map((i: { id: string }) => i.id)).toContain(made.id);
      expect(
        await ok(send('patch', `${def.path}/${made.id}`, change)),
      ).toMatchObject({ ...body, ...change });
      if (def.images) {
        const [key, { field }] = Object.entries(def.images)[0];
        const url = field.replace('FileId', 'Url');
        const path = `${def.path}/${made.id}/images/${key}`;
        const set = await ok(call('put', path).attach('file', png, 'a.png'));
        expect(set[url]).toContain('/api/public/files/');
        expect((await ok(call('delete', path)))[url]).toBeNull();
      }
      await refuse(send('post', def.path, { ...body, hack: 1 }), 400, 'hack');
      // A slider may be no more than an image.
      if (model !== 'slider') await refuse(send('post', def.path, {}), 400);
      await ok(call('delete', `${def.path}/${made.id}`), 204);
      await refuse(call('get', `${def.path}/${made.id}`), 404);
      if (category) {
        await prisma.blogCategory.delete({ where: { id: category.id } });
      }
      const log = await prisma.auditLog.findMany({
        where: { entityType: def.entity, entityId: made.id },
        select: { action: true },
      });
      expect(log.map((l) => l.action)).toEqual(
        expect.arrayContaining(['CREATED', 'UPDATED', 'DELETED']),
      );
    },
  );

  it('needs the permission of each kind', async () => {
    await ok(call('get', 'cms/sliders', 'viewer'));
    await refuse(send('post', 'cms/sliders', {}, 'viewer'), 403);
    await refuse(call('get', 'cms/faqs', 'viewer'), 403);
    await refuse(call('get', 'careers/applicants', 'viewer'), 403);
    await refuse(call('get', 'cms/sliders', null), 401);
    await refuse(call('get', 'cms/sliders', 'shopper'), 401);
  });

  it('keeps slugs unique and links safe', async () => {
    const add = (body: object) => send('post', 'cms/news', body);
    const heading = `${tag} Twice`;
    const first = await ok(add({ heading }), 201);
    const second = await ok(add({ heading }), 201);
    expect(second.slug).toBe(`${first.slug}-2`);
    await refuse(add({ heading, slug: first.slug }), 409, 'slug');
    await refuse(
      send('post', 'cms/sliders', { url: 'javascript:alert(1)' }),
      400,
      'web address',
    );
    const shopId = (
      await prisma.branch.findFirstOrThrow({
        where: { type: { not: BranchType.ONLINE } },
      })
    ).id;
    await refuse(add({ heading, storefrontId: shopId }), 400, 'online store');
    await refuse(
      send('post', 'cms/reels', {
        productId: ids.store,
        videoUrl: 'https://youtu.be/x',
      }),
      400,
      'does not exist',
    );
  });

  it('saves a page of blocks and shows it without signing in', async () => {
    const page = await ok(
      send('post', 'cms/pages', {
        title: `${tag} About`,
        slug: 'about-us',
        storefrontId: ids.store,
      }),
      201,
    );
    expect(page.createdBy).toMatchObject({ name: expect.any(String) });
    expect(await ok(call('get', `cms/pages/${page.id}`))).toMatchObject({
      createdBy: page.createdBy,
    });
    const heading = (id: string, isActive: boolean) => ({
      id,
      type: 'heading',
      props: { text: id },
      isActive,
      children: [],
    });
    const blocks = [
      {
        id: 's',
        type: 'section',
        props: { layout: { gap: 2 } },
        isActive: true,
        children: [heading('on', true), heading('off', false)],
      },
    ];
    const path = `cms/pages/${page.id}/blocks`;
    await ok(send('put', path, { blocks }));
    expect((await ok(call('get', path))).blocks).toEqual(blocks);
    await refuse(send('put', path, { blocks: [{ type: 'x' }] }), 400, 'type');
    const shown = await shop(`pages/about-us?store=${tag}`);
    expect(shown.title).toBe(`${tag} About`);
    expect(JSON.stringify(shown)).not.toContain('createdBy');
    expect(shown.blocks[0].children.map((b: { id: string }) => b.id)).toEqual([
      'on',
    ]);
    await refuse(call('get', 'storefront/pages/about-us', null), 400, 'store');
    await refuse(
      call('get', 'storefront/pages/about-us?store=nowhere', null),
      404,
    );
  });

  it("shows a store its own content and everyone's", async () => {
    const add = (heading: string, storefrontId: string | null) =>
      ok(
        send('post', 'cms/sliders', { heading: tag + heading, storefrontId }),
        201,
      );
    await add(' all', null);
    await add(' own', ids.store);
    const seen = async (query: string) =>
      (await shop(`sliders${query}`)).items
        .map((s: { heading: string | null }) => s.heading)
        .filter((h: string | null) => h?.startsWith(`${tag} `));
    expect((await seen(`?store=${tag}`)).sort()).toEqual([
      `${tag} all`,
      `${tag} own`,
    ]);
    expect(await seen('')).toEqual([`${tag} all`]);
  });

  it('hides a page that is off, and counts views of an answer', async () => {
    const page = await ok(
      send('post', 'cms/pages', {
        title: `${tag} Off`,
        slug: `${tag}-off`,
        storefrontId: ids.store,
        isActive: false,
      }),
      201,
    );
    const path = `storefront/pages/${tag}-off?store=${tag}`;
    await refuse(call('get', path, null), 404);
    await ok(send('patch', `cms/pages/${page.id}`, { isActive: true }));
    await ok(call('get', path, null));

    const category = await ok(
      send('post', 'cms/faq-categories', { name: `${tag} Asked` }),
      201,
    );
    const faq = await ok(
      send('post', 'cms/faqs', {
        question: `${tag} Why?`,
        answer: '<p>So.</p>',
        categoryId: category.id,
      }),
      201,
    );
    expect(faq.views).toBe(0);
    await ok(send('post', `storefront/faqs/${faq.id}/view`, {}, null), 204);
    expect((await ok(call('get', `cms/faqs/${faq.id}`))).views).toBe(1);

    const news = await ok(
      send('post', 'cms/news', {
        heading: `${tag} Open`,
        description: '<p>x</p>',
        metaTitle: 'Open now',
        metaDescription: 'Come in',
      }),
      201,
    );
    expect(news).toMatchObject({ metaTitle: 'Open now' });
    await ok(
      send('post', 'cms/news', { heading: `${tag} Two`, description: 'x' }),
      201,
    );
    const pages = await Promise.all(
      [1, 2].map((page) => shop(`news?limit=1&page=${page}`)),
    );
    expect(pages[0].items[0].id).not.toBe(pages[1].items[0].id);
  });

  it('has one popup at a time', async () => {
    const add = (name: string) =>
      ok(send('post', 'cms/popups', { name, isActive: true }), 201);
    const first = await add(`${tag} One`);
    const second = await add(`${tag} Two`);
    expect((await shop('popup')).popup.id).toBe(second.id);
    expect((await ok(call('get', `cms/popups/${first.id}`))).isActive).toBe(
      false,
    );
  });

  it('publishes, pins and counts blog posts', async () => {
    const category = await ok(
      send('post', 'cms/blog-categories', { name: `${tag} Guides` }),
      201,
    );
    const label = await ok(
      send('post', 'cms/blog-tags', { name: `${tag} Tips` }),
      201,
    );
    const add = (title: string, more: object = {}) =>
      ok(
        send('post', 'cms/blog-posts', {
          title: `${tag} ${title}`,
          content: 'text',
          categoryId: category.id,
          isPublished: true,
          ...more,
        }),
        201,
      );
    const a = await add('A', { isPinned: true, tagIds: [label.id] });
    const b = await add('B', { isPinned: true, isFeatured: true });
    const c = await add('C');
    await add('Draft', { isPublished: false });
    await add('Later', { publishedAt: '2099-01-01T00:00:00Z' });
    expect(a).toMatchObject({ isPinned: true, tags: [{ id: label.id }] });
    expect(a.publishedAt).not.toBeNull();

    const list = async (query = '') => {
      const { items } = await shop(
        `blog/posts?category=${category.slug}${query}`,
      );
      return items.map((p: { id: string }) => p.id);
    };
    expect(await list()).toEqual([a.id, b.id, c.id]);
    expect(await list(`&tag=${label.slug}`)).toEqual([a.id]);
    expect(await list('&list=featured')).toEqual([b.id]);

    const { items: pinned } = await ok(
      call('get', 'cms/blog-posts?isPinned=true&limit=100'),
    );
    const others = pinned
      .map((p: { id: string }) => p.id)
      .filter((id: string) => id !== a.id && id !== b.id);
    const order = (list: string[]) =>
      send('put', 'cms/blog-posts/pinned-order', { ids: list });
    await refuse(order([b.id]), 400, 'every pinned post');
    await ok(order([...others, b.id, a.id]), 204);
    expect(await list()).toEqual([b.id, a.id, c.id]);

    const post = await shop(`blog/posts/${c.slug}`);
    expect(post.content).toBe('text');
    expect(post.related).toHaveLength(2);
    expect(post.related[0]).not.toHaveProperty('content');
    expect((await shop(`blog/posts/${c.slug}`)).views).toBe(1);
    await refuse(
      call('delete', `cms/blog-categories/${category.id}`),
      409,
      'in use',
    );
  });

  it('keeps a gallery per outlet', async () => {
    const area = await prisma.area.findFirstOrThrow();
    const outlet = await ok(
      send('post', 'cms/outlets', {
        name: `${tag} Gallery`,
        opensAt: '09:30',
        closesAt: '21:00',
        areaId: area.id,
      }),
      201,
    );
    expect(outlet.district.id).toBe(area.districtId);
    const path = `cms/outlets/${outlet.id}/gallery`;
    const { images } = await ok(
      call('post', path).attach('file', png, 'a.png'),
      201,
    );
    expect((await shop(`outlets/${outlet.slug}`)).images).toEqual(images);
    const left = await ok(call('delete', `${path}/${images[0].id}`));
    expect(left.images).toEqual([]);
  });

  // ----------------------------------------------------------------- careers

  it('takes job applications until the deadline', async () => {
    const add = (heading: string, deadline: string | null) =>
      ok(
        send('post', 'careers', {
          heading: `${tag} ${heading}`,
          type: 'Full time',
          deadline,
        }),
        201,
      );
    const job = await add('Seller', null);
    const closed = await add('Closed', '2026-01-01');
    const apply = (slug: string, cv: Buffer | null, name = 'cv.pdf') => {
      const req = call('post', `storefront/careers/${slug}/applications`, null)
        .field('name', `${tag} Candidate`)
        .field('email', 'candidate@example.com')
        .field('phone', '01712345678')
        .field('age', '');
      return cv ? req.attach('cv', cv, name) : req;
    };
    await refuse(apply(job.slug, null), 400, 'cv');
    await refuse(apply(job.slug, png, 'cv.png'), 400, 'PDF or Word');
    await refuse(apply(closed.slug, PDF), 409, 'closed');
    await ok(apply(job.slug, PDF).attach('photo', png, 'me.png'), 204);

    const { items } = await ok(
      call('get', `careers/applicants?careerId=${job.id}`),
    );
    expect(items).toHaveLength(1);
    const path = `careers/applicants/${items[0].id}`;
    const detail = await ok(call('get', path));
    expect(detail).toMatchObject({
      phone: '+8801712345678',
      status: 'PENDING',
      career: { id: job.id },
    });
    expect(detail.cvUrl).toContain('X-Amz-Signature');
    expect(detail.photoUrl).not.toBeNull();
    const row = await prisma.jobApplicant.findUniqueOrThrow({
      where: { id: items[0].id },
    });
    files.push(row.cvFileId, row.photoFileId!);
    expect(
      (await ok(send('patch', path, { status: 'SHORTLISTED' }))).status,
    ).toBe('SHORTLISTED');
    await refuse(call('delete', `careers/${job.id}`), 409, 'in use');
    await ok(call('delete', path), 204);
    expect(await prisma.file.count({ where: { id: { in: files } } })).toBe(0);
  });

  it('keeps messages from the contact form', async () => {
    const message = {
      name: `${tag} Visitor`,
      email: 'visitor@example.com',
      subject: 'Hello',
      message: 'Open on Friday?',
    };
    const path = 'storefront/contact-messages';
    await refuse(send('post', path, { ...message, email: 'x' }, null), 400);
    await ok(send('post', path, message, null), 204);
    const list = async (query: string) =>
      (await ok(call('get', `cms/contact-messages?search=${tag}${query}`)))
        .items;
    const [row] = await list('&isRead=false');
    expect(row).toMatchObject(message);
    await ok(call('post', `cms/contact-messages/${row.id}/read`));
    expect(await list('&isRead=false')).toEqual([]);
    await ok(call('delete', `cms/contact-messages/${row.id}`), 204);
  });

  // --------------------------------------------------------------- catalogue

  describe('catalogue', () => {
    it('lists by category, brand, price and search', async () => {
      const found = async (query: string) =>
        (await shop(`products?${query}`)).items.map(
          (p: { id: string }) => p.id,
        );
      const top = await prisma.category.findUniqueOrThrow({
        where: { id: ids.category },
      });
      const list = await shop(`products?category=${top.slug}`);
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({
        id: ids.product,
        price: '1000.00',
        inStock: true,
        brand: { slug: tag },
      });
      expect(list.items[0]).not.toHaveProperty('words');
      expect(list.brands).toHaveLength(1);
      expect(await found(`brand=${tag}&maxPrice=999`)).toEqual([]);
      expect(await found(`brand=${tag}&isNew=true`)).toEqual([ids.product]);
      expect(await found('search=zanyfone')).toEqual([ids.product]);
      expect(await found('search=zanyphone%20ultra')).toEqual([ids.product]);
      expect((await shop(`categories/${top.slug}`)).children).toHaveLength(1);
      expect((await shop(`brands/${tag}`)).productCount).toBe(1);
      expect(
        (await shop('categories/showcase')).items.find(
          (c: { id: string }) => c.id === ids.category,
        ).products,
      ).toHaveLength(1);
      await refuse(
        call('get', 'storefront/products?category=nowhere', null),
        404,
      );
      await refuse(call('get', 'storefront/products?sortBy=x', null), 400);
    });

    it('shows a product with its offer price and stock', async () => {
      const { slug } = await prisma.product.findUniqueOrThrow({
        where: { id: ids.product },
      });
      await prisma.offer.create({
        data: {
          title: `${tag} Offer`,
          slug: `${tag}-offer`,
          type: OfferType.FLASH_SALE,
          startsAt: new Date(Date.now() - 60_000),
          endsAt: new Date(Date.now() + 3_600_000),
          items: { create: { variantId: ids.variant, specialPrice: 900 } },
        },
      });
      const page = await shop(`products/${slug}?store=${tag}`);
      expect(page).toMatchObject({
        price: '900.00',
        regularPrice: '1000.00',
        offerTitle: `${tag} Offer`,
        variants: [{ id: ids.variant, price: '900.00', stock: 3 }],
        reviews: { count: 0, average: null },
      });
      expect(page.breadcrumbs.map((c: { id: string }) => c.id)).toEqual([
        ids.category,
        ids.child,
      ]);
      const row = await prisma.product.findUniqueOrThrow({
        where: { id: ids.product },
      });
      expect(row.viewCount).toBe(1);
      const { items } = await shop('products/slugs');
      expect(items.map((i: { slug: string }) => i.slug)).toContain(slug);
      await prisma.product.update({
        where: { id: ids.product },
        data: { isOnline: false },
      });
      await refuse(call('get', `storefront/products/${slug}`, null), 404);
      await prisma.product.update({
        where: { id: ids.product },
        data: { isOnline: true },
      });
    });
  });

  // ----------------------------------------------------------------- reviews

  describe('reviews', () => {
    const path = () => `storefront/me/reviews/${ids.item}`;

    it('lets buyers review what they received', async () => {
      const { items } = await ok(
        call('get', 'storefront/me/delivered-items', 'shopper'),
      );
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ orderItemId: ids.item, review: null });
      const review = { rating: 4, comment: 'Good' };
      await refuse(
        send(
          'put',
          `storefront/me/reviews/${ids.pendingItem}`,
          review,
          'shopper',
        ),
        404,
      );
      await refuse(send('put', path(), review, 'other'), 404);
      await refuse(send('put', path(), { rating: 6 }, 'shopper'), 400);
      const saved = await ok(send('put', path(), review, 'shopper'));
      expect(saved).toMatchObject({
        ...review,
        status: 'PENDING',
        isVerified: true,
      });
      ids.review = saved.id;
      const photo = await ok(
        call('post', `${path()}/images`, 'shopper').attach(
          'file',
          png,
          'a.png',
        ),
        201,
      );
      expect(photo.images).toHaveLength(1);
    });

    it('shows them once approved, with the reply', async () => {
      const { slug } = await prisma.product.findUniqueOrThrow({
        where: { id: ids.product },
      });
      const list = () => shop(`products/${slug}/reviews`);
      expect((await list()).items).toEqual([]);
      const staff = `cms/reviews/${ids.review}`;
      await refuse(send('patch', staff, { rating: 5 }), 409, 'customer wrote');
      await ok(send('patch', staff, { status: 'APPROVED', reply: 'Thanks' }));
      expect(await list()).toMatchObject({
        summary: { average: 4, count: 1 },
        items: [{ reply: 'Thanks', isVerified: true }],
      });
      const { items } = await ok(
        call('get', `contacts/${ids.contact}/reviews`),
      );
      expect(items.map((r: { id: string }) => r.id)).toEqual([ids.review]);

      const typed = await ok(
        send('post', 'cms/reviews', {
          productId: ids.product,
          customerName: `${tag} Walk-in`,
          rating: 3,
        }),
        201,
      );
      expect(typed).toMatchObject({ isStaffEntry: true, isVerified: false });
      await ok(send('patch', `cms/reviews/${typed.id}`, { rating: 2 }));
      expect((await list()).summary).toMatchObject({ average: 3, count: 2 });
      expect((await ok(call('get', 'cms/reviews/summary'))).verified).toBe(
        await prisma.review.count({
          where: {
            status: 'APPROVED',
            isStaffEntry: false,
            orderItemId: { not: null },
          },
        }),
      );
    });

    it('looks again after the customer changes it', async () => {
      const changed = await ok(send('put', path(), { rating: 1 }, 'shopper'));
      expect(changed).toMatchObject({ rating: 1, status: 'PENDING' });
      await ok(call('delete', path(), 'shopper'), 204);
      expect(
        (await ok(call('get', 'storefront/me/reviews', 'shopper'))).items,
      ).toEqual([]);
    });
  });

  it('keeps a photo of the customer', async () => {
    const path = 'storefront/me/photo';
    const set = await ok(
      call('put', path, 'shopper').attach('file', png, 'me.png'),
    );
    expect(set.photoUrl).toContain('/api/public/files/');
    const { profile, devices } = await ok(
      call('get', 'storefront/me/dashboard', 'shopper'),
    );
    expect(profile.photoUrl).toBe(set.photoUrl);
    expect(devices).toEqual([]);
    expect((await ok(call('delete', path, 'shopper'))).photoUrl).toBeNull();
  });

  // ----------------------------------------------------------------- refresh

  it('tells the website what changed', { timeout: 30_000 }, async () => {
    refreshes.length = 0;
    const { slug } = await ok(
      send('post', 'cms/news', { heading: `${tag} Fresh` }),
      201,
    );
    await ok(send('post', 'cms/sliders', { heading: `${tag} Fresh` }), 201);
    await ok(
      send('patch', `products/${ids.product}`, { headline: 'Now better' }),
    );
    const product = await prisma.product.findUniqueOrThrow({
      where: { id: ids.product },
      include: { category: true },
    });
    await refreshed('slider');
    await refreshed('news', slug);
    await refreshed('product', product.slug);
    await refreshed('category', product.category.slug);
    await refreshed('brand', tag);
    await refreshed('shop');
  });
});
