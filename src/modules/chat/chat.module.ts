import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ChatMeta } from './chat-meta.service.js';
import { ChatSetup } from './chat-setup.service.js';
import {
  ChatConversationsController,
  ChatSetupController,
  MetaWebhookController,
} from './chat.controllers.js';
import { CHAT_QUEUE } from './chat.queue.js';
import { ChatService } from './chat.service.js';
import { MetaGraph } from './meta-graph.client.js';

/**
 * The chat inbox: WhatsApp, Messenger and Instagram through one Meta
 * webhook, answered by agents, live over the socket.
 */
@Module({
  imports: [BullModule.registerQueue({ name: CHAT_QUEUE })],
  controllers: [
    ChatConversationsController,
    ChatSetupController,
    MetaWebhookController,
  ],
  providers: [ChatService, ChatMeta, ChatSetup, MetaGraph],
  exports: [ChatService, ChatMeta],
})
export class ChatModule {}
