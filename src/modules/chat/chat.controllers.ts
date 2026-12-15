import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
  ParseFilePipe,
  MaxFileSizeValidator,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request } from 'express';
import { BypassTransform } from '../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import { ChatMeta } from './chat-meta.service.js';
import { MetaError } from './meta-graph.client.js';
import { ChatSetup } from './chat-setup.service.js';
import { ChatService } from './chat.service.js';
import {
  AssignChatAgentDto,
  AssignChatTeamDto,
  ChatAssignmentListDto,
  ChatFileDto,
  ChatConversationDto,
  ChatConversationListDto,
  ChatConversationQueryDto,
  ChatLabelDto,
  ChatLabelListDto,
  ChatMessageDto,
  ChatMessageListDto,
  ChatMessageQueryDto,
  ChatTeamDto,
  ChatAgentListDto,
  ChatTeamListDto,
  CreateChatLabelDto,
  CreateChatTeamDto,
  SendChatMessageDto,
  SetChatContactDto,
  SetChatLabelsDto,
  SetChatPriorityDto,
  TemplateSyncResultDto,
  UpdateChatLabelDto,
  UpdateChatTeamDto,
  WhatsAppTemplateListDto,
} from './chat.dto.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';

const ID = { name: 'id', description: 'Conversation ID' };
const NO_CONVERSATION = { description: 'No conversation with this ID.' };
const NOT_YOURS = {
  description:
    'Not assigned to you (or unassigned: claim it first). chat:manage acts on any conversation.',
};

@ApiTags('Chat')
@ApiBearerAuth()
@Controller('chat/conversations')
export class ChatConversationsController {
  constructor(private readonly chat: ChatService) {}

