import { enumCountsProperty } from '../../../common/openapi/enum-counts.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { MAX_LIMIT } from '../../../common/pagination/pagination.dto.js';
import { RefDto } from '../../catalog/dto/product.dto.js';
import { SeoFieldsDto } from '../../product-content/dto/seo.dto.js';

export const CHANGE_FREQUENCIES = [
  'always',
  'hourly',
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'never',
] as const;
export type ChangeFrequency = (typeof CHANGE_FREQUENCIES)[number];

export const SITEMAP_SOURCES = ['products', 'categories', 'brands'] as const;
export type SitemapSource = (typeof SITEMAP_SOURCES)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const trimToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

const TEMPLATE = /%s/;
/** https, a host, no path and no trailing slash. */
const DOMAIN = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i;
const PATH_TEMPLATE = /^\/[^\s?#]*\{slug\}[^\s?#]*$/;

// ------------------------------------------------------------------ input

export class SeoSiteInputDto {
  @ApiPropertyOptional({ example: 'TEKZO', maxLength: 100 })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  siteName?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'https://www.tekzo.com.bd',
    description:
      'https, no path, no trailing slash. Needed for sitemap.xml (its links are absolute).',
  })
  @Transform(trimToNull)
  @IsOptional()
  @Matches(DOMAIN, {
    message:
      'canonicalDomain must be an https address without a path or trailing slash',
  })
  canonicalDomain?: string | null;

  @ApiPropertyOptional({
    example: '%s | TEKZO',
    description: 'Must contain %s, where the page title goes',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(TEMPLATE, { message: 'titleTemplate must contain %s' })
  titleTemplate?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  defaultMetaDescription?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The content of the google-site-verification meta tag',
  })
  @Transform(trimToNull)
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{1,255}$/, {
    message: 'googleVerificationCode may hold letters, digits, - and _ only',
  })
  googleVerificationCode?: string | null;
}

export class SeoSocialInputDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'An image from the media library (GET /files)',
  })
  @IsOptional()
  @IsUUID()
  ogImageFileId?: string | null;

  @ApiPropertyOptional({
    example: '%s | TEKZO',
    description: 'Must contain %s',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(TEMPLATE, { message: 'ogTitleTemplate must contain %s' })
  ogTitleTemplate?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '@tekzobd',
    description: 'Saved with a leading @',
  })
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const handle = value.trim().replace(/^@/, '');
    return handle ? `@${handle}` : null;
  })
  @IsOptional()
  @Matches(/^@\w{1,15}$/, {
    message: 'twitterHandle must be 1-15 letters, digits or _',
  })
  twitterHandle?: string | null;
}

export class SitemapRuleInputDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  include?: boolean;

  @ApiPropertyOptional({
    example: '/product/{slug}',
    description: 'Starts with / and contains {slug}',
  })
  @Transform(trim)
  @IsOptional()
  @Matches(PATH_TEMPLATE, {
    message: 'pathTemplate must start with / and contain {slug}',
  })
  pathTemplate?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 1, example: 0.8 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  @Max(1)
  priority?: number;

  @ApiPropertyOptional({ enum: CHANGE_FREQUENCIES })
  @IsOptional()
  @IsIn(CHANGE_FREQUENCIES)
  changeFrequency?: ChangeFrequency;
}

