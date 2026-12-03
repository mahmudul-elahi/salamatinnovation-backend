import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { BypassTransform } from '../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { DocumentJobsService } from './document-jobs.service.js';
import {
  CreateDocumentDto,
  DocumentJobDto,
  DocumentJobListDto,
  DocumentKindListDto,
} from './dto/document.dto.js';

const ID_PARAM = { name: 'id', description: 'Document ID' };

/**
 * Documents made in the background: reports, exports, bulk payslips. Each
 * kind needs its own permission (see GET /documents/kinds); a document is
 * seen and downloaded only by whoever requested it.
 */
@ApiTags('Documents')
@ApiBearerAuth()
@Controller('documents')
export class DocumentsController {
  constructor(private readonly jobs: DocumentJobsService) {}

  @Get('kinds')
  @ApiOperation({
    summary: 'Documents you can request',
    description: 'Each with its formats and a JSON Schema of its `params`.',
  })
  @ApiOkResponse({ type: DocumentKindListDto })
  kinds(@CurrentUser() user: RequestUser) {
    return { items: this.jobs.kinds(user) };
  }

  @Get()
  @ApiOperation({ summary: 'Your documents (not yet expired), newest first' })
  @ApiOkResponse({ type: DocumentJobListDto })
  async list(@CurrentUser() user: RequestUser) {
    return { items: await this.jobs.list(user) };
  }

  @Post()
  @IdempotentRoute()
  @ApiOperation({
    summary: 'Request a document',
    description:
      'Queues it and answers at once with its id. Poll GET /documents/:id until `status` is DONE (then `url` is set) or FAILED (`error` says why). Branch-scoped kinds use the branch in X-Branch-Id, or every branch you work in. Ready documents are kept 24 hours.',
  })
  @ApiCreatedResponse({ type: DocumentJobDto })
  @ApiForbiddenResponse({ description: "You lack the kind's permission." })
  @ApiTooManyRequestsResponse({
    description: 'Five of yours are already waiting or running.',
  })
  request(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateDocumentDto,
  ) {
    return this.jobs.request(user, scope, dto);
  }

  @Get(':id')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Status and progress of a document' })
  @ApiOkResponse({ type: DocumentJobDto })
  @ApiNotFoundResponse({
    description: 'Not yours, expired, or no such document.',
  })
  get(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.jobs.get(user, id);
  }

  @Get(':id/download')
  @BypassTransform()
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Download a finished document' })
  @ApiProduces(
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv',
  )
  @ApiOkResponse({ description: 'The file, as an attachment.' })
  @ApiNotFoundResponse({ description: 'Not ready, not yours, or expired.' })
  download(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.jobs.download(user, id, req, res);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Cancel a document, or delete a finished one' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'Not yours, or no such document.' })
  async remove(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.jobs.remove(user, id);
  }
}
