import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
  UploadedFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../infrastructure/images/image-upload.decorator.js';
import type { FileToUpload } from '../../infrastructure/minio/minio.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { BRANCH_SETTINGS } from './definitions/branch.settings.js';
import { SettingsAdminService } from './settings-admin.service.js';
import { settingsApiSchema } from './settings-openapi.js';
import type { SettingsTarget } from './settings.service.js';

const VIEW_SCHEMA = {
  type: 'object',
  properties: {
    values: {
      ...settingsApiSchema(BRANCH_SETTINGS, 'view'),
      description:
        "The branch's own values; null means it uses the company's (where the company has one)",
    },
    effective: {
      ...settingsApiSchema(BRANCH_SETTINGS, 'view'),
      description:
        "What is in effect there: displayName, businessEmail, primaryPhone, primaryAddress, logo, icon and shareIcon fall back to the company's",
    },
  },
};

const ID_PARAM = { name: 'id', description: 'Branch ID' };

/**
 * A shop's or online store's own details (Laravel shop-settings): the name,
 * contacts, links and logos its receipts and storefront show.
 */
@ApiTags('Settings')
@ApiBearerAuth()
@Controller('branches/:id/settings')
export class BranchSettingsController {
  constructor(
    private readonly admin: SettingsAdminService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  @RequirePermissions('settings:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: "A branch's own details, and what is in effect there",
  })
  @ApiOkResponse({ schema: VIEW_SCHEMA })
  @ApiForbiddenResponse({ description: 'Not one of your branches.' })
  @ApiNotFoundResponse({ description: 'No branch with this ID.' })
  async get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.target(scope, id);
    return this.admin.branchView(id);
  }

  @Patch()
  @RequirePermissions('settings:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: "Change a branch's own details",
    description:
      "Send only the keys that change; null clears a value, so the company's is used again where there is one. Images are uploaded with PUT …/settings/images/:key.",
  })
  @ApiBody({ schema: settingsApiSchema(BRANCH_SETTINGS, 'patch') })
  @ApiOkResponse({ schema: VIEW_SCHEMA })
  @ApiBadRequestResponse({ description: 'Unknown key or invalid value.' })
  @ApiForbiddenResponse({ description: 'Not one of your branches.' })
  @ApiNotFoundResponse({ description: 'No branch with this ID.' })
  async update(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: Record<string, unknown>,
  ) {
    const target = await this.target(scope, id);
    await this.admin.update(BRANCH_SETTINGS, body ?? {}, actor.id, target);
    return this.admin.branchView(id);
  }

  @Put('images/:key')
  @RequirePermissions('settings:write')
  @ApiParam(ID_PARAM)
  @ApiParam({ name: 'key', enum: Object.keys(BRANCH_SETTINGS.images!) })
  @PublicImageUpload('The image')
  @ApiOperation({
    summary: "Upload a branch's logo, icon or share image",
    description:
      'Replaces the previous one. Shrunk to fit (logo 1024px, icon 512px, share image 1200px), stored as WebP, and served publicly.',
  })
  @ApiOkResponse({ schema: VIEW_SCHEMA })
  @ApiForbiddenResponse({ description: 'Not one of your branches.' })
  @ApiNotFoundResponse({
    description: 'No branch with this ID, or no such image key.',
  })
  async uploadImage(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('key') key: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    const target = await this.target(scope, id);
    await this.admin.uploadImage(
      BRANCH_SETTINGS,
      key,
      file.buffer,
      actor.id,
      target,
    );
    return this.admin.branchView(id);
  }

  @Delete('images/:key')
  @RequirePermissions('settings:write')
  @ApiParam(ID_PARAM)
  @ApiParam({ name: 'key', enum: Object.keys(BRANCH_SETTINGS.images!) })
  @ApiOperation({
    summary: "Remove a branch's logo, icon or share image",
    description: "The company's is shown there again.",
  })
  @ApiOkResponse({ schema: VIEW_SCHEMA })
  @ApiForbiddenResponse({ description: 'Not one of your branches.' })
  @ApiNotFoundResponse({
    description: 'No branch with this ID, or no such image key.',
  })
  async removeImage(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('key') key: string,
  ) {
    const target = await this.target(scope, id);
    await this.admin.removeImage(BRANCH_SETTINGS, key, actor.id, target);
    return this.admin.branchView(id);
  }

  /** The branch, if it exists and the user works in it. */
  private async target(
    scope: BranchScope,
    id: string,
  ): Promise<SettingsTarget> {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      select: { code: true },
    });
    if (!branch) throw new NotFoundException('Branch not found.');
    if (!scope.canAccess(id)) {
      throw new ForbiddenException('You do not work in this branch.');
    }
    return { branchId: id, label: `${branch.code} settings` };
  }
}
