import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import {
  PolicyDto,
  PolicyKeyListDto,
  PolicyListDto,
  PolicyOwnerQueryDto,
  UpsertPolicyDto,
} from './dto/policy.dto.js';
import { PoliciesService } from './policies.service.js';

const KEY_PARAM = {
  name: 'key',
  example: 'return-policy',
  description: 'Lowercase words joined by hyphens',
};

@ApiTags('Policies')
@ApiBearerAuth()
@Controller('policies')
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  @RequirePermissions('policies:read')
  @ApiOperation({
    summary: 'Policy texts: the shared ones, or one online store’s own',
    description:
      'Without storefrontId: the texts every online store shows. With it: the texts that store has its own version of (it shows the shared ones for the rest).',
  })
  @ApiOkResponse({ type: PolicyListDto })
  async list(@Query() query: PolicyOwnerQueryDto): Promise<PolicyListDto> {
    return { items: await this.policies.list(query.storefrontId) };
  }

  @Get('keys')
  @RequirePermissions('policies:read')
  @ApiOperation({
    summary: 'The policy keys',
    description:
      'The standard keys the shops link to, written or not, then any other key in use.',
  })
  @ApiOkResponse({ type: PolicyKeyListDto })
  async keys(): Promise<PolicyKeyListDto> {
    return { items: await this.policies.keys() };
  }

  @Get(':key')
  @RequirePermissions('policies:read')
  @ApiParam(KEY_PARAM)
  @ApiOperation({ summary: 'One policy text' })
  @ApiOkResponse({ type: PolicyDto })
  @ApiNotFoundResponse({ description: 'No such text, or no such storefront.' })
  get(@Param('key') key: string, @Query() query: PolicyOwnerQueryDto) {
    return this.policies.get(key, query.storefrontId);
  }

  @Put(':key')
  @RequirePermissions('policies:write')
  @ApiParam(KEY_PARAM)
  @ApiOperation({
    summary: 'Write a policy text',
    description:
      'Creates it, or replaces its body (and title, when sent). With storefrontId it is that online store’s own version.',
  })
  @ApiOkResponse({ type: PolicyDto })
  @ApiBadRequestResponse({
    description: 'Invalid key, or the storefront is not an online store.',
  })
  upsert(
    @CurrentUser() actor: RequestUser,
    @Param('key') key: string,
    @Body() dto: UpsertPolicyDto,
  ) {
    return this.policies.upsert(key, dto, actor.id);
  }

  @Delete(':key')
  @HttpCode(204)
  @RequirePermissions('policies:write')
  @ApiParam(KEY_PARAM)
  @ApiOperation({
    summary: 'Delete a policy text',
    description:
      'Deleting a store’s own version makes it show the shared text again.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No such text.' })
  async remove(
    @Param('key') key: string,
    @Query() query: PolicyOwnerQueryDto,
  ): Promise<void> {
    await this.policies.remove(key, query.storefrontId);
  }
}

/** What storefronts read without signing in. */
@ApiTags('Public')
@Public()
@Controller('public')
export class PublicPoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get('policies')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({ summary: 'The shared policy texts (no login)' })
  @ApiOkResponse({ type: PolicyListDto })
  async shared(): Promise<PolicyListDto> {
    return { items: await this.policies.published() };
  }

  @Get('storefronts/:slug/policies')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiParam({ name: 'slug', example: 'tekzo' })
  @ApiOperation({
    summary: 'The policy texts an online store shows (no login)',
    description: 'Its own versions, and the shared texts for the rest.',
  })
  @ApiOkResponse({ type: PolicyListDto })
  @ApiNotFoundResponse({
    description: 'No active online store with this slug.',
  })
  async forStorefront(@Param('slug') slug: string): Promise<PolicyListDto> {
    return { items: await this.policies.published(slug) };
  }

  @Get('storefronts/:slug/policies/:key')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiParam({ name: 'slug', example: 'tekzo' })
  @ApiParam(KEY_PARAM)
  @ApiOperation({
    summary: 'One policy text as an online store shows it (no login)',
  })
  @ApiOkResponse({ type: PolicyDto })
  @ApiNotFoundResponse({ description: 'No such store or text.' })
  async oneForStorefront(
    @Param('slug') slug: string,
    @Param('key') key: string,
  ): Promise<PolicyDto> {
    const [policy] = await this.policies.published(slug, key);
    if (!policy) throw new NotFoundException('Policy not found.');
    return policy;
  }
}
