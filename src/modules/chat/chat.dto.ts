import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  ChatAssignmentAction,
  ChatChannel,
  ChatConversationStatus,
  ChatDirection,
  ChatMessageStatus,
  ChatMessageType,
  ChatPriority,
} from '@prisma/client';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import { UPDATE_DTO_OPTIONS } from '../../common/validation/optional-not-null.js';
import { UserRefDto } from '../inventory/dto/common.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// ------------------------------------------------------------------ inputs

export const CHAT_SORT_FIELDS = ['lastMessageAt', 'createdAt'] as const;

export class ChatConversationQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    description: 'Part of the name, number, or linked contact’s name',
  })
  declare search?: string;

  @ApiPropertyOptional({ enum: ChatConversationStatus })
  @IsOptional()
  @IsEnum(ChatConversationStatus)
  status?: ChatConversationStatus;

  @ApiPropertyOptional({ enum: ChatChannel })
  @IsOptional()
  @IsEnum(ChatChannel)
  channel?: ChatChannel;

  @ApiPropertyOptional({
    description: '"me", "unassigned", or an agent’s user ID',
    example: 'me',
  })
  @IsOptional()
  @ValidateIf(
    (dto: ChatConversationQueryDto) =>
      dto.assignee !== 'me' && dto.assignee !== 'unassigned',
  )
  @IsUUID()
  assignee?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  teamId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  labelId?: string;

  @ApiPropertyOptional({ enum: ChatPriority })
  @IsOptional()
  @IsEnum(ChatPriority)
  priority?: ChatPriority;

  @ApiPropertyOptional({ description: 'Only with unread messages' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  unread?: boolean;

  @ApiPropertyOptional({ enum: CHAT_SORT_FIELDS, default: 'lastMessageAt' })
  @IsOptional()
  @IsIn(CHAT_SORT_FIELDS)
  declare sortBy?: (typeof CHAT_SORT_FIELDS)[number];
}

export class ChatMessageQueryDto {
  @ApiPropertyOptional({
    description: 'Messages older than this message (the next page up)',
  })
  @IsOptional()
  @IsUUID()
  before?: string;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export const SENDABLE_TYPES = [
  ChatMessageType.TEXT,
  ChatMessageType.IMAGE,
  ChatMessageType.VIDEO,
  ChatMessageType.AUDIO,
  ChatMessageType.DOCUMENT,
  ChatMessageType.TEMPLATE,
] as const;
export type SendableType = (typeof SENDABLE_TYPES)[number];

export class SendChatMessageDto {
  @ApiPropertyOptional({ enum: SENDABLE_TYPES, default: ChatMessageType.TEXT })
  @IsOptional()
  @IsIn(SENDABLE_TYPES)
  type?: SendableType;

  @ApiPropertyOptional({
    maxLength: 4096,
    description: 'The text; a caption with IMAGE, VIDEO or DOCUMENT',
  })
  @ValidateIf(
    (dto: SendChatMessageDto) =>
      (dto.type ?? 'TEXT') === 'TEXT' || dto.body !== undefined,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  body?: string;

  @ApiPropertyOptional({
    description:
      'IMAGE, VIDEO, AUDIO, DOCUMENT: a ready file from POST /chat/attachments, or a media library file',
  })
  @ValidateIf((dto: SendChatMessageDto) =>
    ['IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT'].includes(dto.type ?? 'TEXT'),
  )
  @IsUUID()
  fileId?: string;

  @ApiPropertyOptional({ description: 'TEMPLATE (WhatsApp only): its name' })
  @ValidateIf((dto: SendChatMessageDto) => dto.type === 'TEMPLATE')
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  templateName?: string;

  @ApiPropertyOptional({
    example: 'en_US',
    description: 'TEMPLATE: its language',
  })
  @ValidateIf((dto: SendChatMessageDto) => dto.type === 'TEMPLATE')
  @IsString()
  @MaxLength(20)
  templateLanguage?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'TEMPLATE: the {{1}}, {{2}}… values of its body, in order',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(1024, { each: true })
  templateParams?: string[];
}

export class AssignChatAgentDto {
  @ApiProperty({ description: 'The agent (a user)' })
  @IsUUID()
  agentId!: string;
}

export class AssignChatTeamDto {
  @ApiProperty({ type: String, nullable: true, description: 'null: no team' })
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  teamId!: string | null;
}

export class SetChatPriorityDto {
  @ApiProperty({
    enum: ChatPriority,
    nullable: true,
    description: 'null: none',
  })
  @ValidateIf((_, value) => value !== null)
  @IsEnum(ChatPriority)
  priority!: ChatPriority | null;
}

export class SetChatContactDto {
  @ApiProperty({ type: String, nullable: true, description: 'null: unlink' })
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  contactId!: string | null;
}

export class SetChatLabelsDto {
  @ApiProperty({ type: [String], description: 'Every label it should have' })
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  labelIds!: string[];
}

export class CreateChatTeamDto {
  @ApiProperty({ maxLength: 100 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'User IDs' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  memberIds?: string[];
}

export class UpdateChatTeamDto extends PartialType(
  CreateChatTeamDto,
  UPDATE_DTO_OPTIONS,
) {}

export class CreateChatLabelDto {
  @ApiProperty({ maxLength: 100 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: '#2b8768' })
  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'color must be like #2b8768' })
  color?: string | null;
}

export class UpdateChatLabelDto extends PartialType(
  CreateChatLabelDto,
  UPDATE_DTO_OPTIONS,
) {}

// ----------------------------------------------------------------- outputs

export class ChatLabelDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) color!: string | null;
}

export class ChatLabelListDto {
  @ApiProperty({ type: [ChatLabelDto] }) items!: ChatLabelDto[];
}

export class ChatTeamRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class ChatContactRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
}

