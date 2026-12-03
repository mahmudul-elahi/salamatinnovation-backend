import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import { MAX_PARTY_DOCUMENT_BYTES } from '../contacts/party-files.service.js';
import {
  ApprovePartnerDto,
  BulkDeletePartnersDto,
  CreatePartnerDto,
  PartnerDetailDto,
  PartnerListDto,
  PartnerMetricsDto,
  PartnerMetricsQueryDto,
  PartnerQueryDto,
  PartnerStatusDto,
  RejectPartnerDto,
  UpdatePartnerDto,
} from './dto/partner.dto.js';
import {
  PARTNER_FILE_SLOTS,
  type PartnerFileSlot,
  type PartnerRow,
  PartnersService,
} from './partners.service.js';

const SLOTS = Object.keys(PARTNER_FILE_SLOTS) as PartnerFileSlot[];
/** ParseEnumPipe checks values: the slot names as an enum-like object. */
const SLOT_ENUM = Object.fromEntries(SLOTS.map((s) => [s, s]));

@ApiTags('Partners')
@ApiBearerAuth()
@Controller('partners')
export class PartnersController {
  constructor(private readonly partners: PartnersService) {}

  @Get()
  @RequirePermissions('partners:read')
  @ApiOperation({
    summary: 'List partners',
    description:
      'Dealers, retailers, B2B buyers, franchises and applications. type=DEALER gives the dealer screen; type=APPLICATION the applications waiting. Search matches name, business name, code, email and phone.',
  })
  @ApiOkResponse({ type: PartnerListDto })
  list(@CurrentUser() actor: RequestUser, @Query() query: PartnerQueryDto) {
    return this.partners.list(actor, query);
  }

  @Get('metrics')
  @RequirePermissions('partners:read')
  @ApiOperation({
    summary: 'Partner totals',
    description:
      'Counts by status and tier, and how many were added this month (business time zone).',
  })
  @ApiOkResponse({ type: PartnerMetricsDto })
  metrics(@Query() query: PartnerMetricsQueryDto) {
    return this.partners.metrics(query.type);
  }

  @Post('bulk-delete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('partners:delete')
  @ApiOperation({
    summary: 'Delete several partners',
    description:
      'Deletes them with their files and history. Unknown IDs are skipped.',
  })
  @ApiOkResponse({
    schema: { type: 'object', properties: { deleted: { type: 'number' } } },
  })
  async bulkDelete(@Body() dto: BulkDeletePartnersDto) {
    return { deleted: await this.partners.remove(dto.ids) };
  }

  @Get(':id')
  @RequirePermissions('partners:read')
  @ApiOperation({
    summary: 'Get one partner',
    description:
      'With its history of status, tier and type changes, newest first.',
  })
  @ApiOkResponse({ type: PartnerDetailDto })
  @ApiNotFoundResponse({ description: 'No partner with this ID.' })
  async get(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.detail(actor, await this.partners.get(id));
  }

  @Post()
  @RequirePermissions('partners:write')
  @IdempotentRoute()
  @ApiOperation({
    summary: 'Add a partner',
    description:
      'Gets the next code (PT-000123). An APPLICATION starts PENDING; the other types start ACTIVE. The primary phone is stored as E.164 and must be new among partners.',
  })
  @ApiCreatedResponse({ type: PartnerDetailDto })
  @ApiBadRequestResponse({ description: 'Invalid fields or place.' })
  @ApiConflictResponse({
    description: 'The phone belongs to another partner (code PHONE_EXISTS).',
  })
  async create(
    @CurrentUser() actor: RequestUser,
    @Body() dto: CreatePartnerDto,
  ) {
    return this.detail(actor, await this.partners.create(actor, dto));
  }

  @Patch(':id')
  @RequirePermissions('partners:write')
  @ApiOperation({
    summary: 'Edit a partner',
    description:
      'Send only the fields to change. Type and tier changes are kept in the history; an application gets its type by approval.',
  })
  @ApiOkResponse({ type: PartnerDetailDto })
  @ApiNotFoundResponse({ description: 'No partner with this ID.' })
  @ApiConflictResponse({ description: 'The phone belongs to another partner.' })
  async update(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePartnerDto,
  ) {
    return this.detail(actor, await this.partners.update(actor, id, dto));
  }

  @Patch(':id/status')
  @RequirePermissions('partners:write')
  @ApiOperation({
    summary: 'Activate or deactivate a partner',
    description:
      'Kept in the history with the note. Applications are approved or rejected instead.',
  })
  @ApiOkResponse({ type: PartnerDetailDto })
  @ApiBadRequestResponse({ description: 'It is an application.' })
  async setStatus(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PartnerStatusDto,
  ) {
    return this.detail(actor, await this.partners.setStatus(actor, id, dto));
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('partners:write')
  @ApiOperation({
    summary: 'Approve an application',
    description:
      'It becomes an active dealer, retailer, B2B buyer or franchise, optionally with a tier. A rejected application can still be approved.',
  })
  @ApiOkResponse({ type: PartnerDetailDto })
  @ApiConflictResponse({
    description: 'Not an application (code NOT_AN_APPLICATION).',
  })
  async approve(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApprovePartnerDto,
  ) {
    return this.detail(actor, await this.partners.approve(actor, id, dto));
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('partners:write')
  @ApiOperation({
    summary: 'Reject an application',
    description: 'The reason is kept in the history.',
  })
  @ApiOkResponse({ type: PartnerDetailDto })
  @ApiConflictResponse({
    description: 'Not a pending application (code NOT_PENDING).',
  })
  async reject(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RejectPartnerDto,
  ) {
    return this.detail(
      actor,
      await this.partners.reject(actor, id, dto.reason),
    );
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('partners:delete')
  @ApiOperation({
    summary: 'Delete a partner',
    description: 'With its files and history.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No partner with this ID.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.partners.get(id);
    await this.partners.remove([id]);
  }

  @Put(':id/files/:slot')
  @RequirePermissions('partners:write')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_PARTY_DOCUMENT_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiParam({ name: 'slot', enum: SLOTS })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description:
            'logo and owner-photo: JPEG, PNG or WebP, at most 10 MB. trade-license and owner-nid: an image or PDF, at most 20 MB.',
        },
      },
    },
  })
  @ApiOperation({
    summary: "Set one of a partner's files",
    description: 'Replaces the previous one.',
  })
  @ApiOkResponse({ type: PartnerDetailDto })
  @ApiBadRequestResponse({
    description: 'No file, or a type not accepted here.',
  })
  @ApiPayloadTooLargeResponse({ description: 'Too large.' })
  async setFile(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slot', new ParseEnumPipe(SLOT_ENUM)) slot: PartnerFileSlot,
    @UploadedFile() file: FileToUpload | undefined,
  ) {
    return this.detail(
      actor,
      await this.partners.setFile(actor, id, slot, file),
    );
  }

  @Delete(':id/files/:slot')
  @RequirePermissions('partners:write')
  @ApiParam({ name: 'slot', enum: SLOTS })
  @ApiOperation({ summary: "Remove one of a partner's files" })
  @ApiOkResponse({ type: PartnerDetailDto })
  async removeFile(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('slot', new ParseEnumPipe(SLOT_ENUM)) slot: PartnerFileSlot,
  ) {
    return this.detail(actor, await this.partners.removeFile(id, slot));
  }

  private detail(
    actor: RequestUser,
    row: PartnerRow,
  ): Promise<PartnerDetailDto> {
    return this.partners.detail(actor, row);
  }
}
