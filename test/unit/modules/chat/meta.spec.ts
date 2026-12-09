import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  inSessionWindow,
  isSignedByMeta,
  messagePreview,
  normalizePhone,
  parseMetaPayload,
} from '../../../../src/modules/chat/meta.js';

const whatsApp = (value: object) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ value }] }],
});

describe('isSignedByMeta', () => {
  const body = Buffer.from('{"object":"page"}');
  const sign = (secret: string) =>
    `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

  it('accepts a signature from any configured app secret', () => {
    expect(isSignedByMeta(body, sign('b'), [null, 'a', 'b'])).toBe(true);
  });

  it('refuses a wrong, missing or malformed signature', () => {
    expect(isSignedByMeta(body, sign('x'), ['a'])).toBe(false);
    expect(isSignedByMeta(body, undefined, ['a'])).toBe(false);
    expect(isSignedByMeta(body, 'sha1=abc', ['a'])).toBe(false);
    expect(isSignedByMeta(body, sign('a'), [null, undefined])).toBe(false);
  });
});

describe('parseMetaPayload: WhatsApp', () => {
  it('reads a text message with the sender’s name', () => {
    const [event] = parseMetaPayload(
      whatsApp({
        contacts: [{ wa_id: '8801711000000', profile: { name: 'Rahim' } }],
        messages: [
          {
            from: '+880 1711-000000',
            id: 'wamid.1',
            timestamp: '1765300000',
            type: 'text',
            text: { body: 'Hello' },
          },
        ],
      }),
    );
    expect(event).toEqual({
      kind: 'message',
      channel: 'WHATSAPP',
      from: '8801711000000',
      profileName: 'Rahim',
      message: {
        externalId: 'wamid.1',
        type: 'TEXT',
        body: 'Hello',
        metaMediaId: null,
        mediaUrl: null,
        fileName: null,
      },
      at: new Date(1765300000 * 1000),
    });
  });

  it('reads media, buttons and locations', () => {
    const events = parseMetaPayload(
      whatsApp({
        messages: [
          {
            from: '1',
            id: 'a',
            type: 'image',
            image: { id: 'm1', caption: 'Box' },
          },
          { from: '1', id: 'b', type: 'audio', audio: { id: 'm2' } },
          {
            from: '1',
            id: 'c',
            type: 'interactive',
            interactive: { button_reply: { title: 'Yes' } },
          },
          {
            from: '1',
            id: 'd',
            type: 'location',
            location: { latitude: 23.8, longitude: 90.4, name: 'Shop' },
          },
          { from: '1', id: 'e', type: 'unknown_thing' },
        ],
      }),
    );
    expect(
      events.map((e) =>
        e.kind === 'message'
          ? [e.message.type, e.message.body, e.message.metaMediaId]
          : null,
      ),
    ).toEqual([
      ['IMAGE', 'Box', 'm1'],
      ['AUDIO', null, 'm2'],
      ['INTERACTIVE', 'Yes', null],
      ['LOCATION', 'Shop (23.8,90.4)', null],
      ['UNSUPPORTED', null, null],
    ]);
  });

  it('reads delivery statuses and failures', () => {
    const events = parseMetaPayload(
      whatsApp({
        statuses: [
          { id: 'wamid.9', status: 'read', timestamp: '1765300100' },
          {
            id: 'wamid.8',
            status: 'failed',
            errors: [{ code: 131047, title: 'Re-engagement message' }],
          },
          { id: 'wamid.7', status: 'something_else' },
        ],
      }),
    );
    expect(events).toMatchObject([
      { kind: 'status', messageId: 'wamid.9', status: 'READ' },
      {
        kind: 'status',
        messageId: 'wamid.8',
        status: 'FAILED',
        errorCode: '131047',
        errorMessage: 'Re-engagement message',
      },
    ]);
    expect(events).toHaveLength(2);
  });
});

describe('parseMetaPayload: Messenger and Instagram', () => {
  it('reads text and attachments, and skips echoes of our replies', () => {
    const events = parseMetaPayload({
      object: 'instagram',
      entry: [
        {
          messaging: [
            {
              sender: { id: 'u1' },
              timestamp: 1765300000000,
              message: { mid: 'm.1', text: 'Price?' },
            },
            {
              sender: { id: 'u1' },
              message: {
                mid: 'm.2',
                attachments: [
                  { type: 'image', payload: { url: 'https://cdn/x.jpg' } },
                ],
              },
            },
            {
              sender: { id: 'page' },
              message: { mid: 'm.3', text: 'Our reply', is_echo: true },
            },
          ],
        },
      ],
    });
    expect(events).toMatchObject([
      {
        channel: 'INSTAGRAM',
        from: 'u1',
        message: { type: 'TEXT', body: 'Price?' },
        at: new Date(1765300000000),
      },
      { message: { type: 'IMAGE', mediaUrl: 'https://cdn/x.jpg' } },
    ]);
    expect(events).toHaveLength(2);
  });

  it('reads Messenger deliveries', () => {
    expect(
      parseMetaPayload({
        object: 'page',
        entry: [
          {
            messaging: [{ sender: { id: 'u1' }, delivery: { mids: ['m.5'] } }],
          },
        ],
      }),
    ).toMatchObject([
      {
        kind: 'status',
        channel: 'MESSENGER',
        messageId: 'm.5',
        status: 'DELIVERED',
      },
    ]);
  });

  it('ignores other objects', () => {
    expect(parseMetaPayload({ object: 'user' })).toEqual([]);
    expect(parseMetaPayload(null)).toEqual([]);
  });
});

describe('helpers', () => {
  it('keeps digits of a phone number', () => {
    expect(normalizePhone('+880 1711-000000')).toBe('8801711000000');
  });

  it('allows free replies for 24 hours after the customer wrote', () => {
    const now = new Date('2026-12-10T12:00:00Z');
    expect(
      inSessionWindow(
        { lastCustomerMessageAt: new Date('2026-12-09T12:00:01Z') },
        now,
      ),
    ).toBe(true);
    expect(
      inSessionWindow(
        { lastCustomerMessageAt: new Date('2026-12-09T12:00:00Z') },
        now,
      ),
    ).toBe(false);
    expect(inSessionWindow({ lastCustomerMessageAt: null }, now)).toBe(false);
  });

  it('previews messages for the inbox', () => {
    expect(messagePreview({ type: 'AUDIO', body: null })).toBe(
      '🎤 Voice message',
    );
    expect(
      messagePreview({
        type: 'TEMPLATE',
        body: null,
        templateName: 'order_update',
      }),
    ).toBe('Template: order_update');
    expect(messagePreview({ type: 'TEXT', body: 'Hi' })).toBe('Hi');
  });
});