export class ChatConversationDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ChatChannel }) channel!: ChatChannel;
  @ApiProperty({
    description:
      'WhatsApp number (digits only) or Messenger / Instagram user ID',
  })
  externalId!: string;
  @ApiProperty({ type: String, nullable: true }) profileName!: string | null;
  @ApiProperty({ type: String, nullable: true }) profilePictureUrl!:
    string | null;
  @ApiProperty({ type: ChatContactRefDto, nullable: true })
  contact!: ChatContactRefDto | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  assignedAgent!: UserRefDto | null;
  @ApiProperty({ type: ChatTeamRefDto, nullable: true })
  assignedTeam!: ChatTeamRefDto | null;
  @ApiProperty({ enum: ChatConversationStatus })
  status!: ChatConversationStatus;
  @ApiProperty({ enum: ChatPriority, nullable: true })
  priority!: ChatPriority | null;
  @ApiProperty({ type: [ChatLabelDto] }) labels!: ChatLabelDto[];
  @ApiProperty() unreadCount!: number;
  @ApiProperty({ type: String, nullable: true })
  lastMessagePreview!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastMessageAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastCustomerMessageAt!: Date | null;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Until when free replies are allowed (24 h after the customer’s last message); after it, WhatsApp needs a template and Messenger / Instagram need the customer to write again',
  })
  replyWindowEndsAt!: Date | null;
  @ApiProperty({ description: 'replyWindowEndsAt is in the future' })
  canReply!: boolean;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  firstResponseAt!: Date | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class ChatTabCountsDto {
  @ApiProperty({ description: 'Open conversations' }) all!: number;
  @ApiProperty({ description: 'Open, nobody assigned' }) unassigned!: number;
  @ApiProperty({ description: 'Open, assigned to you' }) mine!: number;
  @ApiProperty() closed!: number;
  @ApiProperty({ description: 'Open with unread messages' }) unread!: number;
}

