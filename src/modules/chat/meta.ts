// What Meta sends to the one webhook of the chat inbox, read into plain
// events. Pure: no database, no network (Laravel MetaWebhookController and
// ChatService).
import {
  ChatChannel,
  ChatMessageStatus,
  ChatMessageType,
  type ChatConversation,
} from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';

/** Free replies are allowed this long after the customer's last message. */
export const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface InboundMessage {
  kind: 'message';
  channel: ChatChannel;
  /** The customer: WhatsApp number (digits) or Messenger / Instagram id. */
  from: string;
  profileName: string | null;
  message: {
    externalId: string | null;
    type: ChatMessageType;
    body: string | null;
    /** WhatsApp: the media to download. */
    metaMediaId: string | null;
    /** Messenger / Instagram: a direct (expiring) link. */
    mediaUrl: string | null;
    fileName: string | null;
  };
  at: Date;
}

export interface StatusUpdate {
  kind: 'status';
  channel: ChatChannel;
  messageId: string;
  status: ChatMessageStatus;
  errorCode: string | null;
  errorMessage: string | null;
  at: Date;
}

export type MetaEvent = InboundMessage | StatusUpdate;

/**
 * True when `X-Hub-Signature-256` is the HMAC of the raw body with one of the
 * app secrets (each channel may be its own Meta app).
 */
export function isSignedByMeta(
  rawBody: Buffer,
  header: string | undefined,
  secrets: readonly (string | null | undefined)[],
): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const given = Buffer.from(header.slice('sha256='.length), 'hex');
  return secrets.some((secret) => {
    if (!secret) return false;
    const wanted = createHmac('sha256', secret).update(rawBody).digest();
    return given.length === wanted.length && timingSafeEqual(given, wanted);
  });
}

/** WhatsApp numbers are kept as digits only. */
export function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '');
}

/** Whether an agent may send free text (not a template) now. */
export function inSessionWindow(
  conversation: Pick<ChatConversation, 'lastCustomerMessageAt'>,
  now: Date = new Date(),
): boolean {
  const last = conversation.lastCustomerMessageAt;
  return !!last && now.getTime() - last.getTime() < SESSION_WINDOW_MS;
}

/** Every message and status update in one webhook call. */
export function parseMetaPayload(payload: unknown): MetaEvent[] {
  const body = obj(payload);
  switch (body.object) {
    case 'whatsapp_business_account':
      return parseWhatsApp(body);
    case 'page':
      return parseMessaging(body, ChatChannel.MESSENGER);
    case 'instagram':
      return parseMessaging(body, ChatChannel.INSTAGRAM);
    default:
      return [];
  }
}

function parseWhatsApp(body: Rec): MetaEvent[] {
  const events: MetaEvent[] = [];
  for (const entry of arr(body.entry)) {
    for (const change of arr(obj(entry).changes)) {
      const value = obj(obj(change).value);
      const contacts = arr(value.contacts).map(obj);
      for (const raw of arr(value.messages)) {
        const m = obj(raw);
        const from = str(m.from);
        if (!from) continue;
        const phone = normalizePhone(from);
        const contact = contacts.find(
          (c) => normalizePhone(str(c.wa_id) ?? '') === phone,
        );
        events.push({
          kind: 'message',
          channel: ChatChannel.WHATSAPP,
          from: phone,
          profileName: str(obj(contact?.profile).name),
          message: whatsAppMessage(m),
          at: unixSeconds(m.timestamp),
        });
      }
      for (const raw of arr(value.statuses)) {
        const s = obj(raw);
        const id = str(s.id);
        const status = WHATSAPP_STATUS[str(s.status) ?? ''];
        if (!id || !status) continue;
        const error = obj(arr(s.errors)[0]);
        events.push({
          kind: 'status',
          channel: ChatChannel.WHATSAPP,
          messageId: id,
          status,
          errorCode: codeText(error.code),
          errorMessage: str(error.message) ?? str(error.title),
          at: unixSeconds(s.timestamp),
        });
      }
    }
  }
  return events;
}

const WHATSAPP_STATUS: Record<string, ChatMessageStatus> = {
  sent: ChatMessageStatus.SENT,
  delivered: ChatMessageStatus.DELIVERED,
  read: ChatMessageStatus.READ,
  failed: ChatMessageStatus.FAILED,
};

const MEDIA: Record<string, ChatMessageType> = {
  image: ChatMessageType.IMAGE,
  video: ChatMessageType.VIDEO,
  audio: ChatMessageType.AUDIO,
  voice: ChatMessageType.AUDIO,
  document: ChatMessageType.DOCUMENT,
  file: ChatMessageType.DOCUMENT,
  sticker: ChatMessageType.STICKER,
};

