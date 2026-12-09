import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { BypassTransform } from '../../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import { Public } from '../../../common/decorators/public.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import {
  SeoConfigDto,
  SeoMetaListDto,
  SeoMetaQueryDto,
  SitemapPreviewDto,
  SitemapQueryDto,
  StoreSeoDto,
  StoreSeoQueryDto,
  UpdateSeoConfigDto,
} from './seo-config.dto.js';
import { SiteSeoService } from './site-seo.service.js';

const STORE_PARAM = {
  name: 'storefront',
  example: 'tekzo',
  description: "The online store's slug",
};
const NO_STORE = { description: 'No online store with this slug.' };

@ApiTags('SEO')
@ApiBearerAuth()
@Controller('seo/storefronts/:storefront')
export class SiteSeoController {
  constructor(private readonly seo: SiteSeoService) {}

  @Get('config')
  @RequirePermissions('seo:read')
  @ApiParam(STORE_PARAM)
  @ApiOperation({
    summary: "A store's site-wide SEO settings",
    description:
      'Site settings, share defaults, robots.txt and sitemap rules. A store that never saved them gets the defaults (updatedAt null).',
  })
  @ApiOkResponse({ type: SeoConfigDto })
  @ApiNotFoundResponse(NO_STORE)
  config(@Param('storefront') storefront: string) {
    return this.seo.config(storefront);
  }

  @Put('config')
  @RequirePermissions('seo:write')
  @ApiParam(STORE_PARAM)
  @ApiOperation({
    summary: "Save a store's site-wide SEO settings",
    description:
      'Send only what changes, at any depth (e.g. { site: { titleTemplate } }). The website refreshes its pages afterwards.',
  })
  @ApiOkResponse({ type: SeoConfigDto })
  @ApiBadRequestResponse({
    description:
      'A template without %s, a canonicalDomain that is not https or has a path or trailing slash, a pathTemplate without {slug}, a priority outside 0–1, or an ogImageFileId that is not an image.',
  })
  @ApiNotFoundResponse(NO_STORE)
  update(
    @CurrentUser() user: RequestUser,
    @Param('storefront') storefront: string,
    @Body() dto: UpdateSeoConfigDto,
  ) {
    return this.seo.update(user, storefront, dto);
  }

  @Get('meta')
  @RequirePermissions('seo:read')
  @ApiParam(STORE_PARAM)
  @ApiOperation({
    summary: 'Records with the meta tags the store shows',
    description:
      "Products, categories, brands or CMS pages, by name. Edit a product's, category's or brand's with PUT /seo/{entityType}/{entityId}?storefrontId= (shared, or this store's own); a CMS page's with PATCH /cms/pages/{id}.",
  })
  @ApiOkResponse({ type: SeoMetaListDto })
  @ApiNotFoundResponse(NO_STORE)
  meta(
    @Param('storefront') storefront: string,
    @Query() query: SeoMetaQueryDto,
  ) {
    return this.seo.meta(storefront, query);
  }

  @Get('sitemap-preview')
  @RequirePermissions('seo:read')
  @ApiParam(STORE_PARAM)
  @ApiOperation({
    summary: "What the store's sitemap lists",
    description: 'Counts per source and the first 100 URLs.',
  })
  @ApiOkResponse({ type: SitemapPreviewDto })
  @ApiNotFoundResponse(NO_STORE)
  preview(@Param('storefront') storefront: string) {
    return this.seo.sitemapPreview(storefront);
  }
}

@Public()
@ApiTags('Storefront')
@Controller('storefront')
export class StorefrontSeoController {
  constructor(private readonly seo: SiteSeoService) {}

  @Get('seo')
  @ApiOperation({
    summary: "The store's SEO settings, and a page's meta tags",
    description:
      "For every page's head (replaces seos/{pageSlug}). Products, categories and brands carry their own seo on their pages.",
  })
  @ApiOkResponse({ type: StoreSeoDto })
  @ApiNotFoundResponse(NO_STORE)
  site(@Query() query: StoreSeoQueryDto) {
    return this.seo.publicSeo(query.store, query.page);
  }

  @Get('robots.txt')
  @BypassTransform()
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=300')
  @ApiProduces('text/plain')
  @ApiOperation({
    summary: "The store's robots.txt",
    description: 'Serve it at /robots.txt on the store; ?store= names it.',
  })
  @ApiOkResponse({ schema: { type: 'string' } })
  @ApiNotFoundResponse(NO_STORE)
  robots(@Query() { store }: SitemapQueryDto) {
    return this.seo.robots(store);
  }

  @Get('sitemap.xml')
  @BypassTransform()
  @Header('Cache-Control', 'public, max-age=300')
  @ApiProduces('application/xml')
  @ApiOperation({
    summary: "The store's sitemap",
    description:
      "Serve it at /sitemap.xml on the store. Active products, categories and brands, by the store's sitemap rules, with their last change. Past 50,000 URLs it is an index of /sitemap-N.xml: serve those from ?part=N.",
  })
  @ApiOkResponse({ schema: { type: 'string' } })
  @ApiNotFoundResponse({
    description: 'No such store, no canonicalDomain set yet, or no such part.',
  })
  async sitemap(
    @Query() { store, part }: SitemapQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const xml = await this.seo.sitemap(store, part);
    // Set here, not with @Header, so a 404 keeps its JSON type.
    res.type('application/xml; charset=utf-8');
    return xml;
  }
}
