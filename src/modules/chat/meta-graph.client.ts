import { Injectable } from '@nestjs/common';
import { ChatChannel } from '@prisma/client';
import {
  CHAT_SETTINGS,
  type ChatSettings,
} from '../settings/definitions/chat.settings.js';
import { SettingsService } from '../settings/settings.service.js';

const BASE_URL = 'https://graph.facebook.com';
const TIMEOUT = 20_000;
const DOWNLOAD_TIMEOUT = 60_000;

/** A refusal from Meta, or a channel that is not set up. */
export class MetaError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
    /** Worth trying again (network, rate limit, Meta down). */
    readonly retryable = false,
  ) {
    super(message);
  }
}

export type OutboundMedia = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'DOCUMENT';

export interface MetaTemplate {
  id: string | null;
  name: string;
  language: string;
  category: string | null;
  status: string;
  components: unknown[];
}

/**
 * Meta's Graph API for the three channels (Laravel WhatsAppCloudApiService,
 * MessengerApiService, InstagramApiService). Accounts come from the chat
 * settings, read on every call so a change applies at once.
 */
@Injectable()
export class MetaGraph {
  constructor(private readonly settings: SettingsService) {}

  /** Sends text; returns Meta's message id. */
  async sendText(
    channel: ChatChannel,
    to: string,
    text: string,
  ): Promise<string> {
    if (channel === ChatChannel.WHATSAPP) {
      return this.whatsApp({
        to,
        type: 'text',
        text: { preview_url: false, body: text },
      });
    }
    return this.messaging(channel, to, { text });
  }

  /** Sends a file by its link; returns Meta's message id. */
  async sendMedia(
    channel: ChatChannel,
    to: string,
    type: OutboundMedia,
    link: string,
    caption: string | null,
    fileName: string | null,
  ): Promise<string> {
    if (channel === ChatChannel.WHATSAPP) {
      const kind = type.toLowerCase();
      return this.whatsApp({
        to,
        type: kind,
        [kind]: {
          link,
          ...(caption && type !== 'AUDIO' && { caption }),
          ...(fileName && type === 'DOCUMENT' && { filename: fileName }),
        },
      });
    }
    return this.messaging(channel, to, {
      attachment: {
        type: type === 'DOCUMENT' ? 'file' : type.toLowerCase(),
        payload: { url: link, is_reusable: true },
      },
    });
  }

  /** A WhatsApp template (allowed outside the 24-hour window). */
  async sendTemplate(
    to: string,
    name: string,
    language: string,
    params: string[],
  ): Promise<string> {
    return this.whatsApp({
      to,
      type: 'template',
      template: {
        name,
        language: { code: language },
        ...(params.length && {
          components: [
            {
              type: 'body',
              parameters: params.map((text) => ({ type: 'text', text })),
            },
          ],
        }),
      },
    });
  }

  /** Shows the customer's message as read (blue ticks). */
  async markRead(waMessageId: string): Promise<void> {
    const s = await this.account(ChatChannel.WHATSAPP);
    await this.call(
      s,
      s.whatsappAccessToken!,
      'POST',
      `/${s.whatsappPhoneNumberId}/messages`,
      {
        messaging_product: 'whatsapp',
        status: 'read',
        message_id: waMessageId,
      },
    );
  }

  /** Downloads a WhatsApp media file by its id. */
  async downloadWhatsAppMedia(
    mediaId: string,
  ): Promise<{ buffer: Buffer; mimeType: string | null }> {
    const s = await this.account(ChatChannel.WHATSAPP);
    const info = await this.call(
      s,
      s.whatsappAccessToken!,
      'GET',
      `/${mediaId}`,
    );
    const url = typeof info.url === 'string' ? info.url : null;
    if (!url) throw new MetaError('Meta gave no link for the media.');
    return {
      buffer: await this.download(url, s.whatsappAccessToken!),
      mimeType: typeof info.mime_type === 'string' ? info.mime_type : null,
    };
  }

  /** Downloads a Messenger / Instagram attachment by its link. */
  async downloadLink(url: string): Promise<Buffer> {
    return this.download(url, null);
  }

  /** The customer's name and picture (often refused since 2022). */
  async profile(
    channel: ChatChannel,
    id: string,
  ): Promise<{ name: string | null; pictureUrl: string | null }> {
    const s = await this.account(channel);
    const fields =
      channel === ChatChannel.INSTAGRAM
        ? 'name,username,profile_pic'
        : 'first_name,last_name,profile_pic';
    const p = await this.call(
      s,
      this.token(channel, s)!,
      'GET',
      `/${id}?fields=${fields}`,
    );
    const name =
      channel === ChatChannel.INSTAGRAM
        ? (text(p.name) ?? text(p.username))
        : [text(p.first_name), text(p.last_name)].filter(Boolean).join(' ') ||
          null;
    return { name, pictureUrl: text(p.profile_pic) };
  }

