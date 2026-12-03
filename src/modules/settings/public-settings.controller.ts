import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Query,
} from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { BranchType } from '@prisma/client';
import { Public } from '../../common/decorators/public.decorator.js';
import { PrismaService } from '../../database/prisma.service.js';
import { BRANCH_SETTINGS } from './definitions/branch.settings.js';
import { COMPANY_SETTINGS } from './definitions/company.settings.js';
import { SettingsAdminService } from './settings-admin.service.js';
import { settingsApiSchema } from './settings-openapi.js';

/**
 * What the login page and the storefronts read without signing in. Only
 * groups without secrets are served here.
 */
@ApiTags('Public')
@Public()
@Controller('public')
export class PublicSettingsController {
  constructor(
    private readonly admin: SettingsAdminService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('settings')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({
    summary: 'Company name, logos, formats and colours (no login)',
    description:
      "With `storefront` (an online store's slug, e.g. \"tekzo\"), also that store's details, with the company's where it set none. Cached for a minute.",
  })
  @ApiQuery({
    name: 'storefront',
    required: false,
    description: 'Slug of an active online store',
  })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        company: settingsApiSchema(COMPANY_SETTINGS, 'view'),
        storefront: {
          nullable: true,
          allOf: [
            {
              type: 'object',
              properties: {
                id: { type: 'string' },
                slug: { type: 'string' },
                name: { type: 'string' },
              },
            },
            settingsApiSchema(BRANCH_SETTINGS, 'view'),
          ],
        },
      },
    },
  })
  @ApiNotFoundResponse({
    description: 'No active online store with this slug.',
  })
  async settings(@Query('storefront') slug?: string) {
    const company = await this.admin.view(COMPANY_SETTINGS);
    if (!slug) return { company, storefront: null };

    const branch = await this.prisma.branch.findFirst({
      where: { slug, type: BranchType.ONLINE, isActive: true },
      select: { id: true, slug: true, name: true },
    });
    if (!branch) throw new NotFoundException('Storefront not found.');
    const { effective } = await this.admin.branchView(branch.id);
    return { company, storefront: { ...branch, ...effective } };
  }
}
