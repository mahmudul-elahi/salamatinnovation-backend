import { createHmac, randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { hash } from '@node-rs/bcrypt';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { RedisThrottlerStorage } from '../src/infrastructure/redis/redis-throttler.storage.js';
import { MetaError, MetaGraph } from '../src/modules/chat/meta-graph.client.js';
import { SettingsService } from '../src/modules/settings/settings.service.js';

// Requires the services from docker-compose.yml and a seeded database
// (`npm run db:seed`). Meta is faked: nothing leaves the machine.

const ADMIN = {
  email: 'admin@salamatinnovation.com',
  password: 'Admin@123456',
};
const CASHIER = {
  email: 'cashier@salamatinnovation.com',
  password: 'Cashier@123456',
};
const PASSWORD = 'Person@123456';
const WA_SECRET = 'wa-app-secret';
const FB_SECRET = 'fb-app-secret';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

describe('Chat inbox (e2e)', { timeout: 30_000 }, () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const tag = `e2e${randomBytes(3).toString('hex')}`;
  const phone = `88017${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
  const psid = `${tag}-psid`;
  const tokens: Record<string, string> = {};
  const ids: { roles: string[]; users: string[]; agent?: string } = {
    roles: [],
    users: [],
  };
  const sent: { channel: string; to: string; kind: string }[] = [];
  let counter = 0;

  const http = () => request(app.getHttpServer());
  const data = (res: request.Response) => res.body?.data;
  const as = (who: string) => ({ Authorization: `Bearer ${tokens[who]}` });

  const fakeMeta = {
    sendText: async (channel: string, to: string) => {
      sent.push({ channel, to, kind: 'text' });
      return `wamid.out.${tag}.${++counter}`;
    },
    sendMedia: async (channel: string, to: string) => {
      sent.push({ channel, to, kind: 'media' });
      return `wamid.out.${tag}.${++counter}`;
    },
    sendTemplate: async (to: string) => {
      sent.push({ channel: 'WHATSAPP', to, kind: 'template' });
      return `wamid.out.${tag}.${++counter}`;
    },
    markRead: async () => undefined,
    downloadWhatsAppMedia: async () => ({ buffer: PNG, mimeType: 'image/png' }),
    downloadLink: async () => PNG,
    profile: async () => {
      throw new MetaError('(#33) missing permissions', '33');
    },
    templates: async () => [
      {
        id: '1',
        name: `${tag}_order_update`,
        language: 'en_US',
        category: 'UTILITY',
        status: 'APPROVED',
        components: [
          { type: 'BODY', text: 'Hi {{1}}, order {{2}} is on its way.' },
        ],
      },
    ],
  };

  const post = (body: object, secret = WA_SECRET) => {
    const raw = JSON.stringify(body);
    return http()
      .post('/api/webhooks/meta')
      .set('Content-Type', 'application/json')
      .set(
        'X-Hub-Signature-256',
        `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`,
      )
      .send(raw);
  };
  const waText = (id: string, text: string) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              contacts: [{ wa_id: phone, profile: { name: 'Rahim' } }],
              messages: [
                {
                  from: phone,
                  id,
                  timestamp: `${Math.floor(Date.now() / 1000)}`,
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  });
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
  const conversation = () =>
    prisma.chatConversation.findUnique({
      where: { channel_externalId: { channel: 'WHATSAPP', externalId: phone } },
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
      .overrideProvider(MetaGraph)
      .useValue(fakeMeta)
      .compile();
    app = fixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const settings = app.get(SettingsService);
    const real = settings.get.bind(settings) as (
      ...args: unknown[]
    ) => Promise<object>;
    vi.spyOn(settings, 'get').mockImplementation((async (
      group: { name: string },
      ...rest: unknown[]
    ) => ({
      ...(await real(group, ...rest)),
      ...(group.name === 'chat' && {
        webhookVerifyToken: 'verify-me',
        whatsappAppSecret: WA_SECRET,
        messengerAppSecret: FB_SECRET,
      }),
    })) as never);

    const login = async (email: string, password: string) =>
      data(await http().post('/api/auth/login').send({ email, password }))
        .accessToken as string;
    tokens.admin = await login(ADMIN.email, ADMIN.password);
    tokens.cashier = await login(CASHIER.email, CASHIER.password);
    const passwordHash = await hash(PASSWORD);
    for (const who of ['agent', 'agent2']) {
      const role = await prisma.role.create({
        data: {
          name: `${tag} ${who}`,
          permissions: {
            create: ['chat:read', 'chat:reply'].map((name) => ({
              permission: { connect: { name } },
            })),
          },
        },
      });
      ids.roles.push(role.id);
      const user = await prisma.user.create({
        data: {
          email: `${tag}-${who}@example.com`,
          name: `${tag} ${who}`,
          password: passwordHash,
          roleId: role.id,
        },
      });
      ids.users.push(user.id);
      if (who === 'agent') ids.agent = user.id;
      tokens[who] = await login(user.email, PASSWORD);
    }
  });

  afterAll(async () => {
    await prisma.chatConversation.deleteMany({
      where: { externalId: { in: [phone, psid] } },
    });
    await prisma.chatLabel.deleteMany({ where: { name: { startsWith: tag } } });
    await prisma.chatTeam.deleteMany({ where: { name: { startsWith: tag } } });
    await prisma.whatsAppTemplate.deleteMany({
      where: { name: { startsWith: tag } },
    });
    await prisma.webhookEvent.deleteMany({
      where: { provider: 'meta', payload: { string_contains: tag } },
    });
    await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
    await prisma.role.deleteMany({ where: { id: { in: ids.roles } } });
    await app.close();
  });

  it('answers Meta’s webhook check only with the verify token', async () => {
    const ok = await http().get(
      '/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=4242',
    );
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('4242');
    const wrong = await http().get(
      '/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1',
    );
    expect(wrong.status).toBe(403);
  });

  it('refuses an unsigned or wrongly signed call', async () => {
    const res = await post(waText(`wamid.${tag}.x`, 'hi'), 'not-the-secret');
    expect(res.status).toBe(403);
  });

  it('stores an inbound WhatsApp message once', async () => {
    const body = waText(`wamid.${tag}.1`, `Hello ${tag}`);
    expect((await post(body)).status).toBe(200);
    expect((await post(body)).status).toBe(200);
    // The same message in a different call (Meta retries) counts once too.
    expect((await post({ ...body, extra: 1 })).status).toBe(200);
    // Created first, then the message is added with the unread count.
    const row = await until(async () => {
      const found = await conversation();
      return found?.unreadCount ? found : null;
    });
    expect(row).toMatchObject({
      profileName: 'Rahim',
      status: 'OPEN',
      unreadCount: 1,
    });
    await new Promise((r) => setTimeout(r, 500));
    expect(
      await prisma.chatMessage.count({ where: { conversationId: row.id } }),
    ).toBe(1);

    const list = data(
      await http()
        .get(`/api/chat/conversations?search=${phone.slice(-6)}`)
        .set(as('agent')),
    );
    expect(list.items[0]).toMatchObject({
      channel: 'WHATSAPP',
      lastMessagePreview: `Hello ${tag}`,
      canReply: true,
      assignedAgent: null,
    });
    expect(list.counts.unassigned).toBeGreaterThanOrEqual(1);
  });

  it('lets an agent reply only after claiming, and sends through Meta', async () => {
    const { id } = (await conversation())!;
    const before = await http()
      .post(`/api/chat/conversations/${id}/messages`)
      .set(as('agent'))
      .send({ body: 'Hi!' });
    expect(before.status).toBe(403);

    expect(
      (
        await http()
          .post(`/api/chat/conversations/${id}/claim`)
          .set(as('agent'))
      ).status,
    ).toBe(200);
    const taken = await http()
      .post(`/api/chat/conversations/${id}/claim`)
      .set(as('agent2'));
    expect(taken.status).toBe(409);
    const notYours = await http()
      .post(`/api/chat/conversations/${id}/messages`)
      .set(as('agent2'))
      .send({ body: 'Me too' });
    expect(notYours.status).toBe(403);

    const reply = await http()
      .post(`/api/chat/conversations/${id}/messages`)
      .set(as('agent'))
      .send({ body: 'Hi Rahim, how can we help?' });
    expect(reply.status).toBe(201);
    expect(data(reply)).toMatchObject({
      direction: 'OUTBOUND',
      status: 'QUEUED',
      sender: { id: ids.agent },
    });
    const message = await until(async () => {
      const row = await prisma.chatMessage.findUnique({
        where: { id: data(reply).id },
      });
      return row?.status === 'SENT' && row;
    });
    expect(message.externalId).toMatch(/^wamid\.out\./);
    expect(sent).toContainEqual({
      channel: 'WHATSAPP',
      to: phone,
      kind: 'text',
    });

    const after = data(
      await http().get(`/api/chat/conversations/${id}`).set(as('agent')),
    );
    expect(after).toMatchObject({
      unreadCount: 0,
      assignedAgent: { id: ids.agent },
    });
    expect(after.firstResponseAt).toBeTruthy();

    // Meta: delivered, then read (an older status arriving late is ignored).
    const statuses = (list: string[]) => ({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                statuses: list.map((status) => ({
                  id: message.externalId,
                  status,
                  timestamp: `${Math.floor(Date.now() / 1000)}`,
                })),
              },
            },
          ],
        },
      ],
    });
    await post(statuses(['read']));
    await post(statuses(['delivered']));
    await until(
      async () =>
        (await prisma.chatMessage.findUnique({ where: { id: message.id } }))
          ?.status === 'READ',
    );
    await new Promise((r) => setTimeout(r, 300));
    expect(
      (await prisma.chatMessage.findUnique({ where: { id: message.id } }))
        ?.status,
    ).toBe('READ');

    const log = data(
      await http()
        .get(`/api/chat/conversations/${id}/assignments`)
        .set(as('agent')),
    );
    expect(log.items.map((i: { action: string }) => i.action)).toEqual([
      'CLAIMED',
    ]);

    const page = data(
      await http()
        .get(`/api/chat/conversations/${id}/messages`)
        .set(as('agent')),
    );
    expect(page.items.map((m: { direction: string }) => m.direction)).toEqual([
      'INBOUND',
      'OUTBOUND',
    ]);
  });

  it('needs an approved template once the 24-hour window is closed', async () => {
    const { id } = (await conversation())!;
    await prisma.chatConversation.update({
      where: { id },
      data: {
        lastCustomerMessageAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
      },
    });
    const late = await http()
      .post(`/api/chat/conversations/${id}/messages`)
      .set(as('agent'))
      .send({ body: 'Still there?' });
    expect(late.status).toBe(422);

    const template = {
      type: 'TEMPLATE',
      templateName: `${tag}_order_update`,
      templateLanguage: 'en_US',
      templateParams: ['Rahim', 'SO-1'],
    };
    const unknown = await http()
      .post(`/api/chat/conversations/${id}/messages`)
      .set(as('agent'))
      .send(template);
    expect(unknown.status).toBe(404);
    expect(
      (await http().post('/api/chat/whatsapp-templates/sync').set(as('agent')))
        .status,
    ).toBe(403);
    const synced = await http()
      .post('/api/chat/whatsapp-templates/sync')
      .set(as('admin'));
    expect(data(synced).synced).toBe(1);
    const listed = data(
      await http().get('/api/chat/whatsapp-templates').set(as('agent')),
    );
    expect(
      listed.items.find(
        (t: { name: string }) => t.name === template.templateName,
      ),
    ).toMatchObject({ paramCount: 2 });

    const ok = await http()
      .post(`/api/chat/conversations/${id}/messages`)
      .set(as('agent'))
      .send(template);
    expect(ok.status).toBe(201);
    await until(async () => sent.some((s) => s.kind === 'template'));
  });

  it('keeps inbound media in the file store', async () => {
    await post({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  {
                    from: phone,
                    id: `wamid.${tag}.img`,
                    type: 'image',
                    image: { id: 'media-1', caption: 'This one' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const message = await until(async () => {
      const row = await prisma.chatMessage.findUnique({
        where: { externalId: `wamid.${tag}.img` },
      });
      return row?.fileId ? row : null;
    });
    expect(message).toMatchObject({
      type: 'IMAGE',
      body: 'This one',
      metaMediaId: null,
    });
    const file = await prisma.file.findUnique({
      where: { id: message.fileId! },
    });
    expect(file).toMatchObject({
      purpose: 'CHAT_ATTACHMENT',
      kind: 'IMAGE',
      isPublic: false,
    });
  });

  it('sends a file the agent uploaded', async () => {
    const { id } = (await conversation())!;
    const upload = await http()
      .post('/api/chat/attachments')
      .set(as('agent'))
      .attach('file', PNG, 'box.png');
    expect(upload.status).toBe(201);
    expect(data(upload)).toMatchObject({
      mimeType: 'image/png',
      name: 'box.png',
    });
    const res = await http()
      .post(`/api/chat/conversations/${id}/messages`)
      .set(as('agent'))
      .send({ type: 'IMAGE', fileId: data(upload).id, body: 'Here it is' });
    expect(res.status).toBe(201);
    expect(data(res).file).toMatchObject({ id: data(upload).id });
    await until(async () => sent.some((s) => s.kind === 'media'));
    const wrongKind = await http()
      .post(`/api/chat/conversations/${id}/messages`)
      .set(as('agent'))
      .send({ type: 'VIDEO', fileId: data(upload).id });
    expect(wrongKind.status).toBe(400);
  });

  it('names a Messenger customer when Meta refuses the profile', async () => {
    const res = await post(
      {
        object: 'page',
        entry: [
          {
            messaging: [
              {
                sender: { id: psid },
                timestamp: Date.now(),
                message: { mid: `m.${tag}.1`, text: 'Hi page' },
              },
            ],
          },
        ],
      },
      FB_SECRET,
    );
    expect(res.status).toBe(200);
    const row = await until(() =>
      prisma.chatConversation.findUnique({
        where: {
          channel_externalId: { channel: 'MESSENGER', externalId: psid },
        },
      }),
    );
    expect(row.profileName).toBe(`Messenger User #${psid.slice(-6)}`);
  });

  it('labels, prioritises, assigns teams, closes and reopens', async () => {
    const { id } = (await conversation())!;
    const label = data(
      await http()
        .post('/api/chat/labels')
        .set(as('agent'))
        .send({ name: `${tag} VIP`, color: '#FF0000' }),
    );
    expect(label.color).toBe('#ff0000');
    const labelled = await http()
      .put(`/api/chat/conversations/${id}/labels`)
      .set(as('agent'))
      .send({ labelIds: [label.id] });
    expect(data(labelled).labels).toEqual([label]);
    const urgent = await http()
      .patch(`/api/chat/conversations/${id}/priority`)
      .set(as('agent'))
      .send({ priority: 'HIGH' });
    expect(data(urgent).priority).toBe('HIGH');

    expect(
      (
        await http()
          .post('/api/chat/teams')
          .set(as('agent'))
          .send({ name: `${tag} Sales` })
      ).status,
    ).toBe(403);
    const team = data(
      await http()
        .post('/api/chat/teams')
        .set(as('admin'))
        .send({ name: `${tag} Sales`, memberIds: [ids.agent] }),
    );
    expect(team.members).toEqual([{ id: ids.agent, name: `${tag} agent` }]);
    const teamed = await http()
      .post(`/api/chat/conversations/${id}/assign-team`)
      .set(as('admin'))
      .send({ teamId: team.id });
    expect(data(teamed).assignedTeam).toEqual({ id: team.id, name: team.name });

    expect(
      data(
        await http()
          .post(`/api/chat/conversations/${id}/close`)
          .set(as('agent')),
      ).status,
    ).toBe('CLOSED');
    // A new customer message opens it again.
    await post(waText(`wamid.${tag}.2`, 'One more thing'));
    await until(async () => (await conversation())?.status === 'OPEN');

    const handed = await http()
      .post(`/api/chat/conversations/${id}/reassign`)
      .set(as('agent'))
      .send({ agentId: ids.users[1] });
    expect(data(handed).assignedAgent.id).toBe(ids.users[1]);
    const log = data(
      await http()
        .get(`/api/chat/conversations/${id}/assignments`)
        .set(as('agent')),
    );
    expect(log.items.map((i: { action: string }) => i.action)).toEqual([
      'REASSIGNED',
      'CLOSED',
      'TEAM_ASSIGNED',
      'CLAIMED',
    ]);
  });

  it('keeps the inbox from people without chat permissions', async () => {
    expect(
      (await http().get('/api/chat/conversations').set(as('cashier'))).status,
    ).toBe(403);
  });

  it('lists the people who may answer chats', async () => {
    const res = await http().get('/api/chat/agents').set(as('agent'));
    expect(res.status).toBe(200);
    const items = data(res).items as { id: string; isManager: boolean }[];
    expect(items.find((a) => a.id === ids.agent)).toMatchObject({
      name: `${tag} agent`,
      isManager: false,
      openConversations: expect.any(Number),
    });
    expect(
      (await http().get('/api/chat/agents').set(as('cashier'))).status,
    ).toBe(403);
  });
});
