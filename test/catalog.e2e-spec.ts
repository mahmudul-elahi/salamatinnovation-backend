import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/bcrypt';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { VariantUsageRegistry } from '../src/modules/catalog/variant-usage.registry.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). The suite makes its own catalog editor: products:write
// without prices:write or products:publish.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const CASHIER = {
  email: 'cashier@salamatinnovation.com',
  password: 'Cashier@123456',
};

interface Variant {
  id: string;
  sku: string;
  name: string;
  isActive: boolean;
  pricing: { maxRetailPrice: string; sellingPrice: string } | null;
}

describe('Catalog: categories, brands, attributes, products, prices (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const tokens = { admin: '', cashier: '', editor: '' };
  const editorEmail = `${tag}-editor@example.com`;
  /** Variants the fake inventory says have serial numbers. */
  const withSerials = new Set<string>();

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

  const ids = {
    phones: '',
    android: '',
    brand: '',
    storage: '',
    color: '',
    values: {} as Record<string, string>,
    product: '',
  };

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

    // What step 14 will register: variants with serials cannot be deleted.
    app
      .get(VariantUsageRegistry)
      .register(
        async (variantIds) =>
          new Map(
            variantIds
              .filter((id) => withSerials.has(id))
              .map((id) => [id, 'serial numbers were generated']),
          ),
      );

    const permissions = await prisma.permission.findMany({
      where: {
        name: {
          in: [
            'products:read',
            'products:write',
            'categories:read',
            'brands:read',
            'attributes:read',
          ],
        },
      },
    });
    await prisma.user.create({
      data: {
        email: editorEmail,
        password: await hash('Editor@123456'),
        name: `${tag} Catalog Editor`,
        role: {
          create: {
            name: `${tag} Catalog Editor`,
            permissions: {
              create: permissions.map((p) => ({ permissionId: p.id })),
            },
          },
        },
      },
    });

    tokens.admin = await login(ADMIN.email, ADMIN.password);
    tokens.cashier = await login(CASHIER.email, CASHIER.password);
    tokens.editor = await login(editorEmail, 'Editor@123456');
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.product.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.attribute.deleteMany({
        where: { name: { startsWith: tag } },
      });
      // Children first.
      await prisma.category.deleteMany({
        where: { name: { startsWith: tag }, parentId: { not: null } },
      });
      await prisma.category.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.brand.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.user.deleteMany({ where: { email: editorEmail } });
      await prisma.role.deleteMany({ where: { name: { startsWith: tag } } });
    }
    await app?.close();
  });

  describe('categories', () => {
    it('nest, and new ones go last among their siblings', async () => {
      const phones = await http()
        .post('/api/categories')
        .set(as('admin'))
        .send({ name: `${tag} Phones`, tags: '5g, phone' });
      expect(phones.status).toBe(201);
      expect(data(phones)).toMatchObject({
        slug: `${tag}-phones`,
        tags: ['5g', 'phone'],
        parent: null,
        isActive: true,
      });
      ids.phones = data(phones).id;

      const android = await http()
        .post('/api/categories')
        .set(as('admin'))
        .send({ name: `${tag} Android`, parentId: ids.phones });
      const ios = await http()
        .post('/api/categories')
        .set(as('admin'))
        .send({ name: `${tag} iOS`, parentId: ids.phones });
      expect(data(android)).toMatchObject({
        parent: { id: ids.phones },
        sortOrder: 1,
      });
      expect(data(ios).sortOrder).toBe(2);
      ids.android = data(android).id;

      const again = await http()
        .post('/api/categories')
        .set(as('admin'))
        .send({ name: `${tag} Phones` });
      expect(data(again).slug).toBe(`${tag}-phones-2`);
      await http()
        .delete(`/api/categories/${data(again).id}`)
        .set(as('admin'));
    });

    it('are reordered as a tree, and never put under themselves', async () => {
      const tree = await http().get('/api/categories/tree').set(as('admin'));
      const phones = data(tree).items.find(
        (n: { id: string }) => n.id === ids.phones,
      );
      const [android, ios] = phones.children;

      const saved = await http()
        .put('/api/categories/order')
        .set(as('admin'))
        .send({
          items: [
            { id: ids.phones, children: [{ id: ios.id }, { id: android.id }] },
          ],
        });
      expect(saved.status).toBe(200);
      const after = data(saved).items.find(
        (n: { id: string }) => n.id === ids.phones,
      );
      expect(after.children.map((c: { id: string }) => c.id)).toEqual([
        ios.id,
        android.id,
      ]);

      const loop = await http()
        .patch(`/api/categories/${ids.phones}`)
        .set(as('admin'))
        .send({ parentId: ids.android });
      expect(loop.status).toBe(400);

      const twice = await http()
        .put('/api/categories/order')
        .set(as('admin'))
        .send({ items: [{ id: ios.id }, { id: ios.id }] });
      expect(twice.status).toBe(400);
    });

    it('refuse deletion while they have sub-categories', async () => {
      const res = await http()
        .delete(`/api/categories/${ids.phones}`)
        .set(as('admin'));
      expect(res.status).toBe(409);
    });

    it('take a logo, served publicly as WebP', async () => {
      const png = await sharp({
        create: { width: 600, height: 600, channels: 3, background: '#cc3366' },
      })
        .png()
        .toBuffer();
      const res = await http()
        .put(`/api/categories/${ids.phones}/images/logo`)
        .set(as('admin'))
        .attach('file', png, {
          filename: 'logo.png',
          contentType: 'image/png',
        });
      expect(res.status).toBe(200);
      expect(data(res).logoUrl).toMatch(/\/api\/public\/files\/.+\.webp$/);

      const unknown = await http()
        .put(`/api/categories/${ids.phones}/images/poster`)
        .set(as('admin'))
        .attach('file', png, {
          filename: 'logo.png',
          contentType: 'image/png',
        });
      expect(unknown.status).toBe(404);

      const removed = await http()
        .delete(`/api/categories/${ids.phones}/images/logo`)
        .set(as('admin'));
      expect(data(removed).logoUrl).toBeNull();
    });
  });

  describe('brands', () => {
    // Ported from Laravel BrandControllerTest.
    it('save the Android and iOS app links on create and on update', async () => {
      const created = await http()
        .post('/api/brands')
        .set(as('admin'))
        .send({
          name: `${tag} Samsung`,
          androidAppUrl: 'https://play.google.com/store/apps/details?id=a',
          iosAppUrl: 'https://apps.apple.com/app/id1',
        });
      expect(created.status).toBe(201);
      expect(data(created)).toMatchObject({
        androidAppUrl: 'https://play.google.com/store/apps/details?id=a',
        iosAppUrl: 'https://apps.apple.com/app/id1',
      });
      ids.brand = data(created).id;

      const updated = await http()
        .patch(`/api/brands/${ids.brand}`)
        .set(as('admin'))
        .send({
          androidAppUrl: 'https://play.google.com/store/apps/details?id=b',
          iosAppUrl: null,
        });
      expect(data(updated)).toMatchObject({
        androidAppUrl: 'https://play.google.com/store/apps/details?id=b',
        iosAppUrl: null,
      });

      const taken = await http()
        .post('/api/brands')
        .set(as('admin'))
        .send({ name: `${tag} Samsung` });
      expect(taken.status).toBe(409);
    });

    it('are reordered, the listed ones first', async () => {
      const other = await http()
        .post('/api/brands')
        .set(as('admin'))
        .send({ name: `${tag} Apple` });
      const res = await http()
        .put('/api/brands/order')
        .set(as('admin'))
        .send({ ids: [data(other).id, ids.brand] });
      expect(res.status).toBe(204);
      const list = await http()
        .get('/api/brands')
        .set(as('admin'))
        .query({ search: tag });
      expect(data(list).items.map((b: { name: string }) => b.name)).toEqual([
        `${tag} Apple`,
        `${tag} Samsung`,
      ]);
      await http()
        .delete(`/api/brands/${data(other).id}`)
        .set(as('admin'));
    });
  });

  describe('attributes', () => {
    it('are created with values, as text or with a colour', async () => {
      const storage = await http()
        .post('/api/attributes')
        .set(as('admin'))
        .send({
          name: `${tag} Storage`,
          values: ['128GB', '256GB', '512GB'],
        });
      expect(storage.status).toBe(201);
      ids.storage = data(storage).id;

      const color = await http()
        .post('/api/attributes')
        .set(as('admin'))
        .send({
          name: `${tag} Color`,
          isColor: true,
          values: [
            { value: 'Black', colorHex: '#1c1c1e' },
            { value: 'Blue', colorHex: '#3A5A8C' },
          ],
        });
      expect(data(color)).toMatchObject({
        isColor: true,
        values: [{ value: 'Black', colorHex: '#1C1C1E' }, { value: 'Blue' }],
      });
      ids.color = data(color).id;
      for (const attr of [data(storage), data(color)]) {
        for (const value of attr.values) ids.values[value.value] = value.id;
      }

      const repeated = await http()
        .post('/api/attributes')
        .set(as('admin'))
        .send({ name: `${tag} RAM`, values: ['8GB', '8gb'] });
      expect(repeated.status).toBe(400);
    });
  });

  describe('products', () => {
    const sku = (storage: string, color: string) =>
      `${tag}-${storage}-${color}`.toUpperCase();
    const variants = () =>
      ['128GB', '256GB', '512GB'].flatMap((storage, i) =>
        ['Black', 'Blue'].map((color) => ({
          sku: sku(storage, color),
          attributeValueIds: [ids.values[color], ids.values[storage]],
          maxRetailPrice: String(100000 + i * 15000),
          dealerPrice: String(92000 + i * 15000),
          discountFixed: '5000',
        })),
      );

    it('are created with 6 variants and their prices in one request', async () => {
      const res = await http()
        .post('/api/products')
        .set(as('admin'))
        .send({
          name: `${tag} Galaxy S24`,
          categoryId: ids.android,
          brandId: ids.brand,
          tracking: 'SERIAL',
          warrantyDays: 365,
          attributeIds: [ids.storage, ids.color],
          variants: variants(),
        });
      expect(res.status).toBe(201);
      const product = data(res);
      ids.product = product.id;
      expect(product).toMatchObject({
        slug: `${tag}-galaxy-s24`,
        category: { id: ids.android },
        brand: { id: ids.brand },
        tracking: 'SERIAL',
        variantCount: 6,
        sellingPrice: { min: '95000.00', max: '125000.00' },
        attributes: [
          {
            id: ids.storage,
            values: [
              { value: '128GB' },
              { value: '256GB' },
              { value: '512GB' },
            ],
          },
          { id: ids.color, isColor: true },
        ],
      });
      expect(product.variants.map((v: Variant) => v.name)).toEqual([
        '128GB / Black',
        '128GB / Blue',
        '256GB / Black',
        '256GB / Blue',
        '512GB / Black',
        '512GB / Blue',
      ]);
      expect(product.variants[0].pricing).toMatchObject({
        maxRetailPrice: '100000.00',
        dealerPrice: '92000.00',
        discountFixed: '5000.00',
        sellingPrice: '95000.00',
      });
    });

    it('refuse a SKU that is taken and a price above the MRP', async () => {
      const taken = await http()
        .post('/api/products')
        .set(as('admin'))
        .send({
          name: `${tag} Copy`,
          categoryId: ids.android,
          variants: [
            {
              sku: sku('128GB', 'Black'),
              attributeValueIds: [],
              maxRetailPrice: '10',
            },
          ],
        });
      expect(taken.status).toBe(409);

      const above = await http()
        .post('/api/products')
        .set(as('admin'))
        .send({
          name: `${tag} Copy`,
          categoryId: ids.android,
          variants: [
            {
              sku: `${tag}-COPY`,
              attributeValueIds: [],
              maxRetailPrice: '100',
              dealerPrice: '120',
            },
          ],
        });
      expect(above.status).toBe(400);
      expect(above.body.message).toMatch(
        /dealerPrice \(120.00\) is above the MRP/,
      );
    });

    it('are found by a parent category, a word of the name, or a SKU', async () => {
      const byParent = await http()
        .get('/api/products')
        .set(as('admin'))
        .query({ categoryId: ids.phones });
      expect(data(byParent).items.map((p: { id: string }) => p.id)).toContain(
        ids.product,
      );
      const bySku = await http()
        .get('/api/products')
        .set(as('admin'))
        .query({ search: sku('256GB', 'Blue').toLowerCase() });
      expect(data(bySku).items.map((p: { id: string }) => p.id)).toEqual([
        ids.product,
      ]);
      const byWords = await http()
        .get('/api/products')
        .set(as('admin'))
        .query({ search: `s24 ${tag}` });
      expect(data(byWords).meta.total).toBe(1);
    });

    it('give each customer type its price', async () => {
      const product = data(
        await http().get(`/api/products/${ids.product}`).set(as('admin')),
      );
      const variantId = product.variants[0].id;
      const retail = await http()
        .get(`/api/pricing/variants/${variantId}`)
        .set(as('editor'));
      expect(retail.status).toBe(200);
      expect(data(retail)).toMatchObject({
        customerType: 'RETAIL',
        sellingPrice: '95000.00',
        price: '95000.00',
        offer: null,
      });
      const dealer = await http()
        .get(`/api/pricing/variants/${variantId}`)
        .query({ customerType: 'DEALER' })
        .set(as('editor'));
      expect(data(dealer).price).toBe('92000.00');
    });

    it('keep matching variants on edit, add new ones, and delete the ones left out', async () => {
      const before = data(
        await http().get(`/api/products/${ids.product}`).set(as('admin')),
      ).variants as Variant[];
      // Drop 512GB, keep the rest (prices left out stay as they are).
      const kept = variants()
        .slice(0, 4)
        .map(({ sku: s, attributeValueIds }) => ({
          sku: s,
          attributeValueIds,
        }));
      const res = await http()
        .patch(`/api/products/${ids.product}`)
        .set(as('admin'))
        .send({ variants: kept });
      expect(res.status).toBe(200);
      const after = data(res).variants as Variant[];
      expect(after.map((v) => v.id)).toEqual(
        before.slice(0, 4).map((v) => v.id),
      );
      expect(after[2]!.pricing!.sellingPrice).toBe('110000.00');
      expect(
        data(res).attributes[0].values.map((v: { value: string }) => v.value),
      ).toEqual(['128GB', '256GB']);

      const added = await http()
        .patch(`/api/products/${ids.product}`)
        .set(as('admin'))
        .send({
          variants: [
            ...kept,
            {
              sku: sku('512GB', 'Black'),
              attributeValueIds: [ids.values['512GB'], ids.values.Black],
              maxRetailPrice: '130000',
            },
          ],
        });
      expect(added.status).toBe(200);
      expect(data(added).variants).toHaveLength(5);
    });

    it("can't delete a variant with serials", async () => {
      const product = data(
        await http().get(`/api/products/${ids.product}`).set(as('admin')),
      );
      const last = product.variants.at(-1) as Variant;
      withSerials.add(last.id);
      const res = await http()
        .patch(`/api/products/${ids.product}`)
        .set(as('admin'))
        .send({
          variants: (product.variants as Variant[]).slice(0, -1).map((v) => ({
            sku: v.sku,
            attributeValueIds: product.variants
              .find((x: Variant) => x.id === v.id)
              .values.map((x: { id: string }) => x.id),
          })),
        });
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(
        /512GB \/ Black \(serial numbers were generated\)/,
      );

      const off = await http()
        .put(`/api/products/${ids.product}/variants`)
        .set(as('admin'))
        .send({ items: [{ id: last.id, isActive: false }] });
      expect(off.status).toBe(200);
      expect(
        data(off).items.find((v: Variant) => v.id === last.id).isActive,
      ).toBe(false);
    });

    it('renames variants when an attribute value is renamed', async () => {
      const res = await http()
        .patch(`/api/attributes/${ids.color}`)
        .set(as('admin'))
        .send({
          values: [
            { id: ids.values.Black, value: 'Onyx Black', colorHex: '#000000' },
            { id: ids.values.Blue, value: 'Blue' },
          ],
        });
      expect(res.status).toBe(200);
      const product = data(
        await http().get(`/api/products/${ids.product}`).set(as('admin')),
      );
      expect(product.variants[0].name).toBe('128GB / Onyx Black');

      const used = await http()
        .patch(`/api/attributes/${ids.color}`)
        .set(as('admin'))
        .send({ values: ['Blue'] });
      expect(used.status).toBe(409);
    });
  });

  describe('prices and permissions', () => {
    it('a cashier cannot change prices or products', async () => {
      const product = data(
        await http().get(`/api/products/${ids.product}`).set(as('admin')),
      );
      const res = await http()
        .put(`/api/products/${ids.product}/variants`)
        .set(as('cashier'))
        .send({ items: [{ id: product.variants[0].id, salePrice: '1' }] });
      expect(res.status).toBe(403);
    });

    it('an editor without prices:write may change everything but prices', async () => {
      const product = data(
        await http().get(`/api/products/${ids.product}`).set(as('admin')),
      );
      const first = product.variants[0] as Variant;

      const price = await http()
        .put(`/api/products/${ids.product}/variants`)
        .set(as('editor'))
        .send({ items: [{ id: first.id, salePrice: '90000' }] });
      expect(price.status).toBe(403);

      // Sending the same price back is not a change.
      const same = await http()
        .put(`/api/products/${ids.product}/variants`)
        .set(as('editor'))
        .send({
          items: [
            {
              id: first.id,
              isPreorder: true,
              maxRetailPrice: first.pricing!.maxRetailPrice,
            },
          ],
        });
      expect(same.status).toBe(200);

      const online = await http()
        .patch(`/api/products/${ids.product}/flags`)
        .set(as('editor'))
        .send({ isOnline: true });
      expect(online.status).toBe(403);

      const badge = await http()
        .patch(`/api/products/${ids.product}/flags`)
        .set(as('editor'))
        .send({ isChinese: true, displayFlags: ['FEATURED'] });
      expect(badge.status).toBe(200);
      expect(data(badge)).toMatchObject({
        isChinese: true,
        displayFlags: ['FEATURED'],
      });

      const create = await http()
        .post('/api/products')
        .set(as('editor'))
        .send({
          name: `${tag} Editor product`,
          categoryId: ids.android,
          variants: [
            { sku: `${tag}-ED`, attributeValueIds: [], maxRetailPrice: '10' },
          ],
        });
      expect(create.status).toBe(403);
    });

    it('a sale price sets the fixed discount, and the change is in the audit log', async () => {
      const product = data(
        await http().get(`/api/products/${ids.product}`).set(as('admin')),
      );
      const first = product.variants[0] as Variant;
      const res = await http()
        .put(`/api/products/${ids.product}/variants`)
        .set(as('admin'))
        .send({ items: [{ id: first.id, salePrice: '90000' }] });
      expect(res.status).toBe(200);
      expect(data(res).items[0].pricing).toMatchObject({
        discountFixed: '10000.00',
        discountPercent: null,
        sellingPrice: '90000.00',
      });

      const log = await http()
        .get('/api/audit-logs')
        .query({ entityType: 'ProductVariant', entityId: first.id })
        .set(as('admin'));
      const change = data(log)
        .items.flatMap((e: { changes: unknown[] }) => e.changes)
        .find((c: { field: string }) => c.field === 'discountFixed');
      expect(change).toMatchObject({
        oldValue: '5000.00',
        newValue: '10000.00',
      });
    });

    it('a POS-only product cannot be online', async () => {
      const res = await http()
        .patch(`/api/products/${ids.product}/flags`)
        .set(as('admin'))
        .send({ isOnline: true, posOnly: true });
      expect(res.status).toBe(400);
    });
  });

  describe('lookups', () => {
    it('serve pickers to anyone signed in', async () => {
      const nested = await http()
        .get('/api/lookups/nested-categories')
        .query({ search: tag })
        .set(as('cashier'));
      expect(nested.status).toBe(200);
      const phones = data(nested).items.find(
        (n: { id: string }) => n.id === ids.phones,
      );
      expect(phones.children).toHaveLength(2);

      const colors = await http()
        .get('/api/lookups/colors')
        .query({ search: 'Onyx' })
        .set(as('cashier'));
      expect(data(colors).items).toContainEqual(
        expect.objectContaining({ id: ids.values.Black, colorHex: '#000000' }),
      );

      const variants = await http()
        .get('/api/lookups/variants')
        .query({ productId: ids.product })
        .set(as('cashier'));
      expect(data(variants).items).toHaveLength(4); // the 5th is inactive
      expect(data(variants).items[0]).toMatchObject({
        label: `${tag} Galaxy S24 (128GB / Onyx Black)`,
        sellingPrice: '90000.00',
        tracking: 'SERIAL',
      });
    });
  });

  describe('edge cases', () => {
    it('refuses a SKU that only differs in case from another product', async () => {
      const product = data(
        await http().get(`/api/products/${ids.product}`).set(as('admin')),
      );
      const res = await http()
        .post('/api/products')
        .set(as('admin'))
        .send({
          name: `${tag} Case copy`,
          categoryId: ids.android,
          variants: [
            {
              sku: (product.variants[0] as Variant).sku.toLowerCase(),
              attributeValueIds: [],
              maxRetailPrice: '10',
            },
          ],
        });
      expect(res.status).toBe(409);
    });

    it('lets two variants swap SKUs, but not share one', async () => {
      const product = data(
        await http().get(`/api/products/${ids.product}`).set(as('admin')),
      );
      const [a, b] = product.variants as Variant[];
      const swap = await http()
        .put(`/api/products/${ids.product}/variants`)
        .set(as('admin'))
        .send({
          items: [
            { id: a!.id, sku: b!.sku },
            { id: b!.id, sku: a!.sku },
          ],
        });
      expect(swap.status).toBe(200);
      const after = data(swap).items as Variant[];
      expect(after.find((v) => v.id === a!.id)!.sku).toBe(b!.sku);
      expect(after.find((v) => v.id === b!.id)!.sku).toBe(a!.sku);

      const share = await http()
        .put(`/api/products/${ids.product}/variants`)
        .set(as('admin'))
        .send({ items: [{ id: a!.id, sku: a!.sku.toLowerCase() }] });
      expect(share.status).toBe(400);
    });

    it('keeps a value renamed by ID even when a new row reuses its old text', async () => {
      const res = await http()
        .patch(`/api/attributes/${ids.color}`)
        .set(as('admin'))
        .send({
          values: [
            { id: ids.values.Black, value: 'Onyx Black' },
            { id: ids.values.Blue, value: 'Navy' },
            { value: 'Blue' },
          ],
        });
      expect(res.status).toBe(200);
      const values = data(res).values as { id: string; value: string }[];
      expect(values.map((v) => v.value)).toEqual([
        'Onyx Black',
        'Navy',
        'Blue',
      ]);
      expect(values[1]!.id).toBe(ids.values.Blue);
      expect(values[2]!.id).not.toBe(ids.values.Blue);
    });
  });

  describe('deleting', () => {
    it('hides a product until it is restored', async () => {
      const gone = await http()
        .delete(`/api/products/${ids.product}`)
        .set(as('admin'));
      expect(gone.status).toBe(204);

      const lookup = await http()
        .get('/api/lookups/products')
        .query({ search: tag })
        .set(as('cashier'));
      expect(data(lookup).items).toHaveLength(0);
      const edit = await http()
        .patch(`/api/products/${ids.product}`)
        .set(as('admin'))
        .send({ headline: 'x' });
      expect(edit.status).toBe(404);

      const back = await http()
        .post(`/api/products/${ids.product}/restore`)
        .set(as('admin'));
      expect(back.status).toBe(200);
      expect(data(back).deletedAt).toBeNull();
    });

    it('keeps brands and categories that products use', async () => {
      const brand = await http()
        .delete(`/api/brands/${ids.brand}`)
        .set(as('admin'));
      expect(brand.status).toBe(409);
      const attribute = await http()
        .delete(`/api/attributes/${ids.storage}`)
        .set(as('admin'));
      expect(attribute.status).toBe(409);
    });
  });

  describe('import from a spreadsheet', () => {
    const sheet = async (rows: unknown[][]) => {
      const workbook = new ExcelJS.Workbook();
      const ws = workbook.addWorksheet('Products');
      for (const row of rows) ws.addRow(row);
      return Buffer.from(await workbook.xlsx.writeBuffer());
    };

    it('serves a template listing the categories, brands and options', async () => {
      const res = await http()
        .get('/api/products/import/template')
        .set(as('admin'))
        .buffer(true)
        .parse((r, done) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => done(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(res.body as ArrayBuffer);
      expect(workbook.worksheets.map((w) => w.name)).toEqual([
        'Products',
        'Categories',
        'Brands',
        'Options',
        'How to fill',
      ]);
      const paths = workbook
        .getWorksheet('Categories')!
        .getColumn(1)
        .values.map(String);
      expect(paths).toContain(`${tag} Phones > ${tag} Android`);
    });

    it('adds products with their variants and reports the bad ones', async () => {
      const file = await sheet([
        [
          'Product Name',
          'Category',
          'Brand',
          'SKU',
          'Options',
          'MRP',
          'Dealer Price',
        ],
        [
          `${tag} Imported Phone`,
          `${tag} Android`,
          `${tag} Samsung`,
          `${tag}-IMP-128`,
          `${tag} Storage: 128GB`,
          50000,
          45000,
        ],
        [
          `${tag} Imported Phone`,
          null,
          null,
          `${tag}-IMP-256`,
          `${tag} Storage: 256GB`,
          '55,000',
          null,
        ],
        [
          `${tag} Imported Cable`,
          `${tag} Phones`,
          null,
          `${tag}-IMP-CABLE`,
          null,
          300,
          null,
        ],
        [
          `${tag} Bad Brand`,
          `${tag} Android`,
          'No Such Brand',
          `${tag}-IMP-BAD`,
          null,
          10,
          null,
        ],
        [
          `${tag} Bad Option`,
          `${tag} Android`,
          null,
          `${tag}-IMP-OPT`,
          `${tag} Storage: 1TB`,
          10,
          null,
        ],
        [
          `${tag} Too Cheap`,
          `${tag} Android`,
          null,
          `${tag}-IMP-DEAL`,
          null,
          10,
          20,
        ],
      ]);
      const res = await http()
        .post('/api/products/import')
        .set(as('admin'))
        .attach('file', file, 'products.xlsx');
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        total: 6,
        imported: 2,
        variants: 3,
        failedCount: 3,
      });
      expect(data(res).failures.map((f: { row: number }) => f.row)).toEqual([
        5, 6, 7,
      ]);
      expect(data(res).failures[0].errors[0].column).toBe('Brand');
      expect(data(res).failures[1].errors[0].message).toMatch(/1TB/);
      expect(data(res).failureReportUrl).toEqual(expect.any(String));

      const phone = await prisma.product.findFirstOrThrow({
        where: { name: `${tag} Imported Phone` },
        include: { variants: { include: { price: true } } },
      });
      expect(phone).toMatchObject({
        categoryId: ids.android,
        brandId: ids.brand,
      });
      expect(phone.variants.map((v) => v.sku).sort()).toEqual([
        `${tag}-IMP-128`,
        `${tag}-IMP-256`,
      ]);

      // The same file again: the SKUs are taken now.
      const again = await http()
        .post('/api/products/import')
        .set(as('admin'))
        .attach('file', file, 'products.xlsx');
      expect(data(again)).toMatchObject({ imported: 0, failedCount: 6 });
    });

    it('needs prices:write', async () => {
      const res = await http()
        .post('/api/products/import')
        .set(as('editor'))
        .attach('file', await sheet([['Product Name']]), 'products.xlsx');
      expect(res.status).toBe(403);
    });
  });
});