  @Get()
  @RequirePermissions('chat:read')
  @ApiOperation({
    summary: 'The inbox',
    description:
      'Newest message first. Tabs: assignee=unassigned, assignee=me, status=CLOSED; counts gives each tab’s number. Live changes come over the socket (chat.message.new, chat.message.status, chat.conversation.updated).',
  })
  @ApiOkResponse({ type: ChatConversationListDto })
  list(
    @Query() query: ChatConversationQueryDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ChatConversationListDto> {
    return this.chat.list(query, user);
  }

  @Get(':id')
  @RequirePermissions('chat:read')
  @ApiParam(ID)
  @ApiOperation({ summary: 'A conversation' })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiNotFoundResponse(NO_CONVERSATION)
  get(@Param('id', ParseUUIDPipe) id: string): Promise<ChatConversationDto> {
    return this.chat.get(id);
  }

  @Get(':id/messages')
  @RequirePermissions('chat:read')
  @ApiParam(ID)
  @ApiOperation({
    summary: 'Its messages',
    description:
      'The newest page, oldest first; ask for older ones with before.',
  })
  @ApiOkResponse({ type: ChatMessageListDto })
  @ApiNotFoundResponse(NO_CONVERSATION)
  messages(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ChatMessageQueryDto,
  ): Promise<ChatMessageListDto> {
    return this.chat.messages(id, query);
  }

  @Post(':id/messages')
  @IdempotentRoute()
  @RequirePermissions('chat:reply')
  @ApiParam(ID)
  @ApiOperation({
    summary: 'Reply',
    description:
      'Queued (status QUEUED), then SENT, DELIVERED, READ or FAILED over the socket. Free text and files only while canReply; after that, WhatsApp takes an approved template and Messenger / Instagram wait for the customer.',
  })
  @ApiCreatedResponse({ type: ChatMessageDto })
  @ApiBadRequestResponse({
    description:
      'A template outside WhatsApp, or a file that is not ready or of the wrong kind.',
  })
  @ApiForbiddenResponse(NOT_YOURS)
  @ApiNotFoundResponse({
    description: 'No such conversation, file or template.',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'The 24-hour window is closed, or the template is not APPROVED.',
  })
  send(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SendChatMessageDto,
    @CurrentUser() user: RequestUser,
  ): Promise<ChatMessageDto> {
    return this.chat.send(id, dto, user);
  }

  @Post(':id/read')
  @HttpCode(200)
  @RequirePermissions('chat:read')
  @ApiParam(ID)
  @ApiOperation({
    summary: 'Mark as read',
    description:
      'unreadCount back to 0; on WhatsApp the customer sees blue ticks.',
  })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiNotFoundResponse(NO_CONVERSATION)
  read(@Param('id', ParseUUIDPipe) id: string): Promise<ChatConversationDto> {
    return this.chat.markRead(id);
  }

  @Get(':id/assignments')
  @RequirePermissions('chat:read')
  @ApiParam(ID)
  @ApiOperation({ summary: 'Who took, gave, closed and reopened it' })
  @ApiOkResponse({ type: ChatAssignmentListDto })
  @ApiNotFoundResponse(NO_CONVERSATION)
  async assignments(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ChatAssignmentListDto> {
    return { items: await this.chat.assignments(id) };
  }

  @Post(':id/claim')
  @HttpCode(200)
  @RequirePermissions('chat:reply')
  @ApiParam(ID)
  @ApiOperation({
    summary: 'Take it',
    description: 'Only when nobody has it (chat:manage: always).',
  })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiConflictResponse({ description: 'Another agent has it.' })
  @ApiNotFoundResponse(NO_CONVERSATION)
  claim(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.chat.claim(id, user);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @RequirePermissions('chat:manage')
  @ApiParam(ID)
  @ApiOperation({ summary: 'Give it to an agent' })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiNotFoundResponse({ description: 'No such conversation or active user.' })
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignChatAgentDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.chat.assign(id, dto.agentId, user);
  }

  @Post(':id/reassign')
  @HttpCode(200)
  @RequirePermissions('chat:reply')
  @ApiParam(ID)
  @ApiOperation({
    summary: 'Hand it to another agent',
    description: 'The assigned agent, or chat:manage.',
  })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiForbiddenResponse({ description: 'Not assigned to you.' })
  @ApiNotFoundResponse({ description: 'No such conversation or active user.' })
  reassign(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignChatAgentDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.chat.reassign(id, dto.agentId, user);
  }

  @Post(':id/unassign')
  @HttpCode(200)
  @RequirePermissions('chat:reply')
  @ApiParam(ID)
  @ApiOperation({ summary: 'Put it back in the unassigned queue' })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiForbiddenResponse(NOT_YOURS)
  @ApiNotFoundResponse(NO_CONVERSATION)
  unassign(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.chat.unassign(id, user);
  }

  @Post(':id/assign-team')
  @HttpCode(200)
  @RequirePermissions('chat:manage')
  @ApiParam(ID)
  @ApiOperation({ summary: 'Give it to a team (or none)' })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiNotFoundResponse({ description: 'No such conversation or team.' })
  assignTeam(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignChatTeamDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.chat.assignTeam(id, dto.teamId, user);
  }

  @Post(':id/close')
  @HttpCode(200)
  @RequirePermissions('chat:reply')
  @ApiParam(ID)
  @ApiOperation({
    summary: 'Close it',
    description: 'A new customer message opens it again.',
  })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiForbiddenResponse(NOT_YOURS)
  @ApiNotFoundResponse(NO_CONVERSATION)
  close(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.chat.close(id, user);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermissions('chat:reply')
  @ApiParam(ID)
  @ApiOperation({ summary: 'Reopen it' })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiNotFoundResponse(NO_CONVERSATION)
  reopen(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.chat.reopen(id, user);
  }

  @Patch(':id/priority')
  @RequirePermissions('chat:reply')
  @ApiParam(ID)
  @ApiOperation({ summary: 'Set its priority' })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiForbiddenResponse(NOT_YOURS)
  @ApiNotFoundResponse(NO_CONVERSATION)
  priority(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetChatPriorityDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.chat.setPriority(id, dto.priority, user);
  }

  @Patch(':id/contact')
  @RequirePermissions('chat:reply', 'contacts:read')
  @ApiParam(ID)
  @ApiOperation({
    summary: 'Link it to a contact (or unlink)',
    description: 'A message never links a contact by itself.',
  })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiForbiddenResponse(NOT_YOURS)
  @ApiNotFoundResponse({ description: 'No such conversation or contact.' })
  contact(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetChatContactDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.chat.setContact(id, dto.contactId, user);
  }

  @Put(':id/labels')
  @RequirePermissions('chat:reply')
  @ApiParam(ID)
  @ApiOperation({
    summary: 'Set its labels',
    description: 'Every label it should have.',
  })
  @ApiOkResponse({ type: ChatConversationDto })
  @ApiForbiddenResponse(NOT_YOURS)
  @ApiNotFoundResponse({ description: 'No such conversation or label.' })
  labels(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetChatLabelsDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.chat.setLabels(id, dto.labelIds, user);
  }
}

const TEAM_ID = { name: 'id', description: 'Team ID' };
const ATTACHMENT_BYTES = 16 * 1024 * 1024;
const LABEL_ID = { name: 'id', description: 'Label ID' };

@ApiTags('Chat')
@ApiBearerAuth()
@Controller('chat')
export class ChatSetupController {
  constructor(
    private readonly setup: ChatSetup,
    private readonly chat: ChatService,
  ) {}

  @Post('attachments')
  @IdempotentRoute()
  @RequirePermissions('chat:reply')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: ATTACHMENT_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({
    summary: 'Upload a file to send',
    description:
      'Up to 16 MB: images (5 MB), video, audio, PDF, Word, Excel. Send it with POST /chat/conversations/{id}/messages and its id as fileId.',
  })
  @ApiCreatedResponse({ type: ChatFileDto })
  @ApiBadRequestResponse({
    description: 'No file, or a type or size not accepted.',
  })
  attach(
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: ATTACHMENT_BYTES })],
      }),
    )
    file: FileToUpload,
    @CurrentUser() user: RequestUser,
  ): Promise<ChatFileDto> {
    return this.chat.attach(file.buffer, file.originalname, user);
  }

  @Get('agents')
  @RequirePermissions('chat:read')
  @ApiOperation({
    summary: 'People a conversation can be given to',
    description:
      'Active users who may reply in chat (chat:reply or chat:manage), with their open conversations. For the assign and reassign pickers and team members.',
  })
  @ApiOkResponse({ type: ChatAgentListDto })
  async agents(): Promise<ChatAgentListDto> {
    return { items: await this.setup.agents() };
  }

  @Get('teams')
  @RequirePermissions('chat:read')
  @ApiOperation({ summary: 'Chat teams with their members' })
  @ApiOkResponse({ type: ChatTeamListDto })
  async teams(): Promise<ChatTeamListDto> {
    return { items: await this.setup.teams() };
  }

  @Post('teams')
  @IdempotentRoute()
  @RequirePermissions('chat:manage')
  @ApiOperation({ summary: 'Add a chat team' })
  @ApiCreatedResponse({ type: ChatTeamDto })
  @ApiConflictResponse({ description: 'The name is taken.' })
  @ApiNotFoundResponse({
    description: 'No active user with one of the member IDs.',
  })
  createTeam(@Body() dto: CreateChatTeamDto): Promise<ChatTeamDto> {
    return this.setup.createTeam(dto);
  }

  @Patch('teams/:id')
  @RequirePermissions('chat:manage')
  @ApiParam(TEAM_ID)
  @ApiOperation({
    summary: 'Edit a chat team',
    description: 'memberIds replaces the members.',
  })
  @ApiOkResponse({ type: ChatTeamDto })
  @ApiConflictResponse({ description: 'The name is taken.' })
  @ApiNotFoundResponse({ description: 'No such team or active user.' })
  updateTeam(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateChatTeamDto,
  ): Promise<ChatTeamDto> {
    return this.setup.updateTeam(id, dto);
  }

  @Delete('teams/:id')
  @HttpCode(204)
  @RequirePermissions('chat:manage')
  @ApiParam(TEAM_ID)
  @ApiOperation({ summary: 'Delete a chat team' })
  @ApiNoContentResponse({
    description: 'Deleted; its conversations have no team.',
  })
  @ApiNotFoundResponse({ description: 'No chat team with this ID.' })
  async removeTeam(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.setup.removeTeam(id);
  }

  @Get('labels')
  @RequirePermissions('chat:read')
  @ApiOperation({ summary: 'Chat labels' })
  @ApiOkResponse({ type: ChatLabelListDto })
  async labels(): Promise<ChatLabelListDto> {
    return { items: await this.setup.labels() };
  }

  @Post('labels')
  @IdempotentRoute()
  @RequirePermissions('chat:reply')
  @ApiOperation({ summary: 'Add a chat label' })
  @ApiCreatedResponse({ type: ChatLabelDto })
  @ApiConflictResponse({ description: 'The name is taken.' })
  createLabel(@Body() dto: CreateChatLabelDto): Promise<ChatLabelDto> {
    return this.setup.createLabel(dto);
  }

  @Patch('labels/:id')
  @RequirePermissions('chat:manage')
  @ApiParam(LABEL_ID)
  @ApiOperation({ summary: 'Rename or recolour a chat label' })
  @ApiOkResponse({ type: ChatLabelDto })
  @ApiConflictResponse({ description: 'The name is taken.' })
  @ApiNotFoundResponse({ description: 'No chat label with this ID.' })
  updateLabel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateChatLabelDto,
  ): Promise<ChatLabelDto> {
    return this.setup.updateLabel(id, dto);
  }

  @Delete('labels/:id')
  @HttpCode(204)
  @RequirePermissions('chat:manage')
  @ApiParam(LABEL_ID)
  @ApiOperation({
    summary: 'Delete a chat label',
    description: 'Taken off every conversation.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No chat label with this ID.' })
  async removeLabel(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.setup.removeLabel(id);
  }

  @Get('whatsapp-templates')
  @RequirePermissions('chat:read')
  @ApiOperation({
    summary: 'WhatsApp message templates',
    description: 'As last synced from Meta. Only APPROVED ones can be sent.',
  })
  @ApiOkResponse({ type: WhatsAppTemplateListDto })
  async templates(): Promise<WhatsAppTemplateListDto> {
    return { items: await this.setup.templates() };
  }

  @Post('whatsapp-templates/sync')
  @HttpCode(200)
  @RequirePermissions('chat:manage')
  @ApiOperation({ summary: 'Copy the templates from Meta' })
  @ApiOkResponse({ type: TemplateSyncResultDto })
  @ApiBadRequestResponse({
    description: 'WhatsApp is not set up, or Meta refused.',
  })
  async syncTemplates(): Promise<TemplateSyncResultDto> {
    try {
      return await this.setup.syncTemplates();
    } catch (err) {
      if (err instanceof MetaError) {
        throw new BadRequestException(err.message);
      }
      throw err;
    }
  }
}