export class ChatConversationListDto {
  @ApiProperty({ type: [ChatConversationDto] }) items!: ChatConversationDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
  @ApiProperty({
    type: ChatTabCountsDto,
    description: 'For the inbox tabs; ignores the filters',
  })
  counts!: ChatTabCountsDto;
}

export class ChatFileDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty({ description: 'Bytes' }) size!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Signed for an hour; null while the file is being checked',
  })
  url!: string | null;
}

export class ChatMessageDto {
  @ApiProperty() id!: string;
  @ApiProperty() conversationId!: string;
  @ApiProperty({ enum: ChatDirection }) direction!: ChatDirection;
  @ApiProperty({ enum: ChatMessageType }) type!: ChatMessageType;
  @ApiProperty({ type: String, nullable: true }) body!: string | null;
  @ApiProperty({ type: ChatFileDto, nullable: true }) file!: ChatFileDto | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Messenger / Instagram media not downloaded (yet): Meta’s link, which expires',
  })
  mediaUrl!: string | null;
  @ApiProperty({ type: String, nullable: true }) templateName!: string | null;
  @ApiProperty({ enum: ChatMessageStatus }) status!: ChatMessageStatus;
  @ApiProperty({ type: String, nullable: true }) errorCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) errorMessage!: string | null;
  @ApiProperty({
    type: UserRefDto,
    nullable: true,
    description: 'The agent (outbound)',
  })
  sender!: UserRefDto | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  sentAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  deliveredAt!: Date | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readAt!: Date | null;
  @ApiProperty() createdAt!: Date;
}

export class ChatMessageListDto {
  @ApiProperty({ type: [ChatMessageDto], description: 'Oldest first' })
  items!: ChatMessageDto[];
  @ApiProperty({
    description: 'Older messages exist: ask again with before = the first id',
  })
  hasMore!: boolean;
}

export class ChatAssignmentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ChatAssignmentAction }) action!: ChatAssignmentAction;
  @ApiProperty({ type: UserRefDto, nullable: true }) agent!: UserRefDto | null;
  @ApiProperty({ type: String, nullable: true }) teamId!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  performedBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
}

export class ChatAssignmentListDto {
  @ApiProperty({ type: [ChatAssignmentDto], description: 'Newest first' })
  items!: ChatAssignmentDto[];
}

export class ChatTeamDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty({ type: [UserRefDto] }) members!: UserRefDto[];
  @ApiProperty({ description: 'Open conversations of the team' })
  openConversations!: number;
  @ApiProperty() createdAt!: Date;
}

export class ChatAgentDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) title!: string | null;
  @ApiProperty({ description: 'Holds chat:manage too' })
  isManager!: boolean;
  @ApiProperty({ description: 'Open conversations assigned to them' })
  openConversations!: number;
}

export class ChatAgentListDto {
  @ApiProperty({ type: [ChatAgentDto], description: 'By name' })
  items!: ChatAgentDto[];
}

export class ChatTeamListDto {
  @ApiProperty({ type: [ChatTeamDto] }) items!: ChatTeamDto[];
}

export class WhatsAppTemplateDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ example: 'en_US' }) language!: string;
  @ApiProperty({ type: String, nullable: true, example: 'MARKETING' })
  category!: string | null;
  @ApiProperty({
    example: 'APPROVED',
    description: 'Only APPROVED ones can be sent',
  })
  status!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Hi {{1}}, your order {{2}} is on its way.',
  })
  bodyText!: string | null;
  @ApiProperty({ description: 'How many {{n}} values the body takes' })
  paramCount!: number;
  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description: 'As Meta gives them (header, body, footer, buttons)',
  })
  components!: Record<string, unknown>[];
  @ApiProperty() syncedAt!: Date;
}

export class WhatsAppTemplateListDto {
  @ApiProperty({ type: [WhatsAppTemplateDto] }) items!: WhatsAppTemplateDto[];
}

export class TemplateSyncResultDto {
  @ApiProperty() synced!: number;
  @ApiProperty({ description: 'Deleted at Meta, removed here' })
  removed!: number;
}