export class SitemapRulesInputDto {
  @ApiPropertyOptional({ type: SitemapRuleInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SitemapRuleInputDto)
  products?: SitemapRuleInputDto;

  @ApiPropertyOptional({ type: SitemapRuleInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SitemapRuleInputDto)
  categories?: SitemapRuleInputDto;

  @ApiPropertyOptional({ type: SitemapRuleInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SitemapRuleInputDto)
  brands?: SitemapRuleInputDto;
}

/** Send only what changes, at any depth. */
export class UpdateSeoConfigDto {
  @ApiPropertyOptional({ type: SeoSiteInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SeoSiteInputDto)
  site?: SeoSiteInputDto;

  @ApiPropertyOptional({ type: SeoSocialInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SeoSocialInputDto)
  social?: SeoSocialInputDto;

  @ApiPropertyOptional({
    example: 'User-agent: *\nAllow: /',
    description:
      'Served as robots.txt. A Sitemap line is added when there is none and canonicalDomain is set.',
    maxLength: 10000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  robotsTxt?: string;

  @ApiPropertyOptional({ type: SitemapRulesInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SitemapRulesInputDto)
  sitemapRules?: SitemapRulesInputDto;
}

// ----------------------------------------------------------------- output

export class SeoSiteDto {
  @ApiProperty() siteName!: string;
  @ApiProperty({ type: String, nullable: true }) canonicalDomain!:
    string | null;
  @ApiProperty() titleTemplate!: string;
  @ApiProperty({ type: String, nullable: true }) defaultMetaDescription!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) googleVerificationCode!:
    string | null;
}

export class SeoSocialDto {
  @ApiProperty({ type: String, nullable: true }) ogImageFileId!: string | null;
  @ApiProperty({ type: String, nullable: true }) ogImageUrl!: string | null;
  @ApiProperty() ogTitleTemplate!: string;
  @ApiProperty({ type: String, nullable: true }) twitterHandle!: string | null;
}

export class SitemapRuleDto {
  @ApiProperty() include!: boolean;
  @ApiProperty({ example: '/product/{slug}' }) pathTemplate!: string;
  @ApiProperty({ example: 0.8 }) priority!: number;
  @ApiProperty({ enum: CHANGE_FREQUENCIES }) changeFrequency!: ChangeFrequency;
}

export class SitemapRulesDto {
  @ApiProperty({ type: SitemapRuleDto }) products!: SitemapRuleDto;
  @ApiProperty({ type: SitemapRuleDto }) categories!: SitemapRuleDto;
  @ApiProperty({ type: SitemapRuleDto }) brands!: SitemapRuleDto;
}

export class StorefrontRefDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'tekzo' }) slug!: string;
  @ApiProperty() name!: string;
}

export class SeoConfigDto {
  @ApiProperty({ type: StorefrontRefDto }) storefront!: StorefrontRefDto;
  @ApiProperty({ type: SeoSiteDto }) site!: SeoSiteDto;
  @ApiProperty({ type: SeoSocialDto }) social!: SeoSocialDto;
  @ApiProperty() robotsTxt!: string;
  @ApiProperty({ type: SitemapRulesDto }) sitemapRules!: SitemapRulesDto;
  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'null: never saved, these are the defaults',
  })
  updatedAt!: Date | null;
}

// ------------------------------------------------------------- meta list

export const META_ENTITY_TYPES = [
  'PRODUCT',
  'CATEGORY',
  'BRAND',
  'PAGE',
] as const;
export type MetaEntityType = (typeof META_ENTITY_TYPES)[number];

export class SeoMetaQueryDto {
  @ApiProperty({ enum: META_ENTITY_TYPES })
  @IsIn(META_ENTITY_TYPES)
  entityType!: MetaEntityType;

  @ApiPropertyOptional({ description: 'Name or slug' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @Type(() => Number)
  @IsOptional()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: MAX_LIMIT })
  @Type(() => Number)
  @IsOptional()
  @Min(1)
  @Max(MAX_LIMIT)
  limit: number = 20;
}

export class SeoMetaRowDto {
  @ApiProperty({ enum: META_ENTITY_TYPES }) entityType!: MetaEntityType;
  @ApiProperty() entityId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '/product/iphone-16',
    description:
      "Its path on the store, from the store's sitemap rules; null for CMS pages",
  })
  path!: string | null;
  @ApiProperty({ description: 'Shown on the storefront' }) isActive!: boolean;
  @ApiProperty({
    type: RefDto,
    nullable: true,
    description: 'Products only',
  })
  category!: RefDto | null;
  @ApiProperty({
    type: RefDto,
    nullable: true,
    description: 'Products that have one',
  })
  brand!: RefDto | null;
  @ApiProperty({
    type: SeoFieldsDto,
    description: 'What the store shows: its own values over the shared ones',
  })
  seo!: SeoFieldsDto;
  @ApiProperty({
    description:
      'The store has values of its own. Always true for CMS pages, which belong to one store.',
  })
  hasOwn!: boolean;
}

export class SeoMetaListDto {
  @ApiProperty({ type: [SeoMetaRowDto] }) items!: SeoMetaRowDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

// --------------------------------------------------------------- sitemap

export class SitemapUrlDto {
  @ApiProperty({ example: '/product/iphone-16' }) path!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'null until canonicalDomain is set',
  })
  loc!: string | null;
  @ApiProperty() lastmod!: Date;
  @ApiProperty({ enum: SITEMAP_SOURCES }) source!: SitemapSource;
}

export class SitemapPreviewDto {
  @ApiProperty({
    ...enumCountsProperty(
      SITEMAP_SOURCES,
      'URLs per source, after the include switches',
    ),
    example: { products: 120, categories: 14, brands: 9 },
  })
  counts!: Record<SitemapSource, number>;
  @ApiProperty() total!: number;
  @ApiProperty({ description: 'Sitemap files: one per 50,000 URLs' })
  files!: number;
  @ApiProperty({ type: [SitemapUrlDto], description: 'The first 100' })
  urls!: SitemapUrlDto[];
  @ApiProperty({
    type: [String],
    description:
      'What keeps the sitemap from being served, e.g. no canonicalDomain',
  })
  warnings!: string[];
}

// ---------------------------------------------------------------- public

export class StoreSeoQueryDto {
  @ApiProperty({ example: 'tekzo', description: "The online store's slug" })
  @IsString()
  @MaxLength(255)
  store!: string;

  @ApiPropertyOptional({
    example: 'about-us',
    description: "A CMS page's slug: adds that page's meta",
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  page?: string;
}

export class SitemapQueryDto {
  @ApiProperty({ example: 'tekzo' })
  @IsString()
  @MaxLength(255)
  store!: string;

  @ApiPropertyOptional({
    minimum: 1,
    description:
      'Past 50,000 URLs, sitemap.xml is an index of /sitemap-N.xml on the store; serve those from ?part=N',
  })
  @Type(() => Number)
  @IsOptional()
  @Min(1)
  part?: number;
}

export class PublicSocialDto {
  @ApiProperty({ type: String, nullable: true }) ogImageUrl!: string | null;
  @ApiProperty() ogTitleTemplate!: string;
  @ApiProperty({ type: String, nullable: true }) twitterHandle!: string | null;
}

export class PublicPageSeoDto {
  @ApiProperty() slug!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: String, nullable: true }) metaTitle!: string | null;
  @ApiProperty({ type: String, nullable: true }) metaDescription!:
    string | null;
  @ApiProperty({ type: [String] }) tags!: string[];
}

export class StoreSeoDto {
  @ApiProperty({ type: SeoSiteDto }) site!: SeoSiteDto;
  @ApiProperty({ type: PublicSocialDto }) social!: PublicSocialDto;
  @ApiProperty({
    type: PublicPageSeoDto,
    nullable: true,
    description: 'The page asked for; null when there is no such page',
  })
  page!: PublicPageSeoDto | null;
}
