import { randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/bcrypt';
import { AuditAction } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { AuditEntity } from '../src/modules/audit/audit.constants.js';
import { AuditService } from '../src/modules/audit/audit.service.js';
import { WebhookDispatcher } from '../src/modules/integrations/webhook-dispatcher.service.js';
import { InventoryLedger } from '../src/modules/inventory/ledger/inventory-ledger.service.js';
import { INVENTORY_SETTINGS } from '../src/modules/settings/definitions/inventory.settings.js';
import { SettingsService } from '../src/modules/settings/settings.service.js';
import { WebhookSender } from '../src/modules/integrations/webhook-sender.js';
import { verifyWebhookSignature } from '../src/modules/integrations/webhook-signature.js';
import { MAX_CONSECUTIVE_FAILURES } from '../src/modules/integrations/webhooks.queue.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Webhooks go to a fake sender: nothing leaves the
// machine.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const PASSWORD = 'Person@123456';

interface Sent {
  url: string;
  body: string;
  headers: Record<string, string>;
}

describe('Integrations (e2e)', { timeout: 30_000 }, () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let audit: AuditService;
  let dispatcher: WebhookDispatcher;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const tokens: Record<string, string> = {};
  const ids: { roles: string[]; users: string[]; endpoints: string[] } = {
    roles: [],
    users: [],
    endpoints: [],
  };
  const sent: Sent[] = [];

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  const okUrl = `https://ok-${tag}.example.com/hook`;
  const failUrl = `https://fail-${tag}.example.com/hook`;

  const fakeSender = {
    post: async (
      url: string,
      body: string,
      headers: Record<string, string>,
    ) => {
      sent.push({ url, body, headers });
      return {
        status: url === failUrl ? 500 : 200,
        body: url === failUrl ? 'boom' : 'ok',
        durationMs: 3,
      };
    },
  };
  const until = async <T>(
    read: () => Promise<T | null | undefined | false>,
  ): Promise<T> => {
    for (let i = 0; i < 100; i++) {
      const value = await read();
      if (value) return value;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Timed out waiting');
  };
  const contactChange = (entityId: string) => ({
    entityType: AuditEntity.Contact,
    entityId,
    entityLabel: `${tag} contact`,
    action: AuditAction.CREATED,
    after: { name: `${tag} contact` },
  });

  beforeAll(async () => {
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
      .overrideProvider(WebhookSender)
      .useValue(fakeSender)
      .compile();
    app = fixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    audit = app.get(AuditService);
    dispatcher = app.get(WebhookDispatcher);

    const login = async (email: string, password: string) =>
      data(await http().post('/api/auth/login').send({ email, password }))
        .accessToken as string;
    tokens.admin = await login(ADMIN.email, ADMIN.password);

    // Can manage keys, but holds nothing else to give.
    const role = await prisma.role.create({
      data: {
        name: `${tag} key maker`,
        permissions: {
          create: ['api_clients:manage', 'branches:access_all'].map((name) => ({
            permission: { connect: { name } },
          })),
        },
      },
    });
    ids.roles.push(role.id);
    const user = await prisma.user.create({
      data: {
        email: `${tag}-maker@example.com`,
        name: `${tag} maker`,
        password: await hash(PASSWORD),
        roleId: role.id,
      },
    });
    ids.users.push(user.id);
    tokens.maker = await login(user.email, PASSWORD);
  });

  afterAll(async () => {
    const clients = await prisma.apiClient.findMany({
      where: { name: { startsWith: tag } },
    });
    await prisma.apiClient.deleteMany({
      where: { id: { in: clients.map((c) => c.id) } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [...ids.users, ...clients.map((c) => c.userId)] } },
    });
    await prisma.role.deleteMany({
      where: { id: { in: [...ids.roles, ...clients.map((c) => c.roleId)] } },
    });
    await prisma.webhookEndpoint.deleteMany({
      where: { name: { startsWith: tag } },
    });
    await prisma.webhookOutbox.deleteMany({
      where: { data: { path: ['label'], string_contains: tag } },
    });
    await app.close();
  });

  // ------------------------------------------------------------ API keys

  describe('API clients', () => {
    let client: { id: string; clientId: string; clientSecret: string };

    it('shows the secret once, never in lists', async () => {
      const res = await http()
        .post('/api/api-clients')
        .set(as(tokens.admin))
        .send({ name: `${tag} erp`, permissions: ['webhooks:manage'] });
      expect(res.status).toBe(201);
      client = data(res);
      expect(client.clientId).toMatch(/^ck_[0-9a-f]{24}$/);
      expect(client.clientSecret).toMatch(/^sk_/);

      const list = await http().get('/api/api-clients').set(as(tokens.admin));
      expect(list.status).toBe(200);
      const text = JSON.stringify(list.body);
      expect(text).toContain(client.clientId);
      expect(text).not.toContain(client.clientSecret);
      expect(text).not.toContain('secretHash');
      const one = await http()
        .get(`/api/api-clients/${client.id}`)
        .set(as(tokens.admin));
      expect(JSON.stringify(one.body)).not.toContain(client.clientSecret);
    });

    it('cannot give a key permissions its maker lacks', async () => {
      const res = await http()
        .post('/api/api-clients')
        .set(as(tokens.maker))
        .send({ name: `${tag} sneaky`, permissions: ['sales:read'] });
      expect(res.status).toBe(403);
      const own = await http()
        .post('/api/api-clients')
        .set(as(tokens.maker))
        .send({ name: `${tag} fine`, permissions: ['branches:access_all'] });
      expect(own.status).toBe(201);
      // Nor change a key that can do more than they can.
      const edit = await http()
        .patch(`/api/api-clients/${client.id}`)
        .set(as(tokens.maker))
        .send({ name: `${tag} renamed` });
      expect(edit.status).toBe(403);
    });

    it('trades the key for a token that has only its permissions', async () => {
      const res = await http()
        .post('/api/auth/client-token')
        .send({ clientId: client.clientId, clientSecret: client.clientSecret });
      expect(res.status).toBe(200);
      const { accessToken, tokenType, expiresIn } = data(res);
      expect(tokenType).toBe('Bearer');
      expect(expiresIn).toBeGreaterThan(0);
      expect(
        (await http().get('/api/webhook-endpoints').set(as(accessToken)))
          .status,
      ).toBe(200);
      expect(
        (await http().get('/api/api-clients').set(as(accessToken))).status,
      ).toBe(403);
      tokens.client = accessToken;

      const wrong = await http()
        .post('/api/auth/client-token')
        .send({ clientId: client.clientId, clientSecret: 'sk_nope' });
      expect(wrong.status).toBe(401);
    });

    it('is not a person: no password sign-in, not in /users or /roles', async () => {
      const login = await http()
        .post('/api/auth/login')
        .send({
          email: `${client.clientId}@api-clients.invalid`,
          password: 'x',
        });
      expect(login.status).toBe(401);
      const users = await http()
        .get(`/api/users?search=${tag}&limit=100`)
        .set(as(tokens.admin));
      expect(JSON.stringify(users.body)).not.toContain(client.clientId);
      const roles = await http().get('/api/roles').set(as(tokens.admin));
      expect(JSON.stringify(roles.body)).not.toContain(client.clientId);
    });

    it('a sandbox key reads, and changes nothing', async () => {
      const made = await http()
        .post('/api/api-clients')
        .set(as(tokens.admin))
        .send({
          name: `${tag} sandbox`,
          permissions: ['webhooks:manage'],
          environment: 'SANDBOX',
        });
      expect(data(made)).toMatchObject({ environment: 'SANDBOX' });
      const { clientId, clientSecret } = data(made);
      const { accessToken } = data(
        await http()
          .post('/api/auth/client-token')
          .send({ clientId, clientSecret }),
      );
      expect(
        (await http().get('/api/webhook-endpoints').set(as(accessToken)))
          .status,
      ).toBe(200);
      const write = await http()
        .post('/api/webhook-endpoints')
        .set(as(accessToken))
        .send({ name: `${tag} no`, url: okUrl, events: ['*'] });
      expect(write.status).toBe(403);
      expect(write.body.code).toBe('SANDBOX_READ_ONLY');

      // Fixed once made.
      const change = await http()
        .patch(`/api/api-clients/${data(made).id}`)
        .set(as(tokens.admin))
        .send({ environment: 'PRODUCTION' });
      expect(change.status).toBe(400);
      const list = await http().get('/api/api-clients').set(as(tokens.admin));
      expect(
        data(list).items.find((c: { id: string }) => c.id === client.id)
          .environment,
      ).toBe('PRODUCTION');
    });

    it('rotating ends the old secret and its tokens', async () => {
      const res = await http()
        .post(`/api/api-clients/${client.id}/rotate`)
        .set(as(tokens.admin));
      expect(res.status).toBe(200);
      const fresh = data(res).clientSecret as string;
      expect(fresh).not.toBe(client.clientSecret);
      expect(
        (await http().get('/api/webhook-endpoints').set(as(tokens.client)))
          .status,
      ).toBe(401);
      expect(
        (
          await http().post('/api/auth/client-token').send({
            clientId: client.clientId,
            clientSecret: client.clientSecret,
          })
        ).status,
      ).toBe(401);
      const again = await http()
        .post('/api/auth/client-token')
        .send({ clientId: client.clientId, clientSecret: fresh });
      expect(again.status).toBe(200);
      client.clientSecret = fresh;
      tokens.client = data(again).accessToken;
    });

    it('revoking ends it for good', async () => {
      const res = await http()
        .post(`/api/api-clients/${client.id}/revoke`)
        .set(as(tokens.admin));
      expect(res.status).toBe(200);
      expect(data(res).status).toBe('REVOKED');
      expect(
        (await http().get('/api/webhook-endpoints').set(as(tokens.client)))
          .status,
      ).toBe(401);
      expect(
        (
          await http().post('/api/auth/client-token').send({
            clientId: client.clientId,
            clientSecret: client.clientSecret,
          })
        ).status,
      ).toBe(401);
    });
  });

  // ------------------------------------------------------------ webhooks

  describe('webhooks', () => {
    let endpoint: { id: string; secret: string };

    it('refuses http and private addresses', async () => {
      for (const url of [
        'http://example.com/hook',
        'https://127.0.0.1/hook',
        'https://10.0.0.5/hook',
      ]) {
        const res = await http()
          .post('/api/webhook-endpoints')
          .set(as(tokens.admin))
          .send({ name: `${tag} bad`, url, events: ['contact.created'] });
        expect(res.status).toBe(400);
      }
      const unknown = await http()
        .post('/api/webhook-endpoints')
        .set(as(tokens.admin))
        .send({ name: `${tag} bad`, url: okUrl, events: ['nope.happened'] });
      expect(unknown.status).toBe(400);
    });

    it('adds an endpoint and shows its secret once', async () => {
      const res = await http()
        .post('/api/webhook-endpoints')
        .set(as(tokens.admin))
        .send({ name: `${tag} ok`, url: okUrl, events: ['contact.created'] });
      expect(res.status).toBe(201);
      endpoint = data(res);
      ids.endpoints.push(endpoint.id);
      expect(endpoint.secret).toMatch(/^whsec_/);
      const list = await http()
        .get('/api/webhook-endpoints')
        .set(as(tokens.admin));
      expect(JSON.stringify(list.body)).not.toContain(endpoint.secret);
    });

    it('signs a test ping with the secret it showed', async () => {
      const res = await http()
        .post(`/api/webhook-endpoints/${endpoint.id}/test`)
        .set(as(tokens.admin));
      expect(res.status).toBe(200);
      expect(data(res).ok).toBe(true);
      const ping = sent.findLast((s) => s.url === okUrl)!;
      expect(JSON.parse(ping.body).event).toBe('ping');
      expect(
        verifyWebhookSignature(
          endpoint.secret,
          ping.headers['x-webhook-signature'],
          ping.body,
        ),
      ).toBe(true);
    });

    it('sends a committed change, signed', async () => {
      const contactId = randomUUID();
      await prisma.$transaction((tx) =>
        audit.record(contactChange(contactId), tx),
      );
      await dispatcher.dispatch();
      const delivery = await until(() =>
        prisma.webhookDelivery.findFirst({
          where: {
            endpointId: endpoint.id,
            status: 'SUCCEEDED',
            payload: { path: ['data', 'id'], equals: contactId },
          },
        }),
      );
      expect(delivery.event).toBe('contact.created');
      const call = sent.find((s) => s.body.includes(contactId))!;
      expect(call.headers['x-webhook-event']).toBe('contact.created');
      expect(call.headers['x-webhook-delivery']).toBe(delivery.id);
      expect(
        verifyWebhookSignature(
          endpoint.secret,
          call.headers['x-webhook-signature'],
          call.body,
        ),
      ).toBe(true);
      const body = JSON.parse(call.body);
      expect(body).toMatchObject({
        event: 'contact.created',
        data: { id: contactId },
      });
    });

    it('sends nothing for a change that was rolled back', async () => {
      const contactId = randomUUID();
      await expect(
        prisma.$transaction(async (tx) => {
          await audit.record(contactChange(contactId), tx);
          throw new Error('rolled back');
        }),
      ).rejects.toThrow('rolled back');
      await dispatcher.dispatch();
      expect(
        await prisma.webhookOutbox.count({
          where: { data: { path: ['id'], equals: contactId } },
        }),
      ).toBe(0);
      expect(sent.some((s) => s.body.includes(contactId))).toBe(false);
    });

    it('says when stock falls to the low count, once', async () => {
      const made = await http()
        .post('/api/webhook-endpoints')
        .set(as(tokens.admin))
        .send({
          name: `${tag} stock`,
          url: okUrl,
          events: ['inventory.low_stock', 'closing.reconciled'],
        });
      ids.endpoints.push(data(made).id);
      const { lowStockThreshold: low } = await app
        .get(SettingsService)
        .get(INVENTORY_SETTINGS);
      const variant = await prisma.productVariant.findFirstOrThrow({
        where: { product: { tracking: 'NONE' } },
      });
      const branch = await prisma.branch.findFirstOrThrow();
      const undo = new Error('undo');
      const work = prisma.$transaction(async (tx) => {
        const level = await tx.stockLevel.findUnique({
          where: {
            branchId_variantId: { branchId: branch.id, variantId: variant.id },
          },
        });
        const post = async (kind: 'in' | 'out', quantity: number) => {
          const line = {
            branchId: branch.id,
            variantId: variant.id,
            quantity,
          };
          await app
            .get(InventoryLedger)
            .post(tx, { type: 'TEST', id: tag, userId: null }, [
              kind === 'in'
                ? { ...line, kind, reason: 'FOUND', unitCost: null }
                : { ...line, kind, reason: 'DAMAGE' },
            ]);
          return tx.webhookOutbox.findMany({
            where: { event: 'inventory.low_stock' },
          });
        };
        const have = level?.quantity ?? 0;
        expect(await post('in', low + 5)).toHaveLength(0);
        // Down to one above the count, then onto it, then below.
        expect(await post('out', have + 4)).toHaveLength(0);
        expect(await post('out', 1)).toMatchObject([
          {
            data: {
              branchId: branch.id,
              variantIds: [variant.id],
              threshold: low,
            },
          },
        ]);
        expect(await post('out', 1)).toHaveLength(1);
        throw undo;
      });
      await expect(work).rejects.toBe(undo);
    });

    it('stops a failing endpoint at the limit, and resumes it', async () => {
      const res = await http()
        .post('/api/webhook-endpoints')
        .set(as(tokens.admin))
        .send({ name: `${tag} fail`, url: failUrl, events: ['*'] });
      const failing = data(res) as { id: string };
      ids.endpoints.push(failing.id);
      await prisma.webhookEndpoint.update({
        where: { id: failing.id },
        data: { failureCount: MAX_CONSECUTIVE_FAILURES - 1 },
      });
      const delivery = await prisma.webhookDelivery.create({
        data: {
          endpointId: failing.id,
          event: 'contact.created',
          payload: { id: randomUUID(), event: 'contact.created', data: {} },
        },
      });
      await expect(dispatcher.deliver(delivery.id)).rejects.toThrow('500');
      await dispatcher.giveUp(delivery.id);

      const stopped = await http()
        .get(`/api/webhook-endpoints/${failing.id}`)
        .set(as(tokens.admin));
      expect(data(stopped)).toMatchObject({
        status: 'FAILING',
        failureCount: MAX_CONSECUTIVE_FAILURES,
      });
      const log = await http()
        .get(`/api/webhook-endpoints/${failing.id}/deliveries`)
        .set(as(tokens.admin));
      expect(data(log).items[0]).toMatchObject({
        status: 'FAILED',
        responseStatus: 500,
        attempts: 1,
      });
      // Not sent to while stopped.
      const redeliver = await http()
        .post(
          `/api/webhook-endpoints/${failing.id}/deliveries/${delivery.id}/redeliver`,
        )
        .set(as(tokens.admin));
      expect(redeliver.status).toBe(400);

      const resumed = await http()
        .post(`/api/webhook-endpoints/${failing.id}/resume`)
        .set(as(tokens.admin));
      expect(data(resumed)).toMatchObject({
        status: 'ACTIVE',
        failureCount: 0,
      });
    });
  });

  it('lists the integrations with their status', async () => {
    const res = await http().get('/api/integrations').set(as(tokens.admin));
    expect(res.status).toBe(200);
    const keys = data(res).items.map((i: { key: string }) => i.key);
    expect(keys).toEqual(
      expect.arrayContaining(['whatsapp', 'pathao', 'bkash', 'sms', 'email']),
    );
    for (const item of data(res).items) {
      expect(['CONNECTED', 'WARNING', 'DISCONNECTED']).toContain(item.status);
    }
  });
});
