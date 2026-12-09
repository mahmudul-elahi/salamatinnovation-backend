import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import {
  ChatChannel,
  ChatMessageStatus,
  ChatMessageType,
  type Prisma,
} from '@prisma/client';
import type { Queue } from 'bullmq';
import { createHash, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service.js';
import { CHAT_SETTINGS } from '../settings/definitions/chat.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { CHAT_QUEUE, type ChatJob } from './chat.queue.js';
import { ChatService } from './chat.service.js';
import {
  MetaError,
  MetaGraph,
  type OutboundMedia,
} from './meta-graph.client.js';
import { isSignedByMeta, parseMetaPayload } from './meta.js';

const PROVIDER = 'meta';

/**
 * The Meta side of the inbox: the webhook (Laravel MetaWebhookController),
 * and the queue work (sending replies, keeping media, read receipts).
 */
@Injectable()
export class ChatMeta {
  private readonly logger = new Logger(ChatMeta.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly chat: ChatService,
    private readonly graph: MetaGraph,
    @InjectQueue(CHAT_QUEUE) private readonly queue: Queue<ChatJob>,
  ) {}

  /** Meta's handshake when the webhook address is saved in the Meta app. */
  async verify(
    mode: unknown,
    token: unknown,
    challenge: unknown,
  ): Promise<string> {
    const { webhookVerifyToken } = await this.settings.get(CHAT_SETTINGS);
    const given = Buffer.from(typeof token === 'string' ? token : '');
    const wanted = Buffer.from(webhookVerifyToken ?? '');
    if (
      mode !== 'subscribe' ||
      !webhookVerifyToken ||
      given.length !== wanted.length ||
      !timingSafeEqual(given, wanted)
    ) {
      throw new ForbiddenException('Wrong verify token.');
    }
    return typeof challenge === 'string' ? challenge : '';
  }

  /**
   * Checks the signature, saves the call once, and answers at once: Meta
   * retries slow or failed calls. A queue job does the work.
   */
  async receive(rawBody: Buffer, signature: string | undefined): Promise<void> {
    const s = await this.settings.get(CHAT_SETTINGS);
    if (
      !isSignedByMeta(rawBody, signature, [
        s.whatsappAppSecret,
        s.messengerAppSecret,
        s.instagramAppSecret,
      ])
    ) {
      throw new ForbiddenException('Invalid signature.');
    }
    let payload: Prisma.InputJsonObject;
    try {
      payload = JSON.parse(rawBody.toString('utf8')) as Prisma.InputJsonObject;
    } catch {
      throw new BadRequestException('The body is not JSON.');
    }
    const key = {
      provider: PROVIDER,
      externalId: createHash('sha256').update(rawBody).digest('hex'),
    };
    await this.prisma.webhookEvent.createMany({
      data: [{ ...key, payload }],
      skipDuplicates: true,
    });
    const saved = await this.prisma.webhookEvent.findUniqueOrThrow({
      where: { provider_externalId: key },
    });
    if (saved.processedAt) return;
    await this.queue.add(
      'webhook',
      { kind: 'webhook', eventId: saved.id },
      {
        jobId: `webhook-${saved.id}`,
        attempts: 8,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }

  /** Applies a saved webhook call: new messages and status changes. */
  async handleWebhook(eventId: string): Promise<void> {
    const event = await this.prisma.webhookEvent.findUnique({
      where: { id: eventId },
    });
    if (!event || event.processedAt) return;
    try {
      for (const item of parseMetaPayload(event.payload)) {
        if (item.kind === 'message') {
          await this.chat.receive(item, () =>
            this.graph.profile(item.channel, item.from),
          );
        } else {
          await this.chat.applyStatus(item);
        }
      }
    } catch (err) {
      await this.prisma.webhookEvent.update({
        where: { id: eventId },
        data: { error: (err as Error).message.slice(0, 1000) },
      });
      throw err;
    }
    await this.prisma.webhookEvent.update({
      where: { id: eventId },
      data: { processedAt: new Date(), error: null },
    });
  }

  /**
   * Sends a queued reply. A refusal from Meta fails the message at once;
   * a network error or Meta being down is retried by the queue.
   */
  async deliver(messageId: string): Promise<void> {
    const message = await this.chat.outgoing(messageId);
    if (!message || message.status !== ChatMessageStatus.QUEUED) return;
    const { channel, externalId: to } = message.conversation;
    try {
      let id: string;
      if (message.type === ChatMessageType.TEMPLATE) {
        id = await this.graph.sendTemplate(
          to,
          message.templateName!,
          message.templateLanguage!,
          Array.isArray(message.templateParams)
            ? (message.templateParams as string[])
            : [],
        );
      } else if (message.file) {
        const link = await this.chat.fileUrl(message.file);
        if (!link) throw new MetaError('The file is not ready to send.');
        id = await this.graph.sendMedia(
          channel,
          to,
          message.type as OutboundMedia,
          link,
          message.body,
          message.file.originalName,
        );
      } else {
        id = await this.graph.sendText(channel, to, message.body ?? '');
      }
      await this.chat.markSent(messageId, id);
    } catch (err) {
      if (err instanceof MetaError && !err.retryable) {
        await this.chat.markFailed(messageId, err.code, err.message);
        return;
      }
      throw err;
    }
  }

  /** The last try of a send failed: the message stays FAILED. */
  async giveUp(messageId: string, error: Error): Promise<void> {
    const message = await this.chat.outgoing(messageId);
    if (message?.status !== ChatMessageStatus.QUEUED) return;
    await this.chat.markFailed(messageId, err(error), error.message);
  }

  /** Keeps an inbound photo, video, voice note or document. */
  async fetchMedia(messageId: string): Promise<void> {
    const message = await this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      select: {
        id: true,
        fileId: true,
        metaMediaId: true,
        mediaUrl: true,
        type: true,
        conversation: { select: { channel: true } },
      },
    });
    if (!message || message.fileId) return;
    const name = `${message.conversation.channel.toLowerCase()}-${message.type.toLowerCase()}`;
    try {
      if (
        message.metaMediaId &&
        message.conversation.channel === ChatChannel.WHATSAPP
      ) {
        const { buffer } = await this.graph.downloadWhatsAppMedia(
          message.metaMediaId,
        );
        await this.chat.attachMedia(message.id, buffer, name);
      } else if (message.mediaUrl) {
        await this.chat.attachMedia(
          message.id,
          await this.graph.downloadLink(message.mediaUrl),
          name,
        );
      }
    } catch (error) {
      if (error instanceof MetaError && !error.retryable) {
        this.logger.warn(
          `[CHAT] Media of message ${messageId} not kept: ${error.message}`,
        );
        return;
      }
      throw error;
    }
  }

  /** Blue ticks; nothing happens when WhatsApp is not set up. */
  async markRead(externalId: string): Promise<void> {
    try {
      await this.graph.markRead(externalId);
    } catch (error) {
      if (error instanceof MetaError && !error.retryable) return;
      throw error;
    }
  }
}

const err = (error: Error): string | null =>
  error instanceof MetaError ? error.code : null;
