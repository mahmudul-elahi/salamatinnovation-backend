import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import {
  SeoParamsDto,
  SeoStorefrontQueryDto,
  SeoViewDto,
  UpdateSeoDto,
} from '../dto/seo.dto.js';
import { SeoService } from '../services/seo.service.js';

@ApiTags('Catalog: SEO')
@ApiBearerAuth()
@Controller('seo')
export class SeoController {
  constructor(private readonly seo: SeoService) {}

  @Get(':entityType/:entityId')
  @RequirePermissions('seo:read')
  @ApiOperation({
    summary: 'Meta tags and long description of a product, category or brand',
    description:
      "The shared values, the online store's own (with storefrontId) and what that store shows: its own value of each field, else the shared one. The name and slug are edited on the record itself.",
  })
  @ApiOkResponse({ type: SeoViewDto })
  @ApiBadRequestResponse({
    description: 'storefrontId is not an online store.',
  })
  @ApiNotFoundResponse({ description: 'No such product, category or brand.' })
  get(@Param() params: SeoParamsDto, @Query() query: SeoStorefrontQueryDto) {
    return this.seo.get(params.entityType, params.entityId, query.storefrontId);
  }

  @Put(':entityType/:entityId')
  @RequirePermissions('seo:write')
  @ApiOperation({
    summary: 'Save meta tags and the long description',
    description:
      'For every store (no storefrontId) or one online store. Fields left out keep their value, null clears one; a store left with no values of its own shows the shared ones again.',
  })
  @ApiOkResponse({ type: SeoViewDto })
  @ApiBadRequestResponse({
    description: 'Invalid fields, or storefrontId is not an online store.',
  })
  @ApiNotFoundResponse({ description: 'No such product, category or brand.' })
  update(
    @CurrentUser() actor: RequestUser,
    @Param() params: SeoParamsDto,
    @Body() dto: UpdateSeoDto,
  ) {
    return this.seo.update(actor, params.entityType, params.entityId, dto);
  }

  @Delete(':entityType/:entityId')
  @HttpCode(204)
  @RequirePermissions('seo:write')
  @ApiOperation({
    summary: "Delete the shared values, or one store's own",
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'Nothing to delete.' })
  async remove(
    @Param() params: SeoParamsDto,
    @Query() query: SeoStorefrontQueryDto,
  ): Promise<void> {
    await this.seo.remove(
      params.entityType,
      params.entityId,
      query.storefrontId,
    );
  }
}
