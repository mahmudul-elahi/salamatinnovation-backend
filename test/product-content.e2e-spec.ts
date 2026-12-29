import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/bcrypt';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { isEan13 } from '../src/modules/product-content/barcodes/ean13.js';
import {
  type FetchedPage,
  FetchRefusedError,
} from '../src/modules/product-content/scraping/safe-fetch.js';
import { PageFetcher } from '../src/modules/product-content/scraping/spec-scraper.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Web pages for the scraper come from a fake fetcher;
// any other URL goes through the real one, with its address checks.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};

const SPEC_PAGE = `<!doctype html><html><body>
<table>
  <tr><th colspan="2">Display</th></tr>
  <tr><th>Size</th><td>6.2 inches</td></tr>
  <tr><th colspan="2">Battery</th></tr>
  <tr><td>Capacity</td><td>4000 mAh</td></tr>
</table></body></html>`;

describe('Product content: specs, SEO, media, care plans, gifts, barcodes (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const tokens = { admin: '', editor: '' };
  const editorEmail = `${tag}-editor@example.com`;
  const pages = new Map<string, string>([
    ['https://specs.example/phone', SPEC_PAGE],
    [
      'https://specs.example/about',
      '<html><body><p>About us</p></body></html>',
    ],
  ]);
  const realFetcher = new PageFetcher();

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const as = (who: keyof typeof tokens) => ({
    Authorization: `Bearer ${tokens[who]}`,
  });
  const login = async (email: string, password: string) => {
    const res = await http().post('/api/auth/login').send({ email, password });
    expect(res.status).toBe(200);
    return data(res).accessToken as string;
  };
  const binary = (
    res: request.Response,
    done: (e: null, b: Buffer) => void,
  ) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => done(null, Buffer.concat(chunks)));
  };

  const ids = {
    category: '',
    color: '',
    black: '',
    blue: '',
    storage: '',
    phone: '',
    charger: '',
    phoneVariants: [] as string[],
    chargerVariant: '',
    group: '',
    groupItems: {} as Record<string, string>,
    otherGroup: '',
    tekzo: '',
    store: '',
    carePlan: '',
    giftRule: '',
  };
  const jobIds: string[] = [];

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
      .overrideProvider(PageFetcher)
      .useValue({
        fetch: async (url: string): Promise<FetchedPage> => {
          const page = pages.get(url);
          if (page !== undefined) {
            return { url, body: Buffer.from(page), charset: 'utf-8' };
          }
          if (url.startsWith('https://specs.example/')) {
            throw new FetchRefusedError(
              'Failed to fetch the URL. Status: 404.',
            );
          }
          return realFetcher.fetch(url);
        },
      })
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const permissions = await prisma.permission.findMany({
      where: { name: { in: ['products:read', 'products:write'] } },
    });
    await prisma.user.create({
      data: {
        email: editorEmail,
        password: await hash('Editor@123456'),
        name: `${tag} Product Editor`,
        role: {
          create: {
            name: `${tag} Product Editor`,
            permissions: {
              create: permissions.map((p) => ({ permissionId: p.id })),
            },
          },
        },
      },
    });
    tokens.admin = await login(ADMIN.email, ADMIN.password);
    tokens.editor = await login(editorEmail, 'Editor@123456');

    const tekzo = await prisma.branch.findUniqueOrThrow({
      where: { slug: 'tekzo' },
    });
    ids.tekzo = tekzo.id;
    const store = await prisma.branch.findFirstOrThrow({
      where: { type: 'STORE' },
    });
    ids.store = store.id;

    const category = await http()
      .post('/api/categories')
      .set(as('admin'))
      .send({ name: `${tag} Phones` });
    ids.category = data(category).id;
    const color = await http()
      .post('/api/attributes')
      .set(as('admin'))
      .send({ name: `${tag} Color`, isColor: true, values: ['Black', 'Blue'] });
    ids.color = data(color).id;
    [ids.black, ids.blue] = data(color).values.map((v: { id: string }) => v.id);
    const storage = await http()
      .post('/api/attributes')
      .set(as('admin'))
      .send({ name: `${tag} Storage`, values: ['128GB'] });
    ids.storage = data(storage).id;

    const phone = await http()
      .post('/api/products')
      .set(as('admin'))
      .send({
        name: `${tag} Phone`,
        categoryId: ids.category,
        attributeIds: [ids.color],
        variants: [
          {
            sku: `${tag}-PH-BLK`,
            attributeValueIds: [ids.black],
            maxRetailPrice: '1499.50',
          },
          {
            sku: `${tag}-PH-BLU`,
            barcode: '4006381333931',
            attributeValueIds: [ids.blue],
            maxRetailPrice: '1599',
          },
        ],
      });
    expect(phone.status).toBe(201);
    ids.phone = data(phone).id;
    ids.phoneVariants = data(phone).variants.map((v: { id: string }) => v.id);

    const charger = await http()
      .post('/api/products')
      .set(as('admin'))
      .send({
        name: `${tag} Charger`,
        categoryId: ids.category,
        variants: [
          { sku: `${tag}-CHG`, attributeValueIds: [], maxRetailPrice: '20' },
        ],
      });
    expect(charger.status).toBe(201);
    ids.charger = data(charger).id;
    ids.chargerVariant = data(charger).variants[0].id;
  });

  afterAll(async () => {
    if (prisma) {
      const products = await prisma.product.findMany({
        where: { name: { startsWith: tag } },
        select: { id: true },
      });
      const productIds = products.map((p) => p.id);
      await prisma.giftRule.deleteMany({
        where: { productId: { in: productIds } },
      });
      await prisma.seoMeta.deleteMany({
        where: { entityId: { in: [...productIds, ids.category] } },
      });
      await prisma.product.deleteMany({ where: { id: { in: productIds } } });
      await prisma.specGroup.deleteMany({
        where: { name: { startsWith: tag }, parentId: { not: null } },
      });
      await prisma.specGroup.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.carePlan.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.attribute.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.category.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.documentJob.deleteMany({ where: { id: { in: jobIds } } });
      await prisma.user.deleteMany({ where: { email: editorEmail } });
      await prisma.role.deleteMany({ where: { name: { startsWith: tag } } });
    }
    await app?.close();
  });

  describe('specification groups', () => {
    it('are created with their items, one name per level', async () => {
      const res = await http()
        .post('/api/spec-groups')
        .set(as('admin'))
        .send({ name: `${tag} Display`, items: ['Size', { name: 'Type' }] });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        name: `${tag} Display`,
        items: [
          { name: 'Size', sortOrder: 1 },
          { name: 'Type', sortOrder: 2 },
        ],
      });
      ids.group = data(res).id;
      for (const item of data(res).items) ids.groupItems[item.name] = item.id;

      const twice = await http()
        .post('/api/spec-groups')
        .set(as('admin'))
        .send({ name: `${tag} DISPLAY` });
      expect(twice.status).toBe(409);

      const sameItem = await http()
        .post('/api/spec-groups')
        .set(as('admin'))
        .send({ name: `${tag} Camera`, items: ['Main', 'main'] });
      expect(sameItem.status).toBe(400);

      const other = await http()
        .post('/api/spec-groups')
        .set(as('admin'))
        .send({ name: `${tag} Camera`, items: ['Main'] });
      expect(other.status).toBe(201);
      ids.otherGroup = data(other).id;
    });

    it('swap item names in one edit, keeping their IDs', async () => {
      const res = await http()
        .patch(`/api/spec-groups/${ids.group}`)
        .set(as('admin'))
        .send({
          items: [
            { id: ids.groupItems['Size'], name: 'Type' },
            { id: ids.groupItems['Type'], name: 'Size' },
            'Resolution',
          ],
        });
      expect(res.status).toBe(200);
      expect(data(res).items).toEqual([
        expect.objectContaining({ id: ids.groupItems['Size'], name: 'Type' }),
        expect.objectContaining({ id: ids.groupItems['Type'], name: 'Size' }),
        expect.objectContaining({ name: 'Resolution' }),
      ]);
      // Back again, the new item matched by its name.
      const back = await http()
        .patch(`/api/spec-groups/${ids.group}`)
        .set(as('admin'))
        .send({
          items: [
            { id: ids.groupItems['Size'], name: 'Size' },
            { id: ids.groupItems['Type'], name: 'Type' },
            'resolution',
          ],
        });
      expect(back.status).toBe(200);
      ids.groupItems['Resolution'] = data(back).items[2].id;
      expect(data(back).items[2].name).toBe('resolution');
    });

    it('show in the lookups', async () => {
      const groups = await http()
        .get(`/api/lookups/spec-groups?search=${tag}`)
        .set(as('editor'));
      expect(data(groups).items.map((i: { label: string }) => i.label)).toEqual(
        [`${tag} Display`, `${tag} Camera`],
      );
      const items = await http()
        .get(`/api/lookups/spec-items?groupId=${ids.group}`)
        .set(as('editor'));
      expect(data(items).items.map((i: { label: string }) => i.label)).toEqual([
        'Size',
        'Type',
        'resolution',
      ]);
    });

    it('need specifications permissions', async () => {
      const res = await http()
        .post('/api/spec-groups')
        .set(as('editor'))
        .send({ name: `${tag} Nope` });
      expect(res.status).toBe(403);
    });
  });

  describe('product specifications', () => {
    it('are added row by row; the item must belong to the group', async () => {
      const added = await http()
        .post(`/api/products/${ids.phone}/specs`)
        .set(as('admin'))
        .send({
          groupId: ids.group,
          itemId: ids.groupItems['Size'],
          details: ' 6.2 inches ',
        });
      expect(added.status).toBe(201);
      expect(data(added)).toMatchObject({
        group: { id: ids.group },
        item: { name: 'Size' },
        details: '6.2 inches',
        sortOrder: 1,
      });

      const wrongItem = await http()
        .post(`/api/products/${ids.phone}/specs`)
        .set(as('admin'))
        .send({
          groupId: ids.otherGroup,
          itemId: ids.groupItems['Size'],
          details: 'x',
        });
      expect(wrongItem.status).toBe(400);

      const itemAsGroup = await http()
        .post(`/api/products/${ids.phone}/specs`)
        .set(as('admin'))
        .send({ groupId: ids.groupItems['Size'], details: 'x' });
      expect(itemAsGroup.status).toBe(400);
    });

    it('are scraped from a page as a preview, then appended by name', async () => {
      const preview = await http()
        .post('/api/products/specs/scrape')
        .set(as('admin'))
        .send({ url: 'https://specs.example/phone' });
      expect(preview.status).toBe(200);
      expect(data(preview)).toEqual({
        url: 'https://specs.example/phone',
        specs: [
          { group: 'Display', item: 'Size', details: '6.2 inches' },
          { group: 'Battery', item: 'Capacity', details: '4000 mAh' },
        ],
      });
      // Nothing saved yet.
      const before = await http()
        .get(`/api/products/${ids.phone}/specs`)
        .set(as('admin'));
      expect(data(before)).toHaveLength(1);

      const saved = await http()
        .put(`/api/products/${ids.phone}/specs`)
        .set(as('admin'))
        .send({
          append: true,
          specs: data(preview).specs.map(
            (s: { group: string; item: string; details: string }) => ({
              ...s,
              group: `${tag} ${s.group}`,
            }),
          ),
        });
      expect(saved.status).toBe(200);
      expect(
        data(saved).map(
          (s: {
            group: { name: string };
            item: { name: string } | null;
            sortOrder: number;
          }) => `${s.sortOrder} ${s.group.name}/${s.item?.name}`,
        ),
      ).toEqual([
        `1 ${tag} Display/Size`,
        // The group existed (case aside), so did its item.
        `2 ${tag} Display/Size`,
        `3 ${tag} Battery/Capacity`,
      ]);
      expect(data(saved)[1].group.id).toBe(ids.group);
      expect(data(saved)[1].item.id).toBe(ids.groupItems['Size']);
    });

    it('are replaced by a bulk save without append', async () => {
      const res = await http()
        .put(`/api/products/${ids.phone}/specs`)
        .set(as('admin'))
        .send({
          specs: [
            {
              groupId: ids.group,
              itemId: ids.groupItems['Type'],
              details: 'AMOLED',
            },
            { groupId: ids.group, details: 'No item' },
          ],
        });
      expect(res.status).toBe(200);
      expect(data(res)).toHaveLength(2);
      expect(data(res)[1]).toMatchObject({ item: null, details: 'No item' });

      const orphan = await http()
        .put(`/api/products/${ids.phone}/specs`)
        .set(as('admin'))
        .send({ specs: [{ item: 'Size', details: 'x' }] });
      expect(orphan.status).toBe(400);
      // A failed save changes nothing.
      const after = await http()
        .get(`/api/products/${ids.phone}/specs`)
        .set(as('admin'));
      expect(data(after)).toHaveLength(2);
    });

    it('keep their groups and items from being deleted', async () => {
      const group = await http()
        .delete(`/api/spec-groups/${ids.group}`)
        .set(as('admin'));
      expect(group.status).toBe(409);
      const item = await http()
        .patch(`/api/spec-groups/${ids.group}`)
        .set(as('admin'))
        .send({ items: [{ id: ids.groupItems['Size'], name: 'Size' }] });
      expect(item.status).toBe(409);
      expect(item.body.message).toMatch(/"Type"/);
    });

    it('are edited and deleted one by one', async () => {
      const list = data(
        await http().get(`/api/products/${ids.phone}/specs`).set(as('admin')),
      );
      const edited = await http()
        .put(`/api/products/${ids.phone}/specs/${list[1].id}`)
        .set(as('admin'))
        .send({
          groupId: ids.group,
          itemId: ids.groupItems['Resolution'],
          details: '1080 x 2340',
        });
      expect(edited.status).toBe(200);
      expect(data(edited).item.name).toBe('resolution');

      const elsewhere = await http()
        .delete(`/api/products/${ids.charger}/specs/${list[1].id}`)
        .set(as('admin'));
      expect(elsewhere.status).toBe(404);
      const removed = await http()
        .delete(`/api/products/${ids.phone}/specs/${list[1].id}`)
        .set(as('admin'));
      expect(removed.status).toBe(204);
    });

    it('refuse pages that cannot be read or hold no specifications', async () => {
      for (const [url, message] of [
        ['http://127.0.0.1/specs', /private or local/],
        ['http://localhost/specs', /private or local/],
        ['https://specs.example/missing', /Status: 404/],
        ['https://specs.example/about', /No specification data/],
      ] as const) {
        const res = await http()
          .post('/api/products/specs/scrape')
          .set(as('admin'))
          .send({ url });
        expect(res.status).toBe(422);
        expect(res.body.message).toMatch(message);
      }
      const notUrl = await http()
        .post('/api/products/specs/scrape')
        .set(as('admin'))
        .send({ url: 'file:///etc/passwd' });
      expect(notUrl.status).toBe(400);
    });
  });

  describe('SEO', () => {
    const path = () => `/api/seo/product/${ids.phone}`;

    it('saves shared values that every store falls back on', async () => {
      const res = await http().put(path()).set(as('admin')).send({
        metaTitle: 'Phone price in Bangladesh',
        metaDescription: 'Buy the phone',
        tags: 'phone, 5g',
        longDescription: '<p>Shared</p>',
      });
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        entityType: 'PRODUCT',
        name: `${tag} Phone`,
        shared: { storefrontId: null, tags: ['phone', '5g'] },
        storefront: null,
        effective: { metaTitle: 'Phone price in Bangladesh' },
      });
    });

    it('lets a store override some fields, the rest still shared', async () => {
      const res = await http()
        .put(path())
        .set(as('admin'))
        .send({ storefrontId: ids.tekzo, metaTitle: 'Tekzo phone' });
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        storefrontId: ids.tekzo,
        storefront: {
          storefrontId: ids.tekzo,
          metaTitle: 'Tekzo phone',
          metaDescription: null,
        },
        effective: {
          metaTitle: 'Tekzo phone',
          metaDescription: 'Buy the phone',
          tags: ['phone', '5g'],
          longDescription: '<p>Shared</p>',
        },
      });
      const shared = await http().get(path()).set(as('admin'));
      expect(data(shared).effective.metaTitle).toBe(
        'Phone price in Bangladesh',
      );
    });

    it('refuses a branch that is not an online store, and unknown records', async () => {
      const store = await http()
        .put(path())
        .set(as('admin'))
        .send({ storefrontId: ids.store, metaTitle: 'x' });
      expect(store.status).toBe(400);
      const unknown = await http()
        .get(`/api/seo/brand/${ids.phone}`)
        .set(as('admin'));
      expect(unknown.status).toBe(404);
      const kind = await http()
        .get(`/api/seo/page/${ids.phone}`)
        .set(as('admin'));
      expect(kind.status).toBe(400);
    });

    it('drops a store row left empty, so the shared values show again', async () => {
      const res = await http()
        .put(path())
        .set(as('admin'))
        .send({ storefrontId: ids.tekzo, metaTitle: null });
      expect(res.status).toBe(200);
      expect(data(res).storefront).toBeNull();
      expect(data(res).effective.metaTitle).toBe('Phone price in Bangladesh');
      const again = await http()
        .delete(`${path()}?storefrontId=${ids.tekzo}`)
        .set(as('admin'));
      expect(again.status).toBe(404);
    });

    it('goes with a deleted category', async () => {
      const category = await http()
        .post('/api/categories')
        .set(as('admin'))
        .send({ name: `${tag} Temporary` });
      const id = data(category).id;
      await http()
        .put(`/api/seo/category/${id}`)
        .set(as('admin'))
        .send({ metaTitle: 'Temporary' })
        .expect(200);
      await http().delete(`/api/categories/${id}`).set(as('admin')).expect(204);
      expect(await prisma.seoMeta.count({ where: { entityId: id } })).toBe(0);
    });

    it('needs seo permissions', async () => {
      const res = await http().get(path()).set(as('editor'));
      expect(res.status).toBe(403);
    });
  });

  describe('gallery', () => {
    const png = (background: string) =>
      sharp({ create: { width: 400, height: 300, channels: 3, background } })
        .png()
        .toBuffer();
    const upload = async (fields: Record<string, string>) => {
      let req = http()
        .post(`/api/products/${ids.phone}/images`)
        .set(as('editor'))
        .attach('file', await png('#224488'), {
          filename: 'photo.png',
          contentType: 'image/png',
        });
      for (const [key, value] of Object.entries(fields)) {
        req = req.field(key, value);
      }
      return req;
    };
    const images: string[] = [];

    it('takes images per colour; the first of each colour is primary', async () => {
      const first = await upload({
        attributeValueId: ids.black,
        altText: 'Front',
      });
      expect(first.status).toBe(201);
      const second = await upload({ attributeValueId: ids.black });
      const general = await upload({});
      expect(general.status).toBe(201);
      const media = data(general);
      expect(
        media.images.map(
          (i: {
            attributeValue: { value: string } | null;
            isPrimary: boolean;
          }) => `${i.attributeValue?.value ?? 'all'} ${i.isPrimary}`,
        ),
      ).toEqual(['Black true', 'Black false', 'all true']);
      expect(media.images[0]).toMatchObject({
        altText: 'Front',
        url: expect.stringMatching(/\/api\/public\/files\/.+\.webp$/),
        width: 400,
      });
      images.push(...media.images.map((i: { id: string }) => i.id));
      expect(data(second).images).toHaveLength(2);
    });

    it("refuses a colour that is not one of the product's values", async () => {
      const storage = await prisma.attributeValue.findFirstOrThrow({
        where: { attributeId: ids.storage },
      });
      const res = await upload({ attributeValueId: storage.id });
      expect(res.status).toBe(400);
      const notImage = await http()
        .post(`/api/products/${ids.phone}/images`)
        .set(as('editor'))
        .attach('file', Buffer.from('not an image'), {
          filename: 'x.png',
          contentType: 'image/png',
        });
      expect(notImage.status).toBe(400);
    });

    it('moves the primary mark and passes it on when the primary is deleted', async () => {
      const picked = await http()
        .patch(`/api/products/${ids.phone}/images/${images[1]}`)
        .set(as('editor'))
        .send({ isPrimary: true });
      expect(picked.status).toBe(200);
      expect(
        data(picked).images.map((i: { isPrimary: boolean }) => i.isPrimary),
      ).toEqual([false, true, true]);

      const unset = await http()
        .patch(`/api/products/${ids.phone}/images/${images[1]}`)
        .set(as('editor'))
        .send({ isPrimary: false });
      expect(unset.status).toBe(400);

      // Moving the only primary of Black to Blue: Black gets a new one.
      const moved = await http()
        .patch(`/api/products/${ids.phone}/images/${images[1]}`)
        .set(as('editor'))
        .send({ attributeValueId: ids.blue });
      expect(
        data(moved).images.map((i: { id: string; isPrimary: boolean }) => [
          i.id,
          i.isPrimary,
        ]),
      ).toEqual([
        [images[0], true],
        [images[1], true],
        [images[2], true],
      ]);

      const removed = await http()
        .delete(`/api/products/${ids.phone}/images/${images[0]}`)
        .set(as('editor'));
      expect(removed.status).toBe(200);
      expect(data(removed).images).toHaveLength(2);
    });

    it('shows an image on a value, for swatches', async () => {
      const path = `/api/attributes/${ids.color}/values/${ids.blue}/image`;
      const png = await sharp({
        create: { width: 40, height: 40, channels: 3, background: '#00f' },
      })
        .png()
        .toBuffer();
      const valueOf = (res: request.Response) =>
        data(res).values.find((v: { id: string }) => v.id === ids.blue);
      const set = await http()
        .put(path)
        .set(as('admin'))
        .attach('file', png, 'blue.png');
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(valueOf(set).imageUrl).toContain('/api/public/files/');
      const removed = await http().delete(path).set(as('admin'));
      expect(valueOf(removed).imageUrl).toBeNull();
    });

    it('keeps colour values with images from being deleted', async () => {
      const res = await http()
        .patch(`/api/attributes/${ids.color}`)
        .set(as('admin'))
        .send({ values: [{ id: ids.black, value: 'Black' }] });
      expect(res.status).toBe(409);
    });

    it('takes a video of the media library', async () => {
      const file = await prisma.file.create({
        data: {
          key: `test/${tag}.mp4`,
          purpose: 'MEDIA',
          kind: 'VIDEO',
          status: 'READY',
          originalName: 'tour.mp4',
          mimeType: 'video/mp4',
          size: 10,
          isPublic: true,
        },
      });
      const add = (body: object) =>
        http()
          .post(`/api/products/${ids.phone}/videos`)
          .set(as('editor'))
          .send(body);
      const added = await add({ fileId: file.id, title: 'Tour' });
      expect(added.status, JSON.stringify(added.body)).toBe(201);
      const [video] = data(added).videos;
      expect(video).toMatchObject({
        fileId: file.id,
        url: expect.stringContaining(`/api/public/files/${file.id}.mp4`),
      });
      expect((await add({})).status).toBe(400);
      expect(
        (await add({ fileId: file.id, url: 'https://youtu.be/a' })).status,
      ).toBe(400);
      expect((await add({ fileId: ids.phone })).status).toBeGreaterThan(399);
      // In use, so the library keeps it.
      expect(
        (await http().delete(`/api/files/${file.id}`).set(as('admin'))).status,
      ).toBe(409);
      await http()
        .delete(`/api/products/${ids.phone}/videos/${video.id}`)
        .set(as('editor'));
      await prisma.file.delete({ where: { id: file.id } });
    });

    it('reorders images and keeps video links', async () => {
      const order = await http()
        .put(`/api/products/${ids.phone}/images/order`)
        .set(as('editor'))
        .send({ ids: [images[2]] });
      expect(data(order).images.map((i: { id: string }) => i.id)).toEqual([
        images[2],
        images[1],
      ]);
      const foreign = await http()
        .put(`/api/products/${ids.phone}/images/order`)
        .set(as('editor'))
        .send({ ids: [images[0]] });
      expect(foreign.status).toBe(400);

      const video = await http()
        .post(`/api/products/${ids.phone}/videos`)
        .set(as('editor'))
        .send({ url: 'https://www.youtube.com/watch?v=abc', title: 'Review' });
      expect(video.status).toBe(201);
      const videoId = data(video).videos[0].id;
      const edited = await http()
        .patch(`/api/products/${ids.phone}/videos/${videoId}`)
        .set(as('editor'))
        .send({ attributeValueId: ids.blue });
      expect(data(edited).videos[0].attributeValue.value).toBe('Blue');
      const bad = await http()
        .post(`/api/products/${ids.phone}/videos`)
        .set(as('editor'))
        .send({ url: 'javascript:alert(1)' });
      expect(bad.status).toBe(400);
      const removed = await http()
        .delete(`/api/products/${ids.phone}/videos/${videoId}`)
        .set(as('editor'));
      expect(data(removed).videos).toEqual([]);

      const audit = await prisma.auditLog.findFirst({
        where: { entityId: ids.phone, entityType: 'Product' },
        orderBy: { createdAt: 'desc' },
      });
      expect(audit).not.toBeNull();
    });
  });

  describe('shared texts and labels', () => {
    it('a warranty text is written once and shown by its products', async () => {
      const made = await http()
        .post('/api/warranty-texts')
        .set(as('admin'))
        .send({ text: `${tag} One year.` });
      expect(made.status).toBe(201);
      const { id } = data(made);
      const link = (warrantyTextId: string | null) =>
        http()
          .patch(`/api/products/${ids.phone}`)
          .set(as('admin'))
          .send({ warrantyTextId });
      expect(data(await link(id))).toMatchObject({
        warrantyTextId: id,
        sharedWarrantyText: `${tag} One year.`,
      });
      await http()
        .patch(`/api/warranty-texts/${id}`)
        .set(as('admin'))
        .send({ text: `${tag} Two years.` });
      const phone = await http()
        .get(`/api/products/${ids.phone}`)
        .set(as('editor'));
      expect(data(phone).sharedWarrantyText).toBe(`${tag} Two years.`);
      const remove = () =>
        http().delete(`/api/warranty-texts/${id}`).set(as('admin'));
      expect((await remove()).status).toBe(409);
      await link(null);
      expect((await remove()).status).toBe(204);
    });

    it('label designs keep their fields inside the label; one is the default', async () => {
      const before = await prisma.barcodeLabelDesign.findFirst({
        where: { isDefault: true },
      });
      const add = (name: string, more: object = {}) =>
        http()
          .post('/api/barcode-label-designs')
          .set(as('admin'))
          .send({
            name: `${tag} ${name}`,
            widthMm: 40,
            heightMm: 25,
            fields: [{ key: 'BARCODE', x: 2, y: 2, width: 30, height: 10 }],
            ...more,
          });
      const one = await add('one', { isDefault: true });
      expect(one.status, JSON.stringify(one.body)).toBe(201);
      const two = await add('two', { isDefault: true });
      expect((await add('two')).status).toBe(409);
      const wide = await add('wide', {
        fields: [{ key: 'BARCODE', x: 20, y: 2, width: 30, height: 10 }],
      });
      expect(wide.status).toBe(400);
      expect(
        await prisma.barcodeLabelDesign.findMany({
          where: { isDefault: true },
          select: { id: true },
        }),
      ).toEqual([{ id: data(two).id }]);
      for (const row of [one, two]) {
        const gone = await http()
          .delete(`/api/barcode-label-designs/${data(row).id}`)
          .set(as('admin'));
        expect(gone.status).toBe(204);
      }
      if (before) {
        await prisma.barcodeLabelDesign.updateMany({
          where: { id: before.id },
          data: { isDefault: true },
        });
      }
    });
  });

  describe('care plans', () => {
    it('are priced as a percentage, 1 to 100', async () => {
      const res = await http()
        .post('/api/care-plans')
        .set(as('admin'))
        .send({ name: `${tag} Screen Care`, percent: 5 });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({ percent: '5.00', isActive: true });
      ids.carePlan = data(res).id;

      for (const percent of ['0', '0.5', '101', 'abc']) {
        const bad = await http()
          .post('/api/care-plans')
          .set(as('admin'))
          .send({ name: `${tag} Bad`, percent });
        expect(bad.status).toBe(400);
      }
      const twice = await http()
        .post('/api/care-plans')
        .set(as('admin'))
        .send({ name: `${tag} Screen Care`, percent: '6' });
      expect(twice.status).toBe(409);
    });

    it('are offered with products', async () => {
      const set = await http()
        .put(`/api/products/${ids.phone}/care-plans`)
        .set(as('editor'))
        .send({ carePlanIds: [ids.carePlan] });
      expect(set.status).toBe(200);
      expect(data(set)).toEqual([
        expect.objectContaining({ id: ids.carePlan, productCount: 1 }),
      ]);
      const lookup = await http()
        .get(`/api/lookups/care-plans?productId=${ids.phone}`)
        .set(as('editor'));
      expect(data(lookup).items).toEqual([
        expect.objectContaining({
          id: ids.carePlan,
          label: `${tag} Screen Care (5.00%)`,
        }),
      ]);
      const unknown = await http()
        .put(`/api/products/${ids.phone}/care-plans`)
        .set(as('editor'))
        .send({ carePlanIds: [ids.phone] });
      expect(unknown.status).toBe(400);
      const cleared = await http()
        .put(`/api/products/${ids.phone}/care-plans`)
        .set(as('editor'))
        .send({ carePlanIds: [] });
      expect(data(cleared)).toEqual([]);
    });

    it('are deleted', async () => {
      await http()
        .delete(`/api/care-plans/${ids.carePlan}`)
        .set(as('admin'))
        .expect(204);
      await http()
        .get(`/api/care-plans/${ids.carePlan}`)
        .set(as('admin'))
        .expect(404);
    });
  });

  describe('gifts', () => {
    it('are set up once per product', async () => {
      const res = await http()
        .post('/api/gift-rules')
        .set(as('admin'))
        .send({
          productId: ids.phone,
          items: [
            {
              productId: ids.charger,
              variantId: ids.chargerVariant,
              quantity: 2,
            },
          ],
        });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        product: { id: ids.phone },
        isActive: true,
        items: [
          {
            product: { id: ids.charger },
            variant: { id: ids.chargerVariant, maxRetailPrice: '20.00' },
            quantity: 2,
          },
        ],
      });
      ids.giftRule = data(res).id;

      const twice = await http()
        .post('/api/gift-rules')
        .set(as('admin'))
        .send({ productId: ids.phone, items: [{ productId: ids.charger }] });
      expect(twice.status).toBe(409);
    });

    it('refuse a variant of another product, or the same gift twice', async () => {
      const wrong = await http()
        .post('/api/gift-rules')
        .set(as('admin'))
        .send({
          productId: ids.charger,
          items: [{ productId: ids.charger, variantId: ids.phoneVariants[0] }],
        });
      expect(wrong.status).toBe(400);
      const twice = await http()
        .post('/api/gift-rules')
        .set(as('admin'))
        .send({
          productId: ids.charger,
          items: [
            { productId: ids.phone },
            { productId: ids.phone, variantId: ids.phoneVariants[0] },
          ],
        });
      expect(twice.status).toBe(400);
    });

    it('are found by product while active', async () => {
      const found = await http()
        .get(`/api/gift-rules/by-product/${ids.phone}`)
        .set(as('admin'));
      expect(data(found).id).toBe(ids.giftRule);

      const off = await http()
        .patch(`/api/gift-rules/${ids.giftRule}/status`)
        .set(as('admin'))
        .send({ isActive: false });
      expect(data(off).isActive).toBe(false);
      await http()
        .get(`/api/gift-rules/by-product/${ids.phone}`)
        .set(as('admin'))
        .expect(404);
      await http()
        .patch(`/api/gift-rules/${ids.giftRule}/status`)
        .set(as('admin'))
        .send({ isActive: true })
        .expect(200);
    });

    it('are given only between their dates, both days included', async () => {
      const day = (offset: number) =>
        new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
      const patch = (body: object) =>
        http()
          .patch(`/api/gift-rules/${ids.giftRule}`)
          .set(as('admin'))
          .send(body);
      const byProduct = () =>
        http().get(`/api/gift-rules/by-product/${ids.phone}`).set(as('admin'));

      const later = await patch({ startDate: day(3), endDate: day(9) });
      expect(later.status, JSON.stringify(later.body)).toBe(200);
      expect(data(later)).toMatchObject({
        startDate: day(3),
        endDate: day(9),
        isActive: true,
        isRunning: false,
      });
      expect((await byProduct()).status).toBe(404);

      const running = await patch({ startDate: day(-3) });
      expect(data(running)).toMatchObject({ endDate: day(9), isRunning: true });
      expect((await byProduct()).status).toBe(200);

      expect((await patch({ endDate: day(-9) })).status).toBe(400);
      const open = await patch({ startDate: null, endDate: null });
      expect(data(open)).toMatchObject({
        startDate: null,
        endDate: null,
        isRunning: true,
      });
    });

    it('keep a gifted variant from being deleted', async () => {
      const res = await http()
        .patch(`/api/products/${ids.charger}`)
        .set(as('admin'))
        .send({
          variants: [
            {
              sku: `${tag}-CHG-2`,
              attributeValueIds: [ids.black],
              maxRetailPrice: '20',
            },
          ],
          attributeIds: [ids.color],
        });
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/free gift with/);
    });
  });

  describe('barcodes', () => {
    it('gives variants without one an in-store EAN-13, and keeps the others', async () => {
      const res = await http()
        .post('/api/barcodes/variants')
        .set(as('admin'))
        .send({ productId: ids.phone });
      expect(res.status).toBe(200);
      const [black, blue] = data(res);
      expect(black).toMatchObject({ generated: true });
      expect(black.barcode).toMatch(/^200\d{10}$/);
      expect(isEan13(black.barcode)).toBe(true);
      expect(blue).toMatchObject({
        generated: false,
        barcode: '4006381333931',
      });

      const again = await http()
        .post('/api/barcodes/variants')
        .set(as('admin'))
        .send({ variantIds: [ids.phoneVariants[0]] });
      expect(data(again)[0]).toMatchObject({
        barcode: black.barcode,
        generated: false,
      });
      const none = await http()
        .post('/api/barcodes/variants')
        .set(as('admin'))
        .send({});
      expect(none.status).toBe(400);
    });

    it('returns label data, EAN-13 or Code 128', async () => {
      const res = await http()
        .post('/api/barcodes/labels')
        .set(as('admin'))
        .send({
          items: [
            { variantId: ids.phoneVariants[1], copies: 3 },
            { variantId: ids.chargerVariant },
          ],
        });
      expect(res.status).toBe(200);
      expect(data(res)).toEqual([
        expect.objectContaining({
          productName: `${tag} Phone`,
          variantName: 'Blue',
          code: '4006381333931',
          symbology: 'ean13',
          maxRetailPrice: '1599.00',
          copies: 3,
        }),
        expect.objectContaining({
          code: `${tag}-CHG`,
          symbology: 'code128',
          copies: 1,
        }),
      ]);
    });

    it('prints a few labels at once as a PDF', async () => {
      const res = await http()
        .post('/api/barcodes/labels/pdf')
        .set(as('admin'))
        .send({ items: [{ variantId: ids.phoneVariants[0], copies: 2 }] })
        .buffer(true)
        .parse(binary);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect((res.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');

      const many = await http()
        .post('/api/barcodes/labels/pdf')
        .set(as('admin'))
        .send({ items: [{ variantId: ids.phoneVariants[0], copies: 101 }] });
      expect(many.status).toBe(400);
      const editor = await http()
        .post('/api/barcodes/labels/pdf')
        .set(as('editor'))
        .send({ items: [{ variantId: ids.phoneVariants[0] }] });
      expect(editor.status).toBe(403);
    });

    it('makes A4 label sheets in the background', async () => {
      const res = await http()
        .post('/api/documents')
        .set(as('admin'))
        .send({
          kind: 'barcodes.labels',
          format: 'pdf',
          params: {
            layout: 'a4-3x8',
            items: [
              { variantId: ids.phoneVariants[0], copies: 20 },
              { variantId: ids.chargerVariant, copies: 10 },
            ],
          },
        });
      expect(res.status).toBe(201);
      const id = data(res).id as string;
      jobIds.push(id);
      let job: { status: string; error: string | null } | undefined;
      for (let i = 0; i < 100; i++) {
        job = data(await http().get(`/api/documents/${id}`).set(as('admin')));
        if (job!.status === 'DONE' || job!.status === 'FAILED') break;
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(job).toMatchObject({ status: 'DONE', error: null });

      const unknown = await http()
        .post('/api/documents')
        .set(as('admin'))
        .send({
          kind: 'barcodes.labels',
          format: 'pdf',
          params: { items: [{ variantId: ids.phone }] },
        });
      expect(unknown.status).toBe(400);
    });
  });

  describe('gift clean-up', () => {
    it('deletes a gift set-up', async () => {
      await http()
        .delete(`/api/gift-rules/${ids.giftRule}`)
        .set(as('admin'))
        .expect(204);
      await http()
        .get(`/api/gift-rules/${ids.giftRule}`)
        .set(as('admin'))
        .expect(404);
    });
  });
});