@ApiTags('Webhooks')
@Public()
@SkipThrottle()
@Controller('webhooks/meta')
export class MetaWebhookController {
  constructor(private readonly meta: ChatMeta) {}

  @Get()
  @BypassTransform()
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @ApiProduces('text/plain')
  @ApiOperation({
    summary: 'Meta’s webhook check',
    description:
      'Answers hub.challenge when hub.verify_token is the chat settings’ webhookVerifyToken.',
  })
  @ApiOkResponse({ schema: { type: 'string' } })
  @ApiForbiddenResponse({ description: 'Wrong verify token.' })
  verify(@Query() query: Record<string, unknown>): Promise<string> {
    return this.meta.verify(
      query['hub.mode'],
      query['hub.verify_token'],
      query['hub.challenge'],
    );
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Messages and statuses from WhatsApp, Messenger and Instagram',
    description:
      'One address for the three products; signed with X-Hub-Signature-256 (an app secret from the chat settings). Saved once and handled in the background.',
  })
  @ApiOkResponse({
    schema: { type: 'object', properties: { received: { type: 'boolean' } } },
  })
  @ApiForbiddenResponse({ description: 'Invalid signature.' })
  async receive(@Req() req: Request): Promise<{ received: boolean }> {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    await this.meta.receive(raw, req.get('x-hub-signature-256'));
    return { received: true };
  }
}
