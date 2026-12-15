import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ChatConversationStatus,
  Prisma,
  UserKind,
  type WhatsAppTemplate,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  ChatAgentDto,
  ChatLabelDto,
  ChatTeamDto,
  CreateChatLabelDto,
  CreateChatTeamDto,
  TemplateSyncResultDto,
  UpdateChatLabelDto,
  UpdateChatTeamDto,
  WhatsAppTemplateDto,
} from './chat.dto.js';
import { MetaGraph } from './meta-graph.client.js';

const TEAM = {
  members: {
    include: { user: { select: { id: true, name: true } } },
    orderBy: { user: { name: 'asc' } },
  },
  _count: {
    select: {
      conversations: { where: { status: ChatConversationStatus.OPEN } },
    },
  },
} as const satisfies Prisma.ChatTeamInclude;
type TeamRow = Prisma.ChatTeamGetPayload<{ include: typeof TEAM }>;

/** The inbox's teams, labels and WhatsApp templates. */
@Injectable()
export class ChatSetup {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: MetaGraph,
  ) {}

  // ------------------------------------------------------------------ agents

  /**
   * Who a conversation can be given to: active people who may reply in chat
   * (chat:reply or chat:manage, or a super admin).
   */
  async agents(): Promise<ChatAgentDto[]> {
    const chatRights = ['chat:reply', 'chat:manage'];
    const rows = await this.prisma.user.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        kind: { not: UserKind.API_CLIENT },
        OR: [
          { isSuperAdmin: true },
          {
            role: {
              permissions: {
                some: { permission: { name: { in: chatRights } } },
              },
            },
          },
        ],
      },
      select: {
        id: true,
        name: true,
        title: true,
        isSuperAdmin: true,
        role: {
          select: {
            permissions: {
              where: { permission: { name: 'chat:manage' } },
              select: { permissionId: true },
            },
          },
        },
        _count: {
          select: {
            chatConversations: {
              where: { status: ChatConversationStatus.OPEN },
            },
          },
        },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      title: row.title,
      isManager:
        row.isSuperAdmin === true || (row.role?.permissions.length ?? 0) > 0,
      openConversations: row._count.chatConversations,
    }));
  }

  // ------------------------------------------------------------------- teams

  async teams(): Promise<ChatTeamDto[]> {
    const rows = await this.prisma.chatTeam.findMany({
      include: TEAM,
      orderBy: { name: 'asc' },
    });
    return rows.map(teamDto);
  }

  async createTeam(dto: CreateChatTeamDto): Promise<ChatTeamDto> {
    const memberIds = await this.checkUsers(dto.memberIds ?? []);
    const row = await this.unique(() =>
      this.prisma.chatTeam.create({
        data: {
          name: dto.name,
          description: dto.description ?? null,
          members: { create: memberIds.map((userId) => ({ userId })) },
        },
        include: TEAM,
      }),
    );
    return teamDto(row);
  }

  async updateTeam(id: string, dto: UpdateChatTeamDto): Promise<ChatTeamDto> {
    await this.loadTeam(id);
    const memberIds = dto.memberIds
      ? await this.checkUsers(dto.memberIds)
      : null;
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        if (memberIds) {
          await tx.chatTeamMember.deleteMany({
            where: { teamId: id, userId: { notIn: memberIds } },
          });
          await tx.chatTeamMember.createMany({
            data: memberIds.map((userId) => ({ teamId: id, userId })),
            skipDuplicates: true,
          });
        }
        return tx.chatTeam.update({
          where: { id },
          data: { name: dto.name, description: dto.description },
          include: TEAM,
        });
      }),
    );
    return teamDto(row);
  }

  /** Its conversations keep their agent and lose the team. */
  async removeTeam(id: string): Promise<void> {
    await this.loadTeam(id);
    await this.prisma.chatTeam.delete({ where: { id } });
  }

  // ------------------------------------------------------------------ labels

  async labels(): Promise<ChatLabelDto[]> {
    return this.prisma.chatLabel.findMany({
      select: { id: true, name: true, color: true },
      orderBy: { name: 'asc' },
    });
  }

  async createLabel(dto: CreateChatLabelDto): Promise<ChatLabelDto> {
    return this.unique(() =>
      this.prisma.chatLabel.create({
        data: { name: dto.name, color: dto.color?.toLowerCase() ?? null },
        select: { id: true, name: true, color: true },
      }),
    );
  }

  async updateLabel(
    id: string,
    dto: UpdateChatLabelDto,
  ): Promise<ChatLabelDto> {
    await this.loadLabel(id);
    return this.unique(() =>
      this.prisma.chatLabel.update({
        where: { id },
        data: {
          name: dto.name,
          color:
            dto.color === undefined
              ? undefined
              : (dto.color?.toLowerCase() ?? null),
        },
        select: { id: true, name: true, color: true },
      }),
    );
  }

  /** Taken off every conversation. */
  async removeLabel(id: string): Promise<void> {
    await this.loadLabel(id);
    await this.prisma.chatLabel.delete({ where: { id } });
  }

  // --------------------------------------------------------------- templates

  async templates(): Promise<WhatsAppTemplateDto[]> {
    const rows = await this.prisma.whatsAppTemplate.findMany({
      orderBy: [{ name: 'asc' }, { language: 'asc' }],
    });
    return rows.map(templateDto);
  }

  /** Copies every template from Meta; ones deleted there go here too. */
  async syncTemplates(): Promise<TemplateSyncResultDto> {
    const found = await this.graph.templates();
    const syncedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      for (const t of found) {
        const data = {
          externalId: t.id,
          category: t.category,
          status: t.status,
          components: t.components as Prisma.InputJsonArray,
          syncedAt,
        };
        await tx.whatsAppTemplate.upsert({
          where: { name_language: { name: t.name, language: t.language } },
          create: { name: t.name, language: t.language, ...data },
          update: data,
        });
      }
    });
    const { count } = await this.prisma.whatsAppTemplate.deleteMany({
      where: { syncedAt: { lt: syncedAt } },
    });
    return { synced: found.length, removed: count };
  }

  // ----------------------------------------------------------------- helpers

  private async checkUsers(ids: string[]): Promise<string[]> {
    const unique = [...new Set(ids)];
    const found = await this.prisma.user.count({
      where: { id: { in: unique }, isActive: true },
    });
    if (found !== unique.length) {
      throw new NotFoundException('No active user with one of these IDs.');
    }
    return unique;
  }

  private async loadTeam(id: string): Promise<void> {
    if (!(await this.prisma.chatTeam.count({ where: { id } }))) {
      throw new NotFoundException('No chat team with this ID.');
    }
  }

  private async loadLabel(id: string): Promise<void> {
    if (!(await this.prisma.chatLabel.count({ where: { id } }))) {
      throw new NotFoundException('No chat label with this ID.');
    }
  }

  /** A name already taken is a 409. */
  private async unique<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException('That name is already used.');
      }
      throw err;
    }
  }
}

function teamDto(row: TeamRow): ChatTeamDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    members: row.members.map((m) => m.user),
    openConversations: row._count.conversations,
    createdAt: row.createdAt,
  };
}

function templateDto(row: WhatsAppTemplate): WhatsAppTemplateDto {
  const components = (
    Array.isArray(row.components) ? row.components : []
  ) as Record<string, unknown>[];
  const body = components.find((c) => c.type === 'BODY');
  const bodyText = typeof body?.text === 'string' ? body.text : null;
  const params = new Set(bodyText?.match(/\{\{\s*\d+\s*\}\}/g) ?? []);
  return {
    id: row.id,
    name: row.name,
    language: row.language,
    category: row.category,
    status: row.status,
    bodyText,
    paramCount: params.size,
    components,
    syncedAt: row.syncedAt,
  };
}
