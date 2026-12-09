import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  ChatAssignmentAction,
  ChatChannel,
  ChatConversationStatus,
  ChatDirection,
  ChatMessageStatus,
  ChatMessageType,
  FilePurpose,
  FileStatus,
  Prisma,
} from '@prisma/client';
import type { Queue } from 'bullmq';
import { createPaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import { RealtimeEvent } from '../../infrastructure/realtime/realtime.constants.js';
import { RealtimeService } from '../../infrastructure/realtime/realtime.service.js';
import { FilesService } from '../files/files.service.js';
import { CHAT_QUEUE, type ChatJob } from './chat.queue.js';
import type {
  ChatAssignmentDto,
  ChatConversationDto,
  ChatConversationListDto,
  ChatConversationQueryDto,
  ChatMessageDto,
  ChatMessageListDto,
  ChatMessageQueryDto,
  SendChatMessageDto,
} from './chat.dto.js';
import {
  inSessionWindow,
  messagePreview,
  SESSION_WINDOW_MS,
  type InboundMessage,
  type StatusUpdate,
} from './meta.js';

const USER = { select: { id: true, name: true } } as const;
const CONVERSATION = {
  contact: { select: { id: true, name: true, phone: true } },
  assignedAgent: USER,
  assignedTeam: { select: { id: true, name: true } },
  labels: {
    include: { label: { select: { id: true, name: true, color: true } } },
  },
} as const;
type ConversationRow = Prisma.ChatConversationGetPayload<{
  include: typeof CONVERSATION;
}>;

const FILE = {
  select: {
    id: true,
    key: true,
    mimeType: true,
    status: true,
    isPublic: true,
    purpose: true,
    originalName: true,
    size: true,
    variants: true,
  },
} as const;
const MESSAGE = { file: FILE, sender: USER } as const;
type MessageRow = Prisma.ChatMessageGetPayload<{ include: typeof MESSAGE }>;

/** Media types an agent may send, by file kind. */
const MEDIA_KINDS: Record<string, string[]> = {
  IMAGE: ['IMAGE'],
  VIDEO: ['VIDEO'],
  AUDIO: ['AUDIO'],
  DOCUMENT: ['PDF', 'DOCUMENT', 'SPREADSHEET'],
};

const JOB_OPTIONS = {
  attempts: 6,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: true,
  removeOnFail: true,
} as const;

/**
 * The chat inbox (Laravel ChatService): conversations, who answers them,
 * the messages both ways and the 24-hour reply window.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly realtime: RealtimeService,
    @InjectQueue(CHAT_QUEUE) private readonly queue: Queue<ChatJob>,
  ) {}

  // ----------------------------------------------------------- conversations

  async list(
    query: ChatConversationQueryDto,
    user: RequestUser,
  ): Promise<ChatConversationListDto> {
    const search = query.search?.trim();
    const where: Prisma.ChatConversationWhereInput = {
      status: query.status,
      channel: query.channel,
      assignedTeamId: query.teamId,
      priority: query.priority,
      ...(query.assignee === 'me' && { assignedAgentId: user.id }),
      ...(query.assignee === 'unassigned' && { assignedAgentId: null }),
      ...(query.assignee &&
        query.assignee !== 'me' &&
        query.assignee !== 'unassigned' && { assignedAgentId: query.assignee }),
      ...(query.labelId && { labels: { some: { labelId: query.labelId } } }),
      ...(query.unread && { unreadCount: { gt: 0 } }),
      ...(search && {
        OR: [
          { externalId: { contains: search.replace(/^\+/, '') } },
          { profileName: { contains: search, mode: 'insensitive' } },
          { contact: { name: { contains: search, mode: 'insensitive' } } },
        ],
      }),
    };
    const field = query.sortBy ?? 'lastMessageAt';
    const [rows, total, counts] = await Promise.all([
      this.prisma.chatConversation.findMany({
        where,
        include: CONVERSATION,
        orderBy: [
          { [field]: { sort: query.sortOrder, nulls: 'last' } },
          { id: 'asc' },
        ],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.chatConversation.count({ where }),
      this.counts(user.id),
    ]);
    return {
      ...createPaginatedResult(
        rows.map(conversationDto),
        total,
        query.page,
        query.limit,
      ),
      counts,
    };
  }

  async get(id: string): Promise<ChatConversationDto> {
    return conversationDto(await this.load(id));
  }

  async assignments(id: string): Promise<ChatAssignmentDto[]> {
    await this.load(id);
    const rows = await this.prisma.chatAssignmentLog.findMany({
      where: { conversationId: id },
      include: { agent: USER, performedBy: USER },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      agent: row.agent,
      teamId: row.teamId,
      performedBy: row.performedBy,
      createdAt: row.createdAt,
    }));
  }

  /** Takes an unassigned conversation (a manager may take any). */
  async claim(id: string, user: RequestUser): Promise<ChatConversationDto> {
    return this.change(id, user, async (tx, current) => {
      if (
        current.assignedAgentId &&
        current.assignedAgentId !== user.id &&
        !isManager(user)
      ) {
        throw new ConflictException(
          'This conversation is already assigned to another agent.',
        );
      }
      await tx.chatConversation.update({
        where: { id },
        data: { assignedAgentId: user.id },
      });
      return { action: ChatAssignmentAction.CLAIMED, agentId: user.id };
    });
  }

  /** A manager gives the conversation to an agent. */
  async assign(
    id: string,
    agentId: string,
    user: RequestUser,
  ): Promise<ChatConversationDto> {
    await this.checkAgent(agentId);
    return this.change(id, user, async (tx) => {
      await tx.chatConversation.update({
        where: { id },
        data: { assignedAgentId: agentId },
      });
      return { action: ChatAssignmentAction.ASSIGNED, agentId };
    });
  }

  /** The assigned agent (or a manager) hands the conversation on. */
  async reassign(
    id: string,
    agentId: string,
    user: RequestUser,
  ): Promise<ChatConversationDto> {
    await this.checkAgent(agentId);
    return this.change(id, user, async (tx, current) => {
      if (current.assignedAgentId !== user.id && !isManager(user)) {
        throw new ForbiddenException(
          'Only the assigned agent or a manager can reassign this conversation.',
        );
      }
      await tx.chatConversation.update({
        where: { id },
        data: { assignedAgentId: agentId },
      });
      return { action: ChatAssignmentAction.REASSIGNED, agentId };
    });
  }

  /** Back to the unassigned queue (the agent, or a manager). */
  async unassign(id: string, user: RequestUser): Promise<ChatConversationDto> {
    return this.change(id, user, async (tx, current) => {
      authorizeReply(current, user);
      await tx.chatConversation.update({
        where: { id },
        data: { assignedAgentId: null },
      });
      return { action: ChatAssignmentAction.UNASSIGNED, agentId: null };
    });
  }

  async assignTeam(
    id: string,
    teamId: string | null,
    user: RequestUser,
  ): Promise<ChatConversationDto> {
    if (
      teamId &&
      !(await this.prisma.chatTeam.count({ where: { id: teamId } }))
    ) {
      throw new NotFoundException('No chat team with this ID.');
    }
    return this.change(id, user, async (tx, current) => {
      await tx.chatConversation.update({
        where: { id },
        data: { assignedTeamId: teamId },
      });
      return {
        action: ChatAssignmentAction.TEAM_ASSIGNED,
        agentId: current.assignedAgentId,
        teamId,
      };
    });
  }

  async close(id: string, user: RequestUser): Promise<ChatConversationDto> {
    return this.change(id, user, async (tx, current) => {
      authorizeReply(current, user);
      await tx.chatConversation.update({
        where: { id },
        data: { status: ChatConversationStatus.CLOSED },
      });
      return {
        action: ChatAssignmentAction.CLOSED,
        agentId: current.assignedAgentId,
      };
    });
  }

  async reopen(id: string, user: RequestUser): Promise<ChatConversationDto> {
    return this.change(id, user, async (tx, current) => {
      await tx.chatConversation.update({
        where: { id },
        data: { status: ChatConversationStatus.OPEN },
      });
      return {
        action: ChatAssignmentAction.REOPENED,
        agentId: current.assignedAgentId,
      };
    });
  }

  async setPriority(
    id: string,
    priority: ConversationRow['priority'],
    user: RequestUser,
  ): Promise<ChatConversationDto> {
    return this.change(id, user, async (tx, current) => {
      authorizeReply(current, user);
      await tx.chatConversation.update({ where: { id }, data: { priority } });
      return null;
    });
  }

  async setContact(
    id: string,
    contactId: string | null,
    user: RequestUser,
  ): Promise<ChatConversationDto> {
    if (
      contactId &&
      !(await this.prisma.contact.count({
        where: { id: contactId, deletedAt: null },
      }))
    ) {
      throw new NotFoundException('No contact with this ID.');
    }
    return this.change(id, user, async (tx, current) => {
      authorizeReply(current, user);
      await tx.chatConversation.update({ where: { id }, data: { contactId } });
      return null;
    });
  }

  async setLabels(
    id: string,
    labelIds: string[],
    user: RequestUser,
  ): Promise<ChatConversationDto> {
    const unique = [...new Set(labelIds)];
    if (
      (await this.prisma.chatLabel.count({ where: { id: { in: unique } } })) !==
      unique.length
    ) {
      throw new NotFoundException('No chat label with one of these IDs.');
    }
    return this.change(id, user, async (tx, current) => {
      authorizeReply(current, user);
      await tx.chatConversationLabel.deleteMany({
        where: { conversationId: id, labelId: { notIn: unique } },
      });
      await tx.chatConversationLabel.createMany({
        data: unique.map((labelId) => ({ conversationId: id, labelId })),
        skipDuplicates: true,
      });
      return null;
    });
  }

  /** The agent has seen the messages: unread back to 0, blue ticks on WhatsApp. */
  async markRead(id: string): Promise<ChatConversationDto> {
    const current = await this.load(id);
    if (current.unreadCount === 0) return conversationDto(current);
    await this.prisma.chatConversation.update({
      where: { id },
      data: { unreadCount: 0 },
    });
    if (current.channel === ChatChannel.WHATSAPP) {
      const last = await this.prisma.chatMessage.findFirst({
        where: {
          conversationId: id,
          direction: ChatDirection.INBOUND,
          externalId: { not: null },
        },
        orderBy: { createdAt: 'desc' },
        select: { externalId: true },
      });
      if (last?.externalId) {
        await this.queue.add(
          'read',
          { kind: 'read', externalId: last.externalId },
          {
            attempts: 2,
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
      }
    }
    return this.broadcastConversation(id);
  }

  // ---------------------------------------------------------------- messages

  async messages(
    id: string,
    query: ChatMessageQueryDto,
  ): Promise<ChatMessageListDto> {
    await this.load(id);
    const limit = query.limit ?? 50;
    let before: Date | undefined;
    if (query.before) {
      const anchor = await this.prisma.chatMessage.findFirst({
        where: { id: query.before, conversationId: id },
        select: { createdAt: true },
      });
      if (!anchor) throw new NotFoundException('No message with this ID here.');
      before = anchor.createdAt;
    }
    const rows = await this.prisma.chatMessage.findMany({
      where: {
        conversationId: id,
        ...(before && { createdAt: { lt: before } }),
      },
      include: MESSAGE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit).reverse();
    return {
      items: await Promise.all(page.map((row) => this.messageDto(row))),
      hasMore: rows.length > limit,
    };
  }

  /**
   * Queues an agent's reply. Free text and files only within 24 hours of the
   * customer's last message; after that WhatsApp needs a template, and
   * Messenger / Instagram need the customer to write again.
   */
  async send(
    id: string,
    dto: SendChatMessageDto,
    user: RequestUser,
  ): Promise<ChatMessageDto> {
    const conversation = await this.load(id);
    authorizeReply(conversation, user);
    const type = dto.type ?? ChatMessageType.TEXT;
    if (type === ChatMessageType.TEMPLATE) {
      if (conversation.channel !== ChatChannel.WHATSAPP) {
        throw new BadRequestException('Templates are for WhatsApp only.');
      }
      const template = await this.prisma.whatsAppTemplate.findUnique({
        where: {
          name_language: {
            name: dto.templateName!,
            language: dto.templateLanguage!,
          },
        },
      });
      if (!template) {
        throw new NotFoundException(
          'No such template: sync the templates from Meta first.',
        );
      }
      if (template.status !== 'APPROVED') {
        throw new UnprocessableEntityException(
          `The template is ${template.status}, not APPROVED.`,
        );
      }
    } else if (!inSessionWindow(conversation)) {
      throw new UnprocessableEntityException(
        conversation.channel === ChatChannel.WHATSAPP
          ? 'The 24-hour customer service window is closed. Send a template message to reopen this conversation.'
          : 'The 24-hour messaging window is closed. The customer needs to message you again before you can reply.',
      );
    }
    if (type in MEDIA_KINDS) await this.checkFile(dto.fileId!, type);

    const now = new Date();
    const row = await this.prisma.$transaction(async (tx) => {
      const message = await tx.chatMessage.create({
        data: {
          conversationId: id,
          direction: ChatDirection.OUTBOUND,
          type,
          body: dto.body ?? null,
          fileId: type in MEDIA_KINDS ? dto.fileId! : null,
          templateName: dto.templateName ?? null,
          templateLanguage: dto.templateLanguage ?? null,
          templateParams: dto.templateParams ?? Prisma.DbNull,
          status: ChatMessageStatus.QUEUED,
          senderId: user.id,
        },
        include: MESSAGE,
      });
      await tx.chatConversation.update({
        where: { id },
        data: {
          lastMessageAt: now,
          lastMessagePreview: messagePreview(message),
          unreadCount: 0,
          ...(!conversation.firstResponseAt && { firstResponseAt: now }),
        },
      });
      return message;
    });
    await this.queue.add(
      'send',
      { kind: 'send', messageId: row.id },
      { ...JOB_OPTIONS, jobId: `send-${row.id}` },
    );
    return this.broadcastMessage(row.id);
  }

  // ------------------------------------------------- from Meta (the queue)

  /** Stores a customer's message, once, and tells the inbox. */
  async receive(
    event: InboundMessage,
    profile: () => Promise<{ name: string | null; pictureUrl: string | null }>,
  ): Promise<void> {
    const { message } = event;
    if (message.externalId) {
      const known = await this.prisma.chatMessage.count({
        where: { externalId: message.externalId },
      });
      if (known) return;
    }
    let conversation = await this.prisma.chatConversation.findUnique({
      where: {
        channel_externalId: { channel: event.channel, externalId: event.from },
      },
    });
    if (!conversation) {
      // WhatsApp sends the name; Messenger and Instagram need a lookup,
      // which Meta often refuses since 2022.
      let name = event.profileName;
      let pictureUrl: string | null = null;
      if (!name) {
        try {
          ({ name, pictureUrl } = await profile());
        } catch {
          name = null;
        }
        name ??= `${channelName(event.channel)} User #${event.from.slice(-6)}`;
      }
      conversation = await this.prisma.chatConversation.upsert({
        where: {
          channel_externalId: {
            channel: event.channel,
            externalId: event.from,
          },
        },
        create: {
          channel: event.channel,
          externalId: event.from,
          profileName: name,
          profilePictureUrl: pictureUrl,
        },
        update: {},
      });
    }
    let created: { id: string };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const row = await tx.chatMessage.create({
          data: {
            conversationId: conversation.id,
            direction: ChatDirection.INBOUND,
            externalId: message.externalId,
            type: message.type,
            body: message.body,
            metaMediaId: message.metaMediaId,
            mediaUrl: message.mediaUrl,
            status: ChatMessageStatus.RECEIVED,
            createdAt: event.at,
          },
          select: { id: true },
        });
        await tx.chatConversation.update({
          where: { id: conversation.id },
          data: {
            status: ChatConversationStatus.OPEN,
            lastMessageAt: event.at,
            lastCustomerMessageAt: event.at,
            lastMessagePreview: messagePreview(message),
            unreadCount: { increment: 1 },
            ...(event.profileName &&
              event.profileName !== conversation.profileName && {
                profileName: event.profileName,
              }),
          },
        });
        return row;
      });
    } catch (err) {
      // The same message from two deliveries at once.
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      )
        return;
      throw err;
    }
    if (message.metaMediaId || message.mediaUrl) {
      await this.queue.add(
        'media',
        { kind: 'media', messageId: created.id },
        {
          ...JOB_OPTIONS,
          jobId: `media-${created.id}`,
        },
      );
    }
    await this.broadcastMessage(created.id);
  }

  /** Meta says a sent message was delivered, read or failed. */
  async applyStatus(event: StatusUpdate): Promise<void> {
    const message = await this.prisma.chatMessage.findUnique({
      where: { externalId: event.messageId },
      select: { id: true, status: true },
    });
    if (!message) return;
    // Statuses may come out of order: never step back (read → delivered).
    if (
      rank(event.status) <= rank(message.status) &&
      event.status !== ChatMessageStatus.FAILED
    ) {
      return;
    }
    await this.prisma.chatMessage.update({
      where: { id: message.id },
      data: {
        status: event.status,
        ...(event.status === ChatMessageStatus.DELIVERED && {
          deliveredAt: event.at,
        }),
        ...(event.status === ChatMessageStatus.READ && { readAt: event.at }),
        ...(event.status === ChatMessageStatus.FAILED && {
          errorCode: event.errorCode,
          errorMessage: event.errorMessage?.slice(0, 1000) ?? null,
        }),
      },
    });
    const dto = await this.messageDto(
      await this.prisma.chatMessage.findUniqueOrThrow({
        where: { id: message.id },
        include: MESSAGE,
      }),
    );
    this.realtime.toChatInbox(RealtimeEvent.ChatMessageStatus, {
      conversationId: dto.conversationId,
      message: dto,
    });
  }

  /** After Meta took (or refused for good) a reply. */
  async markSent(messageId: string, externalId: string): Promise<void> {
    await this.prisma.chatMessage.update({
      where: { id: messageId },
      data: { externalId, status: ChatMessageStatus.SENT, sentAt: new Date() },
    });
    await this.pushStatus(messageId);
  }

  async markFailed(
    messageId: string,
    code: string | null,
    error: string,
  ): Promise<void> {
    await this.prisma.chatMessage.update({
      where: { id: messageId },
      data: {
        status: ChatMessageStatus.FAILED,
        errorCode: code,
        errorMessage: error.slice(0, 1000),
      },
    });
    await this.pushStatus(messageId);
  }

  /** Keeps a downloaded inbound media file with its message. */
  async attachMedia(
    messageId: string,
    buffer: Buffer,
    fileName: string,
  ): Promise<void> {
    let fileId: string | null = null;
    let error: string | null = null;
    try {
      const file = await this.files.store({
        buffer,
        originalName: fileName,
        purpose: FilePurpose.CHAT_ATTACHMENT,
        uploadedById: null,
      });
      fileId = file.id;
    } catch (err) {
      // A type or size the store refuses: say so on the message, no retry.
      if (!(err instanceof BadRequestException)) throw err;
      error = 'This media could not be kept (type or size not accepted).';
    }
    await this.prisma.chatMessage.update({
      where: { id: messageId },
      data: fileId ? { fileId, metaMediaId: null } : { errorMessage: error },
    });
    await this.pushStatus(messageId);
  }

  /** A file an agent will send (multipart upload). */
  async attach(buffer: Buffer, name: string, user: RequestUser) {
    const file = await this.files.store({
      buffer,
      originalName: name,
      purpose: FilePurpose.CHAT_ATTACHMENT,
      uploadedById: user.id,
      latin1Name: true,
    });
    return {
      id: file.id,
      name: file.originalName,
      mimeType: file.mimeType,
      size: file.size,
      url: await this.files.url(file),
    };
  }

  /** What the send job needs. */
  outgoing(messageId: string) {
    return this.prisma.chatMessage.findUnique({
      where: { id: messageId },
      include: {
        conversation: { select: { channel: true, externalId: true } },
        file: FILE,
      },
    });
  }

  fileUrl(file: MessageRow['file'] & object): Promise<string | null> {
    return this.files.url(file);
  }

  // ----------------------------------------------------------------- helpers

  private async counts(userId: string) {
    const open = { status: ChatConversationStatus.OPEN };
    const [all, unassigned, mine, closed, unread] = await Promise.all([
      this.prisma.chatConversation.count({ where: open }),
      this.prisma.chatConversation.count({
        where: { ...open, assignedAgentId: null },
      }),
      this.prisma.chatConversation.count({
        where: { ...open, assignedAgentId: userId },
      }),
      this.prisma.chatConversation.count({
        where: { status: ChatConversationStatus.CLOSED },
      }),
      this.prisma.chatConversation.count({
        where: { ...open, unreadCount: { gt: 0 } },
      }),
    ]);
    return { all, unassigned, mine, closed, unread };
  }

  /**
   * Runs a conversation change, logs the assignment it made (if any) and
   * tells the inbox.
   */
  private async change(
    id: string,
    user: RequestUser,
    work: (
      tx: Prisma.TransactionClient,
      current: ConversationRow,
    ) => Promise<{
      action: ChatAssignmentAction;
      agentId: string | null;
      teamId?: string | null;
    } | null>,
  ): Promise<ChatConversationDto> {
    await this.prisma.$transaction(async (tx) => {
      const current = await this.load(id, tx);
      const log = await work(tx, current);
      if (log) {
        await tx.chatAssignmentLog.create({
          data: {
            conversationId: id,
            action: log.action,
            agentId: log.agentId,
            teamId: log.teamId ?? current.assignedTeamId,
            performedById: user.id,
          },
        });
      }
    });
    return this.broadcastConversation(id);
  }

  private async broadcastConversation(
    id: string,
  ): Promise<ChatConversationDto> {
    const conversation = conversationDto(await this.load(id));
    this.realtime.toChatInbox(RealtimeEvent.ChatConversationUpdated, {
      conversation,
    });
    return conversation;
  }

  private async broadcastMessage(messageId: string): Promise<ChatMessageDto> {
    const row = await this.prisma.chatMessage.findUniqueOrThrow({
      where: { id: messageId },
      include: MESSAGE,
    });
    const message = await this.messageDto(row);
    const conversation = conversationDto(await this.load(row.conversationId));
    this.realtime.toChatInbox(RealtimeEvent.ChatMessageNew, {
      conversation,
      message,
    });
    return message;
  }

  private async pushStatus(messageId: string): Promise<void> {
    const row = await this.prisma.chatMessage.findUniqueOrThrow({
      where: { id: messageId },
      include: MESSAGE,
    });
    const message = await this.messageDto(row);
    this.realtime.toChatInbox(RealtimeEvent.ChatMessageStatus, {
      conversationId: row.conversationId,
      message,
    });
  }

  private async messageDto(row: MessageRow): Promise<ChatMessageDto> {
    return {
      id: row.id,
      conversationId: row.conversationId,
      direction: row.direction,
      type: row.type,
      body: row.body,
      file: row.file
        ? {
            id: row.file.id,
            name: row.file.originalName,
            mimeType: row.file.mimeType,
            size: row.file.size,
            url: await this.files.url(row.file),
          }
        : null,
      mediaUrl: row.file ? null : row.mediaUrl,
      templateName: row.templateName,
      status: row.status,
      errorCode: row.errorCode,
      errorMessage: row.errorMessage,
      sender: row.sender,
      sentAt: row.sentAt,
      deliveredAt: row.deliveredAt,
      readAt: row.readAt,
      createdAt: row.createdAt,
    };
  }

  private async checkAgent(agentId: string): Promise<void> {
    const agent = await this.prisma.user.findUnique({
      where: { id: agentId },
      select: { isActive: true },
    });
    if (!agent?.isActive)
      throw new NotFoundException('No active user with this ID.');
  }

  private async checkFile(fileId: string, type: string): Promise<void> {
    const file = await this.prisma.file.findUnique({
      where: { id: fileId },
      select: { kind: true, status: true, purpose: true },
    });
    if (
      !file ||
      (file.purpose !== FilePurpose.CHAT_ATTACHMENT &&
        file.purpose !== FilePurpose.MEDIA)
    ) {
      throw new NotFoundException(
        'No chat attachment or media file with this ID.',
      );
    }
    if (file.status !== FileStatus.READY) {
      throw new BadRequestException('The file is not ready yet.');
    }
    if (!MEDIA_KINDS[type]!.includes(file.kind)) {
      throw new BadRequestException(
        `A ${file.kind.toLowerCase()} file cannot be sent as ${type}.`,
      );
    }
  }

  private async load(
    id: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ConversationRow> {
    const row = await db.chatConversation.findUnique({
      where: { id },
      include: CONVERSATION,
    });
    if (!row) throw new NotFoundException('No conversation with this ID.');
    return row;
  }
}

