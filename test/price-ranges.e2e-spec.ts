import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Ranges use prices far above any demo product, so the
// test does not depend on the catalogue, except for the one count it checks.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const CASHIER = {
  email: 'cashier@salamatinnovation.com',
  password: 'Cashier@123456',
};
const BASE = 900_000_000;

describe('Price ranges (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let cashier: string;
  const made: string[] = [];

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const add = async (body: object) => {
    const res = await http()
      .post('/api/price-ranges')
      .set(as(admin))
      .send(body);
    if (res.status === 201) made.push(data(res).id);
    return res;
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
    admin = data(await http().post('/api/auth/login').send(ADMIN)).accessToken;
    cashier = data(
      await http().post('/api/auth/login').send(CASHIER),
    ).accessToken;
  });

  afterAll(async () => {
    await prisma.priceRange.deleteMany({ where: { id: { in: made } } });
    await app.close();
  });

  it('adds ranges, which may overlap', async () => {
    const low = await add({
      label: 'e2e low',
      minPrice: `${BASE}`,
      maxPrice: `${BASE + 500}`,
    });
    expect(low.status).toBe(201);
    expect(data(low)).toMatchObject({
      minPrice: `${BASE}.00`,
      maxPrice: `${BASE + 500}.00`,
      isActive: true,
      productCount: 0,
    });

    const touching = await add({
      label: 'e2e high',
      minPrice: `${BASE + 500}`,
      maxPrice: null,
    });
    expect(touching.status).toBe(201);
    expect(data(touching).maxPrice).toBeNull();

    const inside = await add({
      label: 'e2e inside',
      minPrice: `${BASE + 100}`,
      maxPrice: `${BASE + 200}`,
    });
    expect(inside.status).toBe(201);
  });

  it('takes a limit', async () => {
    const list = (limit: number) =>
      http().get(`/api/price-ranges?limit=${limit}`).set(as(admin));
    expect(data(await list(2)).items).toHaveLength(2);
    expect((await list(1000)).status).toBe(200);
    expect((await list(1001)).status).toBe(400);
  });

  it('refuses a maximum that is not above the minimum', async () => {
    const res = await add({
      label: 'e2e backwards',
      minPrice: '1000',
      maxPrice: '1000',
    });
    expect(res.status).toBe(400);
  });

  it('checks the edited bounds', async () => {
    const [lowId] = made;
    const backwards = await http()
      .patch(`/api/price-ranges/${lowId}`)
      .set(as(admin))
      .send({ maxPrice: `${BASE - 1}` });
    expect(backwards.status).toBe(400);

    const ok = await http()
      .patch(`/api/price-ranges/${lowId}`)
      .set(as(admin))
      .send({ label: 'e2e low renamed', maxPrice: `${BASE + 400}` });
    expect(ok.status).toBe(200);
    expect(data(ok)).toMatchObject({
      label: 'e2e low renamed',
      maxPrice: `${BASE + 400}.00`,
    });
  });

  it('counts the products the storefront shows for a range', async () => {
    const all = await http().get('/api/storefront/products?limit=1');
    expect(all.status).toBe(200);
    const total = data(all).meta.total as number;

    const res = await add({
      label: 'e2e everything',
      minPrice: '0',
      maxPrice: `${BASE}`,
    });
    // Touches "e2e low" at BASE, which is allowed.
    expect(res.status).toBe(201);
    expect(data(res).productCount).toBe(total);
  });

  it('shows active ranges on the storefront, without signing in', async () => {
    const [lowId] = made;
    await http()
      .patch(`/api/price-ranges/${lowId}`)
      .set(as(admin))
      .send({ isActive: false });

    const res = await http().get('/api/storefront/price-ranges');
    expect(res.status).toBe(200);
    const ids = (data(res).items as { id: string }[]).map((r) => r.id);
    expect(ids).not.toContain(lowId);
    expect(ids).toContain(made[1]);
    expect(Object.keys(data(res).items[0]).sort()).toEqual(
      ['id', 'label', 'maxPrice', 'minPrice', 'productCount'].sort(),
    );
  });

  it('needs price_ranges permissions to manage them', async () => {
    const list = await http().get('/api/price-ranges').set(as(cashier));
    expect(list.status).toBe(403);
  });

  it('deletes a range', async () => {
    const id = made.pop()!;
    const res = await http().delete(`/api/price-ranges/${id}`).set(as(admin));
    expect(res.status).toBe(204);
    const again = await http().get(`/api/price-ranges/${id}`).set(as(admin));
    expect(again.status).toBe(404);
  });
});