function whatsAppMessage(m: Rec): InboundMessage['message'] {
  const type = str(m.type) ?? 'unsupported';
  const base = {
    externalId: str(m.id),
    body: null as string | null,
    metaMediaId: null as string | null,
    mediaUrl: null,
    fileName: null as string | null,
  };
  if (type === 'text') {
    return { ...base, type: ChatMessageType.TEXT, body: str(obj(m.text).body) };
  }
  if (type in MEDIA) {
    const media = obj(m[type]);
    return {
      ...base,
      type: MEDIA[type]!,
      body: str(media.caption),
      metaMediaId: str(media.id),
      fileName: str(media.filename),
    };
  }
  if (type === 'button') {
    return {
      ...base,
      type: ChatMessageType.INTERACTIVE,
      body: str(obj(m.button).text),
    };
  }
  if (type === 'interactive') {
    const i = obj(m.interactive);
    const reply = obj(i.button_reply ?? i.list_reply);
    return {
      ...base,
      type: ChatMessageType.INTERACTIVE,
      body: str(reply.title),
    };
  }
  if (type === 'location') {
    const l = obj(m.location);
    const place = [str(l.name), str(l.address)].filter(Boolean).join(', ');
    const point = `${String(l.latitude)},${String(l.longitude)}`;
    return {
      ...base,
      type: ChatMessageType.LOCATION,
      body: place ? `${place} (${point})` : point,
    };
  }
  if (type === 'contacts') {
    const names = arr(m.contacts)
      .map((c) => str(obj(obj(c).name).formatted_name))
      .filter(Boolean);
    return {
      ...base,
      type: ChatMessageType.CONTACTS,
      body: names.join(', ') || null,
    };
  }
  if (type === 'reaction') {
    return {
      ...base,
      type: ChatMessageType.REACTION,
      body: str(obj(m.reaction).emoji),
    };
  }
  return { ...base, type: ChatMessageType.UNSUPPORTED };
}

/** Messenger and Instagram share the Send/Receive API's shape. */
function parseMessaging(body: Rec, channel: ChatChannel): MetaEvent[] {
  const events: MetaEvent[] = [];
  for (const entry of arr(body.entry)) {
    for (const raw of arr(obj(entry).messaging)) {
      const event = obj(raw);
      const sender = str(obj(event.sender).id);
      const at = new Date(
        typeof event.timestamp === 'number' ? event.timestamp : Date.now(),
      );
      const delivered = arr(obj(event.delivery).mids);
      for (const mid of delivered) {
        if (typeof mid !== 'string') continue;
        events.push({
          kind: 'status',
          channel,
          messageId: mid,
          status: ChatMessageStatus.DELIVERED,
          errorCode: null,
          errorMessage: null,
          at,
        });
      }
      const m = event.message === undefined ? null : obj(event.message);
      // An echo is our own reply coming back.
      if (!sender || !m || m.is_echo === true) continue;
      const attachment = obj(arr(m.attachments)[0]);
      const attachmentType = str(attachment.type);
      events.push({
        kind: 'message',
        channel,
        from: sender,
        profileName: null,
        message: attachmentType
          ? {
              externalId: str(m.mid),
              type: MEDIA[attachmentType] ?? ChatMessageType.UNSUPPORTED,
              body: str(m.text),
              metaMediaId: null,
              mediaUrl: str(obj(attachment.payload).url),
              fileName: null,
            }
          : {
              externalId: str(m.mid),
              type: ChatMessageType.TEXT,
              body: str(m.text),
              metaMediaId: null,
              mediaUrl: null,
              fileName: null,
            },
        at,
      });
    }
  }
  return events;
}

/** What the inbox list shows of a message. */
export function messagePreview(message: {
  type: ChatMessageType;
  body: string | null;
  templateName?: string | null;
}): string {
  if (message.body) return message.body.slice(0, 255);
  if (message.type === ChatMessageType.TEMPLATE && message.templateName) {
    return `Template: ${message.templateName}`.slice(0, 255);
  }
  return PREVIEW[message.type];
}

const PREVIEW: Record<ChatMessageType, string> = {
  TEXT: '',
  IMAGE: '📷 Photo',
  VIDEO: '🎥 Video',
  AUDIO: '🎤 Voice message',
  DOCUMENT: '📄 Document',
  STICKER: 'Sticker',
  TEMPLATE: 'Template',
  LOCATION: '📍 Location',
  CONTACTS: '👤 Contact',
  INTERACTIVE: 'Reply',
  REACTION: 'Reaction',
  UNSUPPORTED: 'Message not supported',
};

// ----------------------------------------------------------------- helpers

type Rec = Record<string, unknown>;

function obj(value: unknown): Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Rec)
    : {};
}

function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function codeText(value: unknown): string | null {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : null;
}

function unixSeconds(value: unknown): Date {
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0
    ? new Date(seconds * 1000)
    : new Date();
}