  /** Every message template of the WhatsApp business account. */
  async templates(): Promise<MetaTemplate[]> {
    const s = await this.account(ChatChannel.WHATSAPP);
    if (!s.whatsappBusinessAccountId) {
      throw new MetaError(
        'Set the WhatsApp Business Account ID in the chat settings.',
      );
    }
    const found: MetaTemplate[] = [];
    let path: string | null =
      `/${s.whatsappBusinessAccountId}/message_templates?limit=100`;
    while (path) {
      const page = await this.call(s, s.whatsappAccessToken!, 'GET', path);
      for (const raw of Array.isArray(page.data) ? page.data : []) {
        const t = raw as Record<string, unknown>;
        if (!text(t.name) || !text(t.language)) continue;
        found.push({
          id: text(t.id),
          name: t.name as string,
          language: t.language as string,
          category: text(t.category),
          status: text(t.status) ?? 'UNKNOWN',
          components: Array.isArray(t.components) ? t.components : [],
        });
      }
      const next = text(
        (page.paging as Record<string, unknown> | undefined)?.next,
      );
      path = next
        ? next.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+/, '')
        : null;
    }
    return found;
  }

  // ----------------------------------------------------------------- helpers

  private async whatsApp(message: Record<string, unknown>): Promise<string> {
    const s = await this.account(ChatChannel.WHATSAPP);
    const res = await this.call(
      s,
      s.whatsappAccessToken!,
      'POST',
      `/${s.whatsappPhoneNumberId}/messages`,
      {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...message,
      },
    );
    const id = text((res.messages as { id?: unknown }[] | undefined)?.[0]?.id);
    if (!id) throw new MetaError('Meta accepted the message but gave no id.');
    return id;
  }

  private async messaging(
    channel: ChatChannel,
    to: string,
    message: Record<string, unknown>,
  ): Promise<string> {
    const s = await this.account(channel);
    const path =
      channel === ChatChannel.INSTAGRAM
        ? `/${s.instagramAccountId}/messages`
        : '/me/messages';
    const res = await this.call(s, this.token(channel, s)!, 'POST', path, {
      recipient: { id: to },
      ...(channel === ChatChannel.MESSENGER && { messaging_type: 'RESPONSE' }),
      message,
    });
    const id = text(res.message_id);
    if (!id) throw new MetaError('Meta accepted the message but gave no id.');
    return id;
  }

  /** The settings, refusing a channel without its account. */
  private async account(channel: ChatChannel): Promise<ChatSettings> {
    const s = await this.settings.get(CHAT_SETTINGS);
    const ready =
      channel === ChatChannel.WHATSAPP
        ? s.whatsappAccessToken && s.whatsappPhoneNumberId
        : channel === ChatChannel.MESSENGER
          ? s.messengerPageAccessToken
          : s.instagramAccessToken && s.instagramAccountId;
    if (!ready) {
      throw new MetaError(
        `${channel.charAt(0)}${channel.slice(1).toLowerCase()} is not set up: add its account in the chat settings.`,
        'NOT_CONFIGURED',
      );
    }
    return s;
  }

  private token(channel: ChatChannel, s: ChatSettings): string | null {
    return channel === ChatChannel.WHATSAPP
      ? s.whatsappAccessToken
      : channel === ChatChannel.MESSENGER
        ? s.messengerPageAccessToken
        : s.instagramAccessToken;
  }

  private async call(
    s: ChatSettings,
    token: string,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetch(`${BASE_URL}/${s.graphApiVersion}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          ...(body !== undefined && { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch (err) {
      throw new MetaError(
        `Meta could not be reached: ${(err as Error).message}`,
        null,
        true,
      );
    }
    const json = (await response.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    if (!response.ok) {
      const error = (json.error ?? {}) as Record<string, unknown>;
      throw new MetaError(
        text(error.message) ?? `Meta said ${response.status}`,
        typeof error.code === 'number' || typeof error.code === 'string'
          ? String(error.code)
          : String(response.status),
        response.status === 429 || response.status >= 500,
      );
    }
    return json;
  }

  private async download(url: string, token: string | null): Promise<Buffer> {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT),
      });
    } catch (err) {
      throw new MetaError(
        `The media could not be downloaded: ${(err as Error).message}`,
        null,
        true,
      );
    }
    if (!response.ok) {
      throw new MetaError(
        `The media could not be downloaded (${response.status}).`,
        String(response.status),
        response.status >= 500,
      );
    }
    return Buffer.from(await response.arrayBuffer());
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}
