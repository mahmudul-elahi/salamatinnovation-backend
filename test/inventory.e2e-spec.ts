import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/bcrypt';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { StockReason } from '@prisma/client';
import type { Cache } from 'cache-manager';
import { Decimal } from 'decimal.js';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { ACTIVE_IDS_CACHE_KEY } from '../src/modules/branches/branches.service.js';
import { InventoryLedger } from '../src/modules/inventory/ledger/inventory-ledger.service.js';
import type { StockEntry } from '../src/modules/inventory/ledger/ledger.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Works in two branches of its own, so the demo stock
// is untouched; POST /stock/verify checks every branch.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const CLERK_PASSWORD = 'Clerk@123456';

describe('Inventory: stock, serials, transfers, adjustments (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const TAG = tag.toUpperCase();
  const clerkEmail = `${tag}-clerk@example.com`;
  const tokens = { admin: '', clerk: '' };
  const ids = {
    admin: '',
    clerk: '',
    a: '',
    b: '',
    category: '',
    phone: '',
    phoneVariant: '',
    charger: '',
    chargerVariant: '',
  };
  /** Serial numbers of this run: S1 … S9. */
  const S = (n: number) => `${TAG}-S${n}`;

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const as = (who: keyof typeof tokens, branchId?: string) => ({
    Authorization: `Bearer ${tokens[who]}`,
    ...(branchId && { 'X-Branch-Id': branchId }),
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

  /** The branch's count and value of a variant (0 when it has no row). */
  const level = async (branchId: string, variantId: string) => {
    const row = await prisma.stockLevel.findUnique({
      where: { branchId_variantId: { branchId, variantId } },
    });
    return {
      quantity: row?.quantity ?? 0,
      value: new Decimal(row?.value.toString() ?? '0').toFixed(2),
    };
  };
  const unit = (serial: string) =>
    prisma.serialUnit.findUniqueOrThrow({ where: { serial } });

  const adjust = async (
    branchId: string,
    body: Record<string, unknown>,
    who: keyof typeof tokens = 'admin',
  ) => {
    const res = await http()
      .post('/api/stock-adjustments')
      .set(as(who, branchId))
      .send(body);
    return res;
  };
  const approveAdjustment = (id: string) =>
    http().post(`/api/stock-adjustments/${id}/approve`).set(as('admin'));
  const setNegative = (allowNegativeStock: boolean) =>
    http()
      .patch('/api/settings/inventory')
      .set(as('admin'))
      .send({ allowNegativeStock });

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

    for (const [key, code] of [
      ['a', `${TAG}-A`],
      ['b', `${TAG}-B`],
    ] as const) {
      const branch = await prisma.branch.create({
        data: {
          code,
          slug: code.toLowerCase(),
          name: `${tag} Branch ${key.toUpperCase()}`,
          timezone: 'Asia/Dhaka',
        },
      });
      ids[key] = branch.id;
    }
    // Another suite may have cached the branches just before this one.
    await app.get<Cache>(CACHE_MANAGER).del(ACTIVE_IDS_CACHE_KEY);

    const permissions = await prisma.permission.findMany({
      where: {
        name: {
          in: [
            'products:read',
            'inventory:read',
            'stock_transfers:read',
            'stock_transfers:write',
            'stock_adjustments:read',
            'stock_adjustments:write',
            'barcodes:read',
          ],
        },
      },
    });
    const clerk = await prisma.user.create({
      data: {
        email: clerkEmail,
        password: await hash(CLERK_PASSWORD),
        name: `${tag} Clerk`,
        branches: { create: [{ branchId: ids.a }] },
        role: {
          create: {
            name: `${tag} Clerk`,
            permissions: {
              create: permissions.map((p) => ({ permissionId: p.id })),
            },
          },
        },
      },
    });
    ids.clerk = clerk.id;
    ids.admin = (
      await prisma.user.findFirstOrThrow({ where: { isSuperAdmin: true } })
    ).id;
    tokens.admin = await login(ADMIN.email, ADMIN.password);
    tokens.clerk = await login(clerkEmail, CLERK_PASSWORD);

    const category = await http()
      .post('/api/categories')
      .set(as('admin'))
      .send({ name: `${tag} Phones` });
    ids.category = data(category).id;
    const phone = await http()
      .post('/api/products')
      .set(as('admin'))
      .send({
        name: `${tag} Phone`,
        categoryId: ids.category,
        tracking: 'SERIAL',
        warrantyDays: 365,
        variants: [
          { sku: `${TAG}-PH`, attributeValueIds: [], maxRetailPrice: '1500' },
        ],
      });
    expect(phone.status).toBe(201);
    ids.phone = data(phone).id;
    ids.phoneVariant = data(phone).variants[0].id;
    const charger = await http()
      .post('/api/products')
      .set(as('admin'))
      .send({
        name: `${tag} Charger`,
        categoryId: ids.category,
        variants: [
          { sku: `${TAG}-CHG`, attributeValueIds: [], maxRetailPrice: '20' },
        ],
      });
    expect(charger.status).toBe(201);
    ids.charger = data(charger).id;
    ids.chargerVariant = data(charger).variants[0].id;
  });

  afterAll(async () => {
    if (prisma) {
      await setNegative(false);
      const variantIds = [ids.phoneVariant, ids.chargerVariant].filter(Boolean);
      const branchIds = [ids.a, ids.b].filter(Boolean);
      await prisma.stockMovement.deleteMany({
        where: { variantId: { in: variantIds } },
      });
      await prisma.stockLevel.deleteMany({
        where: { variantId: { in: variantIds } },
      });
      await prisma.stockTransfer.deleteMany({
        where: {
          OR: [
            { fromBranchId: { in: branchIds } },
            { toBranchId: { in: branchIds } },
          ],
        },
      });
      await prisma.stockAdjustment.deleteMany({
        where: { branchId: { in: branchIds } },
      });
      await prisma.serialUnit.deleteMany({
        where: { variantId: { in: variantIds } },
      });
      await prisma.product.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.category.deleteMany({
        where: { name: { startsWith: tag } },
      });
      await prisma.user.deleteMany({ where: { email: clerkEmail } });
      await prisma.role.deleteMany({ where: { name: { startsWith: tag } } });
      await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });
    }
    await app?.close();
  });

  describe('settings', () => {
    it('refuse negative stock by default', async () => {
      const res = await http().get('/api/settings/inventory').set(as('admin'));
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        allowNegativeStock: false,
        lowStockThreshold: expect.any(Number),
      });
    });
  });

  describe('opening stock', () => {
    let adjustmentId = '';

    it('is a draft that holds nothing until approved', async () => {
      const res = await adjust(ids.a, {
        type: 'OPENING',
        note: 'Counted on opening day',
        items: [
          ...[1, 2, 3, 4, 5].map((n) => ({
            variantId: ids.phoneVariant,
            serial: ` ${S(n).toLowerCase()} `,
            unitCost: n === 5 ? '1200' : '1000',
          })),
          { variantId: ids.chargerVariant, quantity: 10, unitCost: '5' },
        ],
      });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        number: expect.stringMatching(/^ADJ-\d{6}$/),
        type: 'OPENING',
        status: 'DRAFT',
        branch: { id: ids.a },
        unitsIn: 15,
        unitsOut: 0,
      });
      expect(data(res).items[0]).toMatchObject({
        serial: S(1),
        quantity: 1,
        unitCost: '1000.0000',
      });
      adjustmentId = data(res).id;
      expect(await level(ids.a, ids.chargerVariant)).toEqual({
        quantity: 0,
        value: '0.00',
      });
      expect(await prisma.serialUnit.count({ where: { serial: S(1) } })).toBe(
        0,
      );
    });

    it('brings the units and counts in when approved, at their cost', async () => {
      const res = await approveAdjustment(adjustmentId);
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        status: 'APPROVED',
        approvedBy: { id: ids.admin },
      });
      expect(data(res).items[0].serialUnit).toMatchObject({ serial: S(1) });
      expect(await level(ids.a, ids.phoneVariant)).toEqual({
        quantity: 5,
        value: '5200.00',
      });
      expect(await level(ids.a, ids.chargerVariant)).toEqual({
        quantity: 10,
        value: '50.00',
      });
      expect(await unit(S(1))).toMatchObject({
        status: 'IN_STOCK',
        branchId: ids.a,
      });
    });

    it('cannot be approved twice', async () => {
      const res = await approveAdjustment(adjustmentId);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/already approved/);
      expect(await level(ids.a, ids.chargerVariant)).toEqual({
        quantity: 10,
        value: '50.00',
      });
    });

    it('refuses a unit that is already in stock', async () => {
      const res = await adjust(ids.a, {
        type: 'FOUND',
        items: [{ variantId: ids.phoneVariant, serial: S(1) }],
      });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(
        new RegExp(`${S(1)} cannot be received: it is already in stock`),
      );
    });

    it('refuses lines that do not fit the product or the type', async () => {
      for (const [body, message] of [
        [
          {
            type: 'OPENING',
            items: [{ variantId: ids.phoneVariant, quantity: 2 }],
          },
          /tracked by serial number/,
        ],
        [
          {
            type: 'OPENING',
            items: [{ variantId: ids.chargerVariant, serial: `${TAG}-X1` }],
          },
          /not tracked by serial number/,
        ],
        [
          { type: 'OPENING', items: [{ serial: `${TAG}-NEW` }] },
          /is new; give its variantId/,
        ],
        [
          {
            type: 'DAMAGE',
            items: [
              { variantId: ids.chargerVariant, quantity: 1, unitCost: '1' },
            ],
          },
          /unitCost is for units coming in/,
        ],
        [
          {
            type: 'LOSS',
            items: [{ variantId: ids.chargerVariant, quantity: -1 }],
          },
          /give a positive quantity/,
        ],
        [
          {
            type: 'COUNT_CORRECTION',
            items: [{ variantId: ids.phoneVariant, serial: S(1) }],
          },
          /give quantity/,
        ],
        [
          {
            type: 'DAMAGE',
            items: [
              { serial: S(1) },
              { serialUnitId: '00000000-0000-4000-8000-000000000000' },
            ],
          },
          /not found/,
        ],
        [
          {
            type: 'DAMAGE',
            items: [{ variantId: ids.chargerVariant, quantity: 11 }],
          },
          new RegExp(`Only 10 of ${TAG}-CHG in stock`),
        ],
        [
          {
            type: 'OPENING',
            items: [{ serial: 'x', variantId: ids.phoneVariant }],
          },
          /serial number is 3 to 100/,
        ],
      ] as const) {
        const res = await adjust(ids.a, body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.message).toMatch(message);
      }
    });
  });

  describe('transfers', () => {
    let transferId = '';

    it('are drafted from a branch with units and quantities', async () => {
      const res = await http()
        .post('/api/stock-transfers')
        .set(as('admin', ids.a))
        .send({
          toBranchId: ids.b,
          note: 'Restock B',
          items: [
            { serial: S(1).toLowerCase() },
            { serialUnitId: (await unit(S(2))).id },
            { variantId: ids.chargerVariant, quantity: 3 },
          ],
        });
      expect(res.status).toBe(201);
      expect(data(res)).toMatchObject({
        number: expect.stringMatching(/^ST-\d{6}$/),
        status: 'DRAFT',
        fromBranch: { id: ids.a },
        toBranch: { id: ids.b },
        itemCount: 3,
        units: 5,
      });
      expect(
        data(res).items.map(
          (i: { serialUnit: { serial: string } | null }) =>
            i.serialUnit?.serial ?? null,
        ),
      ).toEqual([S(1), S(2), null]);
      transferId = data(res).id;
      expect(await level(ids.b, ids.chargerVariant)).toEqual({
        quantity: 0,
        value: '0.00',
      });
    });

    it('move every unit and count at once when approved, at their cost', async () => {
      const res = await http()
        .post(`/api/stock-transfers/${transferId}/approve`)
        .set(as('admin'))
        .send({ handedOverById: ids.admin, receivedById: ids.clerk });
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        status: 'APPROVED',
        handedOverBy: { id: ids.admin },
        receivedBy: { id: ids.clerk, name: `${tag} Clerk` },
      });
      expect(await level(ids.a, ids.phoneVariant)).toEqual({
        quantity: 3,
        value: '3200.00',
      });
      expect(await level(ids.b, ids.phoneVariant)).toEqual({
        quantity: 2,
        value: '2000.00',
      });
      expect(await level(ids.a, ids.chargerVariant)).toEqual({
        quantity: 7,
        value: '35.00',
      });
      expect(await level(ids.b, ids.chargerVariant)).toEqual({
        quantity: 3,
        value: '15.00',
      });
      expect(await unit(S(1))).toMatchObject({
        status: 'IN_STOCK',
        branchId: ids.b,
      });

      const history = await http()
        .get(`/api/serials/${S(1).toLowerCase()}`)
        .set(as('admin'));
      expect(history.status).toBe(200);
      expect(data(history).events.map((e: { type: string }) => e.type)).toEqual(
        ['OPENING', 'TRANSFERRED'],
      );
      expect(data(history).events[1]).toMatchObject({
        fromBranch: { id: ids.a },
        toBranch: { id: ids.b },
        sourceType: 'STOCK_TRANSFER',
        details: {
          number: data(res).number,
          handedOverBy: { id: ids.admin },
          receivedBy: { id: ids.clerk },
        },
      });
    });

    it('cannot be approved twice', async () => {
      const res = await http()
        .post(`/api/stock-transfers/${transferId}/approve`)
        .set(as('admin'))
        .send({});
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/already approved/);
      expect(await level(ids.b, ids.chargerVariant)).toEqual({
        quantity: 3,
        value: '15.00',
      });
    });

    it('refuse a unit sold or written off meanwhile, naming it (409)', async () => {
      const draft = await http()
        .post('/api/stock-transfers')
        .set(as('admin', ids.a))
        .send({
          toBranchId: ids.b,
          items: [
            { serial: S(3) },
            { variantId: ids.chargerVariant, quantity: 1 },
          ],
        });
      expect(draft.status).toBe(201);
      const damage = await adjust(ids.a, {
        type: 'DAMAGE',
        note: 'Dropped',
        items: [{ serial: S(3) }],
      });
      expect(damage.status).toBe(201);
      expect(data(damage).number).toMatch(/^DMG-\d{6}$/);
      expect((await approveAdjustment(data(damage).id)).status).toBe(200);
      expect(await unit(S(3))).toMatchObject({
        status: 'DAMAGED',
        branchId: ids.a,
      });

      const res = await http()
        .post(`/api/stock-transfers/${data(draft).id}/approve`)
        .set(as('admin'))
        .send({});
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(
        new RegExp(`Serial ${S(3)} is not in stock at ${TAG}-A: it is damaged`),
      );
      // Nothing of it moved, the charger line included.
      expect(await level(ids.a, ids.chargerVariant)).toEqual({
        quantity: 7,
        value: '35.00',
      });
      const still = await http()
        .get(`/api/stock-transfers/${data(draft).id}`)
        .set(as('admin'));
      expect(data(still).status).toBe('DRAFT');

      const cancelled = await http()
        .post(`/api/stock-transfers/${data(draft).id}/cancel`)
        .set(as('admin'));
      expect(cancelled.status).toBe(200);
      expect(data(cancelled)).toMatchObject({
        status: 'CANCELLED',
        cancelledBy: { id: ids.admin },
      });
      expect(
        (
          await http()
            .post(`/api/stock-transfers/${data(draft).id}/cancel`)
            .set(as('admin'))
        ).status,
      ).toBe(400);
      expect(
        (
          await http()
            .delete(`/api/stock-transfers/${data(draft).id}`)
            .set(as('admin'))
        ).status,
      ).toBe(400);
    });

    it('refuse drafts the sending branch cannot fill', async () => {
      for (const [body, message] of [
        [
          { toBranchId: ids.b, items: [{ serial: S(1) }] },
          new RegExp(`${S(1)} is not in stock at ${TAG}-A`),
        ],
        [
          {
            toBranchId: ids.b,
            items: [{ variantId: ids.chargerVariant, quantity: 8 }],
          },
          new RegExp(`Only 7 of ${TAG}-CHG`),
        ],
        [
          {
            toBranchId: ids.b,
            items: [{ variantId: ids.phoneVariant, quantity: 1 }],
          },
          /list its units/,
        ],
        [
          {
            toBranchId: ids.a,
            items: [{ variantId: ids.chargerVariant, quantity: 1 }],
          },
          /another branch/,
        ],
        [
          { toBranchId: ids.b, items: [{ serial: S(4) }, { serial: S(4) }] },
          /listed twice/,
        ],
        [
          { toBranchId: ids.b, items: [{ variantId: ids.chargerVariant }] },
          /variantId with quantity/,
        ],
      ] as const) {
        const res = await http()
          .post('/api/stock-transfers')
          .set(as('admin', ids.a))
          .send(body);
        expect(res.status, JSON.stringify(body)).toBe(400);
        expect(res.body.message).toMatch(message);
      }
    });

    it('drafts can be deleted', async () => {
      const draft = await http()
        .post('/api/stock-transfers')
        .set(as('admin', ids.a))
        .send({
          toBranchId: ids.b,
          items: [{ variantId: ids.chargerVariant, quantity: 1 }],
        });
      const res = await http()
        .delete(`/api/stock-transfers/${data(draft).id}`)
        .set(as('admin'));
      expect(res.status).toBe(204);
      expect(
        (
          await http()
            .get(`/api/stock-transfers/${data(draft).id}`)
            .set(as('admin'))
        ).status,
      ).toBe(404);
    });

    it('are listed for either branch, with search by serial', async () => {
      const res = await http()
        .get('/api/stock-transfers')
        .query({ branchId: ids.b, search: S(2) })
        .set(as('admin'));
      expect(res.status).toBe(200);
      expect(data(res).items).toHaveLength(1);
      expect(data(res).items[0]).toMatchObject({
        id: transferId,
        status: 'APPROVED',
      });
    });
  });

  describe('what a clerk may do', () => {
    it('drafts in their branch but cannot approve, see costs or send from elsewhere', async () => {
      const draft = await http()
        .post('/api/stock-transfers')
        .set(as('clerk', ids.a))
        .send({
          toBranchId: ids.b,
          items: [{ variantId: ids.chargerVariant, quantity: 1 }],
        });
      expect(draft.status).toBe(201);
      expect(
        (
          await http()
            .post(`/api/stock-transfers/${data(draft).id}/approve`)
            .set(as('clerk'))
            .send({})
        ).status,
      ).toBe(403);
      await http()
        .delete(`/api/stock-transfers/${data(draft).id}`)
        .set(as('admin'));

      const other = await http()
        .post('/api/stock-transfers')
        .set(as('clerk', ids.a))
        .send({
          fromBranchId: ids.b,
          toBranchId: ids.a,
          items: [{ variantId: ids.chargerVariant, quantity: 1 }],
        });
      expect(other.status).toBe(403);

      const stock = await http()
        .get('/api/stock')
        .query({ branchId: ids.a })
        .set(as('clerk'));
      expect(stock.status).toBe(200);
      expect(data(stock).items.length).toBeGreaterThan(0);
      for (const row of data(stock).items)
        expect(row).toMatchObject({ avgCost: null, value: null });
      expect(
        (
          await http()
            .get('/api/stock')
            .query({ branchId: ids.b })
            .set(as('clerk'))
        ).status,
      ).toBe(403);
      expect(
        (await http().post('/api/stock/verify').set(as('clerk'))).status,
      ).toBe(403);
    });
  });

  describe('parallel approvals', () => {
    it('let only one take the last units of a count', async () => {
      const left = (await level(ids.a, ids.chargerVariant)).quantity;
      const drafts = await Promise.all(
        [1, 2].map(() =>
          adjust(ids.a, {
            type: 'LOSS',
            items: [{ variantId: ids.chargerVariant, quantity: left }],
          }),
        ),
      );
      for (const d of drafts) expect(d.status).toBe(201);
      const results = await Promise.all(
        drafts.map((d) => approveAdjustment(data(d).id)),
      );
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        200, 409,
      ]);
      const refused = results.find((r) => r.status === 409)!;
      expect(refused.body.message).toMatch(
        new RegExp(`Only 0 of ${TAG}-CHG in stock at ${TAG}-A; ${left} needed`),
      );
      expect(await level(ids.a, ids.chargerVariant)).toEqual({
        quantity: 0,
        value: '0.00',
      });
    });

    it('let only one take a serial unit', async () => {
      const drafts = await Promise.all(
        ['DAMAGE', 'LOSS'].map((type) =>
          adjust(ids.a, { type, items: [{ serial: S(4) }] }),
        ),
      );
      for (const d of drafts) expect(d.status).toBe(201);
      const results = await Promise.all(
        drafts.map((d) => approveAdjustment(data(d).id)),
      );
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        200, 409,
      ]);
      expect(results.find((r) => r.status === 409)!.body.message).toMatch(
        new RegExp(`Serial ${S(4)} is not in stock`),
      );
      expect(await level(ids.a, ids.phoneVariant)).toEqual({
        quantity: 1,
        value: '1200.00',
      });
    });
  });

  describe('negative stock', () => {
    it('is refused, unless the setting allows it', async () => {
      const draft = await adjust(ids.a, {
        type: 'COUNT_CORRECTION',
        items: [{ variantId: ids.chargerVariant, quantity: -2 }],
      });
      expect(draft.status).toBe(400);

      expect((await setNegative(true)).status).toBe(200);
      const allowed = await adjust(ids.a, {
        type: 'COUNT_CORRECTION',
        items: [{ variantId: ids.chargerVariant, quantity: -2 }],
      });
      expect(allowed.status).toBe(201);
      expect((await approveAdjustment(data(allowed).id)).status).toBe(200);
      expect(await level(ids.a, ids.chargerVariant)).toEqual({
        quantity: -2,
        value: '0.00',
      });

      // A serial unit must still be in stock.
      const unitOut = await adjust(ids.a, {
        type: 'LOSS',
        items: [{ serial: S(4) }],
      });
      expect(unitOut.status).toBe(400);
      expect((await setNegative(false)).status).toBe(200);

      // Goods received: what is left is valued at the new cost.
      const found = await adjust(ids.a, {
        type: 'FOUND',
        items: [
          { variantId: ids.chargerVariant, quantity: 6, unitCost: '7.50' },
        ],
      });
      expect((await approveAdjustment(data(found).id)).status).toBe(200);
      expect(await level(ids.a, ids.chargerVariant)).toEqual({
        quantity: 4,
        value: '30.00',
      });
    });
  });

  describe('serial labels', () => {
    const generated: { id: string; serial: string }[] = [];

    it('are made ahead of the goods, typed in or random', async () => {
      const typed = await http()
        .post('/api/serials/generate')
        .set(as('admin', ids.a))
        .send({
          variantId: ids.phoneVariant,
          serials: [S(6).toLowerCase()],
          mrp: '1450',
        });
      expect(typed.status).toBe(201);
      expect(data(typed)).toEqual([{ id: expect.any(String), serial: S(6) }]);
      const random = await http()
        .post('/api/serials/generate')
        .set(as('admin', ids.a))
        .send({ variantId: ids.phoneVariant, count: 2 });
      expect(random.status).toBe(201);
      expect(data(random)).toHaveLength(2);
      for (const u of data(random)) expect(u.serial).toMatch(/^[1-9]\d{11}$/);
      generated.push(...data(typed), ...data(random));
      expect(await unit(S(6))).toMatchObject({
        status: 'GENERATED',
        branchId: ids.a,
      });
      expect(await level(ids.a, ids.phoneVariant)).toEqual({
        quantity: 1,
        value: '1200.00',
      });
    });

    it('refuse a serial already recorded, both kinds of input, and products without serials', async () => {
      const taken = await http()
        .post('/api/serials/generate')
        .set(as('admin', ids.a))
        .send({ variantId: ids.phoneVariant, serials: [S(1)] });
      expect(taken.status).toBe(409);
      expect(taken.body.message).toMatch(S(1));
      const both = await http()
        .post('/api/serials/generate')
        .set(as('admin', ids.a))
        .send({ variantId: ids.phoneVariant, serials: [S(7)], count: 1 });
      expect(both.status).toBe(400);
      const charger = await http()
        .post('/api/serials/generate')
        .set(as('admin', ids.a))
        .send({ variantId: ids.chargerVariant, count: 1 });
      expect(charger.status).toBe(400);
    });

    it('print with a QR link, recording the print and a new MRP', async () => {
      const res = await http()
        .post('/api/serials/labels')
        .set(as('admin'))
        .send({ serialUnitIds: [generated[0].id], mrp: '1499' });
      expect(res.status).toBe(200);
      expect(data(res)).toEqual([
        expect.objectContaining({
          serial: S(6),
          productName: `${tag} Phone`,
          mrp: '1499.00',
          warrantyMonths: 12,
          verifyUrl: `https://www.salamatinnovation.com/product/verify?serial_number=${S(6)}`,
        }),
      ]);
      const pdf = await http()
        .post('/api/serials/labels/pdf')
        .set(as('admin'))
        .send({ serialUnitIds: generated.map((g) => g.id), layout: 'a4-3x8' })
        .buffer(true)
        .parse(binary);
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      expect(await unit(S(6))).toMatchObject({ printCount: 2 });
    });

    it('become stock when received, keeping their history', async () => {
      const opening = await adjust(ids.a, {
        type: 'OPENING',
        items: [{ serial: S(6), unitCost: '1100' }],
      });
      expect(opening.status).toBe(201);
      expect((await approveAdjustment(data(opening).id)).status).toBe(200);
      expect(await unit(S(6))).toMatchObject({
        status: 'IN_STOCK',
        branchId: ids.a,
      });
      expect(await level(ids.a, ids.phoneVariant)).toEqual({
        quantity: 2,
        value: '2300.00',
      });

      const history = await http()
        .get(`/api/serials/${generated[0].id}`)
        .set(as('admin'));
      expect(data(history).events.map((e: { type: string }) => e.type)).toEqual(
        ['GENERATED', 'MRP_CHANGED', 'PRINTED', 'PRINTED', 'OPENING'],
      );
      expect(data(history).events[1].details).toEqual({
        mrp: { from: '1450.00', to: '1499.00' },
      });
    });

    it('can be deleted only while never received', async () => {
      expect(
        (
          await http()
            .delete(`/api/serials/${S(6)}`)
            .set(as('admin'))
        ).status,
      ).toBe(400);
      const res = await http()
        .delete(`/api/serials/${generated[2].serial}`)
        .set(as('admin'));
      expect(res.status).toBe(204);
      expect(
        (await http().get(`/api/serials/${generated[2].id}`).set(as('admin')))
          .status,
      ).toBe(404);
    });

    it('have an MRP of their own, logged', async () => {
      const res = await http()
        .patch(`/api/serials/${S(5)}`)
        .set(as('admin'))
        .send({ mrp: '1399.99' });
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({
        mrp: '1399.99',
        unitCost: '1200.0000',
      });
      const cleared = await http()
        .patch(`/api/serials/${S(5)}`)
        .set(as('admin'))
        .send({ mrp: null });
      expect(data(cleared).mrp).toBeNull();
      expect(
        data(cleared).events.filter(
          (e: { type: string }) => e.type === 'MRP_CHANGED',
        ),
      ).toHaveLength(2);
      expect(
        (
          await http()
            .patch(`/api/serials/${S(5)}`)
            .set(as('admin'))
            .send({})
        ).status,
      ).toBe(400);
    });
  });

  describe('reading the stock', () => {
    it('lists counts with their cost and MRP', async () => {
      const res = await http()
        .get('/api/stock')
        .query({ branchId: ids.a, search: tag })
        .set(as('admin'));
      expect(res.status).toBe(200);
      const phone = data(res).items.find(
        (r: { variant: { id: string } }) => r.variant.id === ids.phoneVariant,
      );
      expect(phone).toMatchObject({
        branch: { id: ids.a },
        variant: { sku: `${TAG}-PH`, tracking: 'SERIAL' },
        quantity: 2,
        value: '2300.0000',
        avgCost: '1150.0000',
        maxRetailPrice: '1500.00',
      });
      const low = await http()
        .get('/api/stock')
        .query({ branchId: ids.b, search: tag, lowStock: 'true' })
        .set(as('admin'));
      expect(
        data(low).items.map((r: { variant: { id: string } }) => r.variant.id),
      ).toContain(ids.phoneVariant);
    });

    it('sums each branch', async () => {
      const res = await http()
        .get('/api/stock/summary')
        .query({ branchId: ids.b })
        .set(as('admin'));
      expect(res.status).toBe(200);
      expect(data(res)).toEqual([
        {
          branch: expect.objectContaining({ id: ids.b }),
          variants: 2,
          units: 5,
          value: '2015.0000',
          mrpValue: '3060.00',
        },
      ]);
    });

    it('explains each count by reason', async () => {
      const res = await http()
        .get('/api/stock/calculation')
        .query({ branchId: ids.a, search: tag })
        .set(as('admin'));
      expect(res.status).toBe(200);
      const charger = data(res).items.find(
        (r: { variant: { id: string } }) => r.variant.id === ids.chargerVariant,
      );
      expect(charger).toMatchObject({ openingBalance: 0, closingBalance: 4 });
      expect(charger.byReason).toMatchObject({
        OPENING: 10,
        TRANSFER_OUT: -3,
        LOSS: -7,
        COUNT_CORRECTION: -2,
        FOUND: 6,
        SALE: 0,
      });
      const later = await http()
        .get('/api/stock/calculation')
        .query({
          branchId: ids.a,
          search: tag,
          from: new Date(Date.now() + 60_000).toISOString(),
        })
        .set(as('admin'));
      const after = data(later).items.find(
        (r: { variant: { id: string } }) => r.variant.id === ids.chargerVariant,
      );
      expect(after).toMatchObject({
        openingBalance: 4,
        closingBalance: 4,
        byReason: expect.objectContaining({ OPENING: 0 }),
      });
    });

    it('lists movements with their documents', async () => {
      const res = await http()
        .get('/api/stock/movements')
        .query({ branchId: ids.b, variantId: ids.phoneVariant })
        .set(as('admin'));
      expect(res.status).toBe(200);
      expect(data(res).items).toHaveLength(2);
      for (const m of data(res).items) {
        expect(m).toMatchObject({
          quantity: 1,
          value: '1000.0000',
          reason: 'TRANSFER_IN',
          sourceType: 'STOCK_TRANSFER',
          sourceNumber: expect.stringMatching(/^ST-/),
        });
      }
    });

    it('filters units by printed labels and date, and sorts them', async () => {
      const list = async (query: object) => {
        const res = await http()
          .get('/api/serials')
          .query({ search: TAG, limit: 1000, ...query })
          .set(as('admin'));
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        return data(res).items as { serial: string; printCount: number }[];
      };
      const all = await list({ sortBy: 'serial', sortOrder: 'asc' });
      const serials = all.map((u) => u.serial);
      expect(serials).toEqual([...serials].sort());
      const [printed, fresh] = await Promise.all([
        list({ isPrinted: true }),
        list({ isPrinted: false, sortBy: 'lastPrintedAt' }),
      ]);
      expect(printed.every((u) => u.printCount > 0)).toBe(true);
      expect(fresh.every((u) => u.printCount === 0)).toBe(true);
      expect(printed.length + fresh.length).toBe(all.length);
      expect(await list({ to: '2020-01-01T00:00:00Z' })).toEqual([]);
    });

    it('lists units and the history of all of them', async () => {
      const units = await http()
        .get('/api/serials')
        .query({ branchId: ids.a, search: tag, status: 'IN_STOCK' })
        .set(as('admin'));
      expect(units.status).toBe(200);
      expect(
        data(units)
          .items.map((u: { serial: string }) => u.serial)
          .sort(),
      ).toEqual([S(5), S(6)]);
      const events = await http()
        .get('/api/serials/events')
        .query({ branchId: ids.b, type: 'TRANSFERRED' })
        .set(as('admin'));
      expect(
        data(events)
          .items.map((e: { serial: string }) => e.serial)
          .sort(),
      ).toEqual([S(1), S(2)]);
    });

    it('offers units and branches to pick', async () => {
      const serials = await http()
        .get('/api/lookups/transfer-serials')
        .query({ fromBranchId: ids.b })
        .set(as('admin'));
      expect(serials.status).toBe(200);
      const found = (
        Array.isArray(data(serials)) ? data(serials) : data(serials).items
      ) as { serial: string }[];
      expect(found.map((u) => u.serial).sort()).toEqual([S(1), S(2)]);

      // Without a branch, the counts of every branch are added up.
      const variants = async (branchId?: string) => {
        const res = await http()
          .get('/api/lookups/stock-variants')
          .query({ search: TAG, inStock: 'true', branchId })
          .set(as('admin'));
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        return data(res).items as {
          id: string;
          variantId: string;
          sku: string;
          quantity: number;
          mrp: string | null;
        }[];
      };
      const [all, inA, inB] = await Promise.all([
        variants(),
        variants(ids.a),
        variants(ids.b),
      ]);
      expect(all.length).toBeGreaterThan(0);
      for (const item of all) {
        const held = [...inA, ...inB].filter((v) => v.id === item.id);
        expect(item).toMatchObject({
          variantId: item.id,
          quantity: held.reduce((sum, v) => sum + v.quantity, 0),
        });
        expect(item).toHaveProperty('mrp');
      }
      const branches = await http()
        .get('/api/lookups/stock-branches')
        .query({ search: TAG })
        .set(as('clerk'));
      expect(branches.status).toBe(200);
    });
  });

  describe('catalog', () => {
    it('keeps the tracking of a product with stock history', async () => {
      const res = await http()
        .patch(`/api/products/${ids.phone}`)
        .set(as('admin'))
        .send({ tracking: 'NONE' });
      expect(res.status).toBe(409);
      expect(res.body.message).toMatch(/Tracking cannot change/);
    });
  });

  describe('the check', () => {
    it('finds no difference after many random changes', async () => {
      const ledger = app.get(InventoryLedger);
      let seed = 11;
      const random = () => {
        seed = (seed * 48271) % 2147483647;
        return seed / 2147483647;
      };
      const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
      let made = 8;
      let refused = 0;
      for (let i = 0; i < 200; i++) {
        const branchId = pick([ids.a, ids.b]);
        const other = branchId === ids.a ? ids.b : ids.a;
        const serial = random() < 0.5;
        const quantity = 1 + Math.floor(random() * 3);
        let entry: StockEntry;
        if (serial) {
          const inStock = await prisma.serialUnit.findMany({
            where: {
              variantId: ids.phoneVariant,
              status: 'IN_STOCK',
              branchId,
            },
            select: { id: true },
          });
          const kind =
            inStock.length === 0 ? 'in' : pick(['in', 'out', 'move'] as const);
          if (kind === 'in') {
            const serials = Array.from({ length: quantity }, () => S(++made));
            entry = {
              kind,
              branchId,
              variantId: ids.phoneVariant,
              reason: StockReason.FOUND,
              quantity,
              unitCost: new Decimal(900 + Math.floor(random() * 300)),
              serials,
            };
          } else {
            const picked = inStock
              .slice(0, Math.min(quantity, inStock.length))
              .map((u) => u.id);
            entry =
              kind === 'out'
                ? {
                    kind,
                    branchId,
                    variantId: ids.phoneVariant,
                    reason: pick([
                      StockReason.DAMAGE,
                      StockReason.LOSS,
                      StockReason.SALE,
                    ]),
                    quantity: picked.length,
                    serialUnitIds: picked,
                  }
                : {
                    kind,
                    fromBranchId: branchId,
                    toBranchId: other,
                    variantId: ids.phoneVariant,
                    quantity: picked.length,
                    serialUnitIds: picked,
                  };
          }
        } else {
          const kind = pick(['in', 'out', 'move'] as const);
          entry =
            kind === 'in'
              ? {
                  kind,
                  branchId,
                  variantId: ids.chargerVariant,
                  reason: StockReason.PURCHASE,
                  quantity,
                  unitCost: new Decimal(Math.floor(random() * 1000)).div(100),
                }
              : kind === 'out'
                ? {
                    kind,
                    branchId,
                    variantId: ids.chargerVariant,
                    reason: StockReason.SALE,
                    quantity,
                  }
                : {
                    kind,
                    fromBranchId: branchId,
                    toBranchId: other,
                    variantId: ids.chargerVariant,
                    quantity,
                  };
        }
        try {
          await prisma.$transaction((tx) =>
            ledger.post(tx, { type: 'E2E', id: tag, userId: ids.admin }, [
              entry,
            ]),
          );
        } catch (err) {
          // Taking out more than a branch holds is refused; nothing else may fail.
          expect((err as Error).message).toMatch(/^Only -?\d+ of /);
          refused++;
        }
      }
      expect(refused).toBeLessThan(200);
      const res = await http().post('/api/stock/verify').set(as('admin'));
      expect(res.status).toBe(200);
      expect(data(res)).toMatchObject({ ok: true, levels: [], serials: [] });
      for (const branchId of [ids.a, ids.b]) {
        const { value } = await level(branchId, ids.chargerVariant);
        expect(new Decimal(value).isNegative()).toBe(false);
      }
    });
  });
});