/** A manager acts on any conversation; an agent only on their own. */
function authorizeReply(
  conversation: { assignedAgentId: string | null },
  user: RequestUser,
): void {
  if (isManager(user)) return;
  if (conversation.assignedAgentId !== user.id) {
    throw new ForbiddenException(
      conversation.assignedAgentId
        ? 'You are not assigned to this conversation.'
        : 'Claim the conversation first.',
    );
  }
}

const isManager = (user: RequestUser) =>
  user.isSuperAdmin || user.permissions.includes('chat:manage');

const STATUS_RANK: Record<ChatMessageStatus, number> = {
  RECEIVED: 0,
  QUEUED: 0,
  SENT: 1,
  DELIVERED: 2,
  READ: 3,
  FAILED: 4,
};
const rank = (status: ChatMessageStatus) => STATUS_RANK[status];

const channelName = (channel: ChatChannel) =>
  channel.charAt(0) + channel.slice(1).toLowerCase();

function conversationDto(row: ConversationRow): ChatConversationDto {
  const windowEnd = row.lastCustomerMessageAt
    ? new Date(row.lastCustomerMessageAt.getTime() + SESSION_WINDOW_MS)
    : null;
  return {
    id: row.id,
    channel: row.channel,
    externalId: row.externalId,
    profileName: row.profileName,
    profilePictureUrl: row.profilePictureUrl,
    contact: row.contact,
    assignedAgent: row.assignedAgent,
    assignedTeam: row.assignedTeam,
    status: row.status,
    priority: row.priority,
    labels: row.labels
      .map((l) => l.label)
      .sort((a, b) => a.name.localeCompare(b.name)),
    unreadCount: row.unreadCount,
    lastMessagePreview: row.lastMessagePreview,
    lastMessageAt: row.lastMessageAt,
    lastCustomerMessageAt: row.lastCustomerMessageAt,
    replyWindowEndsAt: windowEnd,
    canReply: !!windowEnd && windowEnd.getTime() > Date.now(),
    firstResponseAt: row.firstResponseAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
