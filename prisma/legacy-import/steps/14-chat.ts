import { randomUUID } from 'node:crypto';
import {
  ChatAssignmentAction,
  ChatChannel,
  ChatConversationStatus,
  ChatDirection,
  ChatMessageStatus,
  ChatMessageType,
  type Prisma,
} from '@prisma/client';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';

const CHANNEL: Record<string, ChatChannel> = {
  whatsapp: ChatChannel.WHATSAPP,
  messenger: ChatChannel.MESSENGER,
  instagram: ChatChannel.INSTAGRAM,
};
const TYPE: Record<string, ChatMessageType> = {
  text: ChatMessageType.TEXT,
  image: ChatMessageType.IMAGE,
  video: ChatMessageType.VIDEO,
  audio: ChatMessageType.AUDIO,
  document: ChatMessageType.DOCUMENT,
  sticker: ChatMessageType.STICKER,
  template: ChatMessageType.TEMPLATE,
  location: ChatMessageType.LOCATION,
  contacts: ChatMessageType.CONTACTS,
  interactive: ChatMessageType.INTERACTIVE,
  reaction: ChatMessageType.REACTION,
};
const STATUS: Record<string, ChatMessageStatus> = {
  received: ChatMessageStatus.RECEIVED,
  sent: ChatMessageStatus.SENT,
  delivered: ChatMessageStatus.DELIVERED,
  read: ChatMessageStatus.READ,
  failed: ChatMessageStatus.FAILED,
};
const ACTION: Record<string, ChatAssignmentAction> = {
  claimed: ChatAssignmentAction.CLAIMED,
  assigned: ChatAssignmentAction.ASSIGNED,
  reassigned: ChatAssignmentAction.REASSIGNED,
  unassigned: ChatAssignmentAction.UNASSIGNED,
  closed: ChatAssignmentAction.CLOSED,
  reopened: ChatAssignmentAction.REOPENED,
};

/**
 * The chat inbox: every Laravel conversation with its messages and
 * assignment history (the plan said the last 90 days to keep the volume
 * down; there are under a thousand, so all come in). Messages Laravel never
 * sent (queued) come in as FAILED, so the new sender doesn't send them
 * months late. Laravel's reel, post and story types have no match and are
 * UNSUPPORTED, keeping their text and link. Media stays on Meta's links.
 */
export const chatStep: ImportStep = {
  name: 'chat',
  description: 'conversations, messages, assignment history',
  async run({ prisma, legacy, ids, report }: ImportContext) {
    const done = await ids.of('chat_conversations');
    const users = await ids.of('users');
    const contacts = await ids.of('contacts');
    const messagesOf = new Map<number, Record<string, any>[]>();
    for (const m of await legacy.rows<Record<string, any>>(
      'SELECT * FROM chat_messages ORDER BY id',
    )) {
      messagesOf.set(m.conversation_id, [
        ...(messagesOf.get(m.conversation_id) ?? []),
        m,
      ]);
    }
    const logsOf = new Map<number, Record<string, any>[]>();
    for (const l of await legacy.rows<Record<string, any>>(
      'SELECT * FROM chat_conversation_assignments ORDER BY id',
    )) {
      logsOf.set(l.conversation_id, [
        ...(logsOf.get(l.conversation_id) ?? []),
        l,
      ]);
    }
    const user = (id: unknown) => (id ? (users.get(String(id)) ?? null) : null);
    const conversations: Prisma.ChatConversationCreateManyInput[] = [];
    const messages: Prisma.ChatMessageCreateManyInput[] = [];
    const logs: Prisma.ChatAssignmentLogCreateManyInput[] = [];
    const pairs: [number, string][] = [];
    let unsent = 0;
    for (const c of await legacy.rows<Record<string, any>>(
      'SELECT * FROM chat_conversations ORDER BY id',
    )) {
      if (done.has(String(c.id))) continue;
      const channel = CHANNEL[String(c.channel)];
      if (!channel) {
        report.problem(
          'Conversation on an unknown channel: skipped',
          `#${c.id} ${c.channel}`,
        );
        continue;
      }
      const id = randomUUID();
      const own = messagesOf.get(c.id) ?? [];
      const firstIn = own.find((m) => m.direction === 'inbound');
      const firstReply = firstIn
        ? own.find((m) => m.direction === 'outbound' && m.id > firstIn.id)
        : undefined;
      const last = own.at(-1);
      conversations.push({
        id,
        channel,
        externalId: String(c.external_id).slice(0, 100),
        profileName: text(c.profile_name, 255),
        contactId: c.contact_id
          ? (contacts.get(String(c.contact_id)) ?? null)
          : null,
        assignedAgentId: user(c.assigned_agent_id),
        status:
          c.status === 'closed'
            ? ChatConversationStatus.CLOSED
            : ChatConversationStatus.OPEN,
        lastMessageAt: date(c.last_message_at),
        lastCustomerMessageAt: date(c.last_customer_message_at),
        lastMessagePreview: last
          ? (text(last.body, 255) ?? `[${last.type}]`)
          : null,
        unreadCount: Math.max(0, Number(c.unread_count ?? 0)),
        firstResponseAt: firstReply
          ? date(firstReply.sent_at ?? firstReply.created_at)
          : null,
        createdAt: date(c.created_at) ?? undefined,
      });
      for (const m of own) {
        const type = TYPE[String(m.type)] ?? ChatMessageType.UNSUPPORTED;
        const queued = m.status === 'queued';
        if (queued) unsent++;
        const body =
          text(m.body) ??
          (type === ChatMessageType.UNSUPPORTED && m.media_url
            ? `[${m.type}] ${m.media_url}`
            : null);
        messages.push({
          conversationId: id,
          direction:
            m.direction === 'outbound'
              ? ChatDirection.OUTBOUND
              : ChatDirection.INBOUND,
          externalId: text(m.external_message_id, 255),
          type,
          body,
          metaMediaId: text(m.media_id, 255),
          mediaUrl: text(m.media_url, 2048),
          templateName: text(m.template_name, 512),
          status: queued
            ? ChatMessageStatus.FAILED
            : (STATUS[String(m.status)] ?? ChatMessageStatus.RECEIVED),
          errorCode: queued ? 'NOT_SENT' : text(m.error_code, 50),
          errorMessage: queued
            ? 'Not sent by the old system.'
            : text(m.error_message, 1000),
          senderId: user(m.sender_user_id),
          sentAt: date(m.sent_at),
          deliveredAt: date(m.delivered_at),
          readAt: date(m.read_at),
          createdAt: date(m.created_at) ?? undefined,
        });
      }
      for (const l of logsOf.get(c.id) ?? []) {
        const action = ACTION[String(l.action)];
        if (!action) continue;
        logs.push({
          conversationId: id,
          action,
          agentId: user(l.agent_id),
          performedById: user(l.performed_by),
          createdAt: date(l.created_at) ?? undefined,
        });
      }
      pairs.push([c.id, id]);
    }
    await prisma.chatConversation.createMany({ data: conversations });
    for (let i = 0; i < messages.length; i += 1000) {
      await prisma.chatMessage.createMany({
        data: messages.slice(i, i + 1000),
        skipDuplicates: true,
      });
    }
    await prisma.chatAssignmentLog.createMany({ data: logs });
    await ids.setMany('chat_conversations', pairs);
    report.count('chat conversations', conversations.length);
    report.count('chat messages', messages.length);
    if (unsent)
      report.problem(
        'Chat messages Laravel never sent: kept as failed',
        `${unsent}`,
      );
  },
};
