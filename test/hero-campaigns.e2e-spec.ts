import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). The live hero is computed over every campaign, so the
// test starts and ends with no hero campaigns.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const CASHIER = {
  email: 'cashier@salamatinnovation.com',
  password: 'Cashier@123456',
};
const content = (title: string, extra: object = {}) => ({
  topology: { preset: 'cinema' },
  zones: [{ id: 'z1', slides: [{ id: 's1', title, layers: [] }] }],
  ...extra,
});
const DAY = 24 * 60 * 60 * 1000;

describe('Hero campaigns (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let cashier: string;

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const create = async (name: string, draft = content(name)) => {
    const res = await http()
      .post('/api/hero-campaigns')
      .set(as(admin))
      .send({ name, schemaVersion: 2, draft });
    expect(res.status).toBe(201);
    return data(res);
  };
  const clean = async () => {
    await prisma.heroExperiment.deleteMany({});
    await prisma.heroCampaign.deleteMany({});
    await prisma.heroTemplate.deleteMany({
      where: { name: { startsWith: 'e2e' } },
    });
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
    await clean();
  });

  afterAll(async () => {
    await clean();
    await app.close();
  });

  beforeEach(clean);

  it('creates a draft and refuses a stale draft save', async () => {
    const campaign = await create('Eid sale');
    expect(campaign).toMatchObject({
      status: 'DRAFT',
      displayStatus: 'DRAFT',
      version: 1,
      preset: 'cinema',
      zoneCount: 1,
      slideCount: 1,
      published: null,
    });
    expect(campaign.createdBy?.name).toBeTruthy();

    const saved = await http()
      .put(`/api/hero-campaigns/${campaign.id}/draft`)
      .set(as(admin))
      .send({ version: 1, schemaVersion: 2, draft: content('Eid v2') });
    expect(saved.status).toBe(200);
    expect(data(saved).version).toBe(2);

    const stale = await http()
      .put(`/api/hero-campaigns/${campaign.id}/draft`)
      .set(as(admin))
      .send({ version: 1, schemaVersion: 2, draft: content('lost') });
    expect(stale.status).toBe(409);
    expect(stale.body.message).toMatch(/version 2/);

    const bad = await http()
      .put(`/api/hero-campaigns/${campaign.id}/draft`)
      .set(as(admin))
      .send({ version: 2, schemaVersion: 2, draft: { zones: [] } });
    expect(bad.status).toBe(400);
  });

  it('takes a large document (over the default 100 KB body limit)', async () => {
    const big = content('big', { padding: 'x'.repeat(300_000) });
    await create('Big', big);
  });

  it('publishes, reports missing references and serves the live hero', async () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    const campaign = await create(
      'With product',
      content('p', { bindings: [{ productId: missing, variantId: null }] }),
    );
    expect(data(await http().get('/api/storefront/hero/HOME_HERO'))).toEqual({
      experiment: null,
      campaign: null,
    });

    const published = await http()
      .post(`/api/hero-campaigns/${campaign.id}/publish`)
      .set(as(admin));
    expect(published.status).toBe(200);
    expect(data(published)).toMatchObject({
      status: 'PUBLISHED',
      displayStatus: 'LIVE',
      hasUnpublishedChanges: false,
      missingReferences: {
        productIds: [missing],
        variantIds: [],
        couponIds: [],
      },
    });

    const live = data(await http().get('/api/storefront/hero/HOME_HERO'));
    expect(live.campaign).toMatchObject({
      id: campaign.id,
      content: { zones: [{ id: 'z1' }] },
    });

    await http()
      .put(`/api/hero-campaigns/${campaign.id}/draft`)
      .set(as(admin))
      .send({ version: 1, schemaVersion: 2, draft: content('changed') });
    const list = data(await http().get('/api/hero-campaigns').set(as(admin)));
    expect(list.liveCampaignId).toBe(campaign.id);
    expect(list.items[0]).toMatchObject({ hasUnpublishedChanges: true });
    expect(list.kpis).toEqual({ active: 1, scheduled: 0, drafts: 0 });
    // The storefront still shows what was published.
    const after = data(await http().get('/api/storefront/hero/HOME_HERO'));
    expect(after.campaign.content.zones[0].slides[0].title).toBe('p');

    const archived = await http()
      .post(`/api/hero-campaigns/${campaign.id}/archive`)
      .set(as(admin));
    expect(data(archived).displayStatus).toBe('ARCHIVED');
    expect(
      data(await http().get('/api/storefront/hero/HOME_HERO')).campaign,
    ).toBeNull();
  });

  it('switches to a scheduled campaign inside its window and refuses overlaps', async () => {
    const plain = await create('Always');
    await http().post(`/api/hero-campaigns/${plain.id}/publish`).set(as(admin));
    const now = Date.now();
    const current = await create('This week');
    const scheduled = await http()
      .put(`/api/hero-campaigns/${current.id}/schedule`)
      .set(as(admin))
      .send({
        startsAt: new Date(now - DAY).toISOString(),
        endsAt: new Date(now + DAY).toISOString(),
      });
    expect(scheduled.status).toBe(200);
    expect(data(scheduled)).toMatchObject({
      status: 'SCHEDULED',
      displayStatus: 'LIVE',
    });
    expect(
      data(await http().get('/api/storefront/hero/HOME_HERO')).campaign.id,
    ).toBe(current.id);

    const clash = await create('Clash');
    const refused = await http()
      .put(`/api/hero-campaigns/${clash.id}/schedule`)
      .set(as(admin))
      .send({ startsAt: new Date(now + DAY).toISOString() });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/This week/);

    const later = await http()
      .put(`/api/hero-campaigns/${clash.id}/schedule`)
      .set(as(admin))
      .send({ startsAt: new Date(now + 2 * DAY).toISOString() });
    expect(data(later).displayStatus).toBe('SCHEDULED');

    const backwards = await http()
      .put(`/api/hero-campaigns/${clash.id}/schedule`)
      .set(as(admin))
      .send({
        startsAt: new Date(now + 3 * DAY).toISOString(),
        endsAt: new Date(now + 2 * DAY).toISOString(),
      });
    expect(backwards.status).toBe(400);

    // Once the window has passed, the unscheduled campaign shows again.
    await prisma.heroCampaign.update({
      where: { id: current.id },
      data: {
        startsAt: new Date(now - 3 * DAY),
        endsAt: new Date(now - 2 * DAY),
      },
    });
    expect(
      data(await http().get('/api/storefront/hero/HOME_HERO')).campaign.id,
    ).toBe(plain.id);
  });

  it('saves and restores snapshots', async () => {
    const campaign = await create('Snap');
    const snap = await http()
      .post(`/api/hero-campaigns/${campaign.id}/snapshots`)
      .set(as(admin))
      .send({});
    expect(snap.status).toBe(201);
    expect(data(snap).name).toMatch(/^Snapshot /);
    await http()
      .put(`/api/hero-campaigns/${campaign.id}/draft`)
      .set(as(admin))
      .send({ version: 1, schemaVersion: 2, draft: content('edited') });
    const restored = await http()
      .post(
        `/api/hero-campaigns/${campaign.id}/snapshots/${data(snap).id}/restore`,
      )
      .set(as(admin));
    expect(data(restored).version).toBe(3);
    expect(data(restored).draft.zones[0].slides[0].title).toBe('Snap');
    const list = data(
      await http()
        .get(`/api/hero-campaigns/${campaign.id}/snapshots`)
        .set(as(admin)),
    );
    expect(list.items).toHaveLength(1);
  });

  it('makes campaigns from templates', async () => {
    const source = await create('Source');
    const template = await http()
      .post('/api/hero-templates')
      .set(as(admin))
      .send({ name: 'e2e template', campaignId: source.id });
    expect(template.status).toBe(201);
    const made = await http()
      .post('/api/hero-campaigns')
      .set(as(admin))
      .send({ name: 'From template', templateId: data(template).id });
    expect(made.status).toBe(201);
    expect(data(made)).toMatchObject({
      templateId: data(template).id,
      schemaVersion: 2,
    });
    expect(data(made).draft.zones[0].slides[0].title).toBe('Source');
  });

  it('runs an A/B test and counts events per arm', async () => {
    const a = await create('Arm A');
    const b = await create('Arm B');
    const notYet = await http()
      .post('/api/hero-experiments')
      .set(as(admin))
      .send({ campaignAId: a.id, campaignBId: b.id });
    expect(notYet.status).toBe(400);
    for (const c of [a, b]) {
      await http().post(`/api/hero-campaigns/${c.id}/publish`).set(as(admin));
    }
    const started = await http()
      .post('/api/hero-experiments')
      .set(as(admin))
      .send({ campaignAId: a.id, campaignBId: b.id, splitA: 60 });
    expect(started.status).toBe(201);
    const second = await http()
      .post('/api/hero-experiments')
      .set(as(admin))
      .send({ campaignAId: b.id, campaignBId: a.id });
    expect(second.status).toBe(409);

    const live = data(await http().get('/api/storefront/hero/HOME_HERO'));
    expect(live.campaign).toBeNull();
    expect(live.experiment).toMatchObject({
      splitA: 60,
      a: { id: a.id },
      b: { id: b.id },
    });

    const events = await http()
      .post('/api/storefront/hero-events')
      .send({
        events: [
          { campaignId: a.id, variant: 'A', event: 'IMPRESSION' },
          { campaignId: a.id, variant: 'A', event: 'IMPRESSION' },
          { campaignId: a.id, variant: 'A', event: 'CTA_CLICK' },
          { campaignId: b.id, variant: 'B', event: 'IMPRESSION' },
          {
            campaignId: '00000000-0000-4000-8000-000000000000',
            event: 'IMPRESSION',
          },
        ],
      });
    expect(data(events)).toEqual({ accepted: 4, ignored: 1 });
    await http()
      .post('/api/storefront/hero-events')
      .send({
        events: [{ campaignId: a.id, variant: 'A', event: 'IMPRESSION' }],
      });

    const list = data(await http().get('/api/hero-experiments').set(as(admin)));
    expect(list.items[0].a).toMatchObject({
      counts: {
        IMPRESSION: 3,
        CTA_CLICK: 1,
        HOTSPOT_CLICK: 0,
        COUPON_CLICK: 0,
      },
      clickRate: 33.3,
    });
    expect(list.items[0].b.counts.IMPRESSION).toBe(1);

    const stats = data(
      await http().get(`/api/hero-campaigns/${a.id}/stats`).set(as(admin)),
    );
    expect(stats.totals.IMPRESSION).toBe(3);
    expect(stats.days).toEqual([
      expect.objectContaining({
        variant: 'A',
        counts: expect.objectContaining({ CTA_CLICK: 1 }),
      }),
    ]);

    const campaigns = data(
      await http().get('/api/hero-campaigns').set(as(admin)),
    );
    expect(
      campaigns.items.map((c: { abVariant: string }) => c.abVariant).sort(),
    ).toEqual(['A', 'B']);

    const stopped = await http()
      .post(`/api/hero-experiments/${data(started).id}/stop`)
      .set(as(admin));
    expect(data(stopped).stoppedAt).toBeTruthy();
    expect(
      data(await http().get('/api/storefront/hero/HOME_HERO')).experiment,
    ).toBeNull();
  });

  it('opens a preview only with a valid link', async () => {
    const campaign = await create('Preview');
    const link = data(
      await http()
        .post(`/api/hero-campaigns/${campaign.id}/preview-link`)
        .set(as(admin)),
    );
    const ok = await http().get(link.path);
    expect(ok.status).toBe(200);
    expect(data(ok).id).toBe(campaign.id);
    const forged = await http().get(
      link.path.replace(/token=\w+/, 'token=abc'),
    );
    expect(forged.status).toBe(403);
  });

  it('keeps the studio from people without the hero permissions', async () => {
    const res = await http().get('/api/hero-campaigns').set(as(cashier));
    expect(res.status).toBe(403);
  });
});
