import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import {
  EmailTemplateDto,
  EmailTemplateListDto,
  EmailTemplateQueryDto,
  PreviewEmailTemplateDto,
  RenderedEmailDto,
  UpdateEmailTemplateDto,
} from './dto/email-template.dto.js';
import { EmailTemplatesService } from './email-templates.service.js';

const KEY_PARAM = {
  name: 'key',
  description: 'Template key',
  example: 'auth.password_reset_otp',
};

/**
 * The emails the app sends. Each has a default version in code; an
 * administrator may save their own subject and body, and reset to the
 * default at any time.
 */
@ApiTags('Email templates')
@ApiBearerAuth()
@Controller('email-templates')
export class EmailTemplatesController {
  constructor(private readonly templates: EmailTemplatesService) {}

  @Get()
  @RequirePermissions('email_templates:read')
  @ApiOperation({ summary: 'List email templates' })
  @ApiOkResponse({ type: EmailTemplateListDto })
  async list(@Query() query: EmailTemplateQueryDto) {
    return { items: await this.templates.list(query.group) };
  }

  @Get(':key')
  @RequirePermissions('email_templates:read')
  @ApiOperation({
    summary: 'One email template',
    description:
      'The subject and body in use, the defaults, and the placeholders it may use.',
  })
  @ApiParam(KEY_PARAM)
  @ApiOkResponse({ type: EmailTemplateDto })
  @ApiNotFoundResponse({ description: 'No such template' })
  get(@Param('key') key: string) {
    return this.templates.get(key);
  }

  @Patch(':key')
  @RequirePermissions('email_templates:write')
  @ApiOperation({
    summary: 'Save your own version of an email',
    description:
      'Refused (400, code INVALID_EMAIL_TEMPLATE) with unknown placeholders, without a required one, or with scripts, forms, frames or event handlers.',
  })
  @ApiParam(KEY_PARAM)
  @ApiOkResponse({ type: EmailTemplateDto })
  @ApiBadRequestResponse({ description: 'The template has problems' })
  update(
    @Param('key') key: string,
    @Body() dto: UpdateEmailTemplateDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.templates.update(key, dto, user.id);
  }

  @Post(':key/reset')
  @HttpCode(200)
  @RequirePermissions('email_templates:write')
  @ApiOperation({ summary: 'Go back to the default version' })
  @ApiParam(KEY_PARAM)
  @ApiOkResponse({ type: EmailTemplateDto })
  reset(@Param('key') key: string) {
    return this.templates.reset(key);
  }

  @Post(':key/preview')
  @HttpCode(200)
  @RequirePermissions('email_templates:read')
  @ApiOperation({
    summary: 'Preview an email with sample values',
    description:
      'The saved version, or the unsaved subject and body sent; nothing is stored or sent.',
  })
  @ApiParam(KEY_PARAM)
  @ApiOkResponse({ type: RenderedEmailDto })
  @ApiBadRequestResponse({ description: 'The draft has problems' })
  preview(@Param('key') key: string, @Body() dto: PreviewEmailTemplateDto) {
    return this.templates.preview(key, dto);
  }
}
