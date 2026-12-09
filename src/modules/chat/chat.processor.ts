import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { ChatMeta } from './chat-meta.service.js';
import { CHAT_QUEUE, type ChatJob } from './chat.queue.js';

/** Meta webhook calls, replies to send, media to keep, read receipts. */
@Processor(CHAT_QUEUE, { concurrency: 4 })
export class ChatProcessor extends WorkerHost {
  private readonly logger = new Logger(ChatProcessor.name);

  constructor(private readonly meta: ChatMeta) {
    super();
  }

  process({ data }: Job<ChatJob>): Promise<void> {
    switch (data.kind) {
      case 'webhook':
        return this.meta.handleWebhook(data.eventId);
      case 'send':
        return this.meta.deliver(data.messageId);
      case 'media':
        return this.meta.fetchMedia(data.messageId);
      case 'read':
        return this.meta.markRead(data.externalId);
    }
  }

  @OnWorkerEvent('failed')
  async onFailed(job: Job<ChatJob> | undefined, error: Error): Promise<void> {
    this.logger.error(
      `[CHAT] ${job?.data.kind ?? 'Job'} ${job?.id ?? '?'} failed (attempt ${job?.attemptsMade ?? 0}): ${error.message}`,
    );
    // The last try of a reply: show it as failed instead of queued forever.
    if (
      job?.data.kind === 'send' &&
      job.attemptsMade >= (job.opts.attempts ?? 1)
    ) {
      await this.meta.giveUp(job.data.messageId, error).catch(() => undefined);
    }
  }
}
