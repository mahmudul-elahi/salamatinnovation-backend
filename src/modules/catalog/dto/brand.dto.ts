import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import {
  SlugField,
  TagsField,
  toBoolean,
  trim,
  trimToNull,
} from './catalog-fields.js';

const APP_URL = { require_protocol: true, protocols: ['http', 'https'] };

export class CreateBrandDto {
  @ApiProperty({ example: 'Samsung' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @SlugField()
  slug?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Do what you can’t',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  tagline?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'SEO title',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'SEO description',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string | null;

  @TagsField()
  tags?: string[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example:
      'https://play.google.com/store/apps/details?id=com.samsung.android.app.shealth',
    description: 'Android app link (Laravel android_app)',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsUrl(APP_URL)
  @MaxLength(255)
  androidAppUrl?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'https://apps.apple.com/app/samsung-health/id1224541484',
    description: 'iOS app link (Laravel ios_app)',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsUrl(APP_URL)
  @MaxLength(255)
  iosAppUrl?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

/** Send only what changes. */
export class UpdateBrandDto extends PartialType(
  CreateBrandDto,
  UPDATE_DTO_OPTIONS,
) {}

export class BrandStatusDto {
  @ApiProperty()
  @IsBoolean()
  isActive!: boolean;
}

export class BrandOrderDto {
  @ApiProperty({
    type: [String],
    description:
      'Brand IDs in their new order; brands left out come after them in their old order',
  })
  @IsArray()
  @ArrayMaxSize(2000)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids!: string[];
}

export const BRAND_SORT_FIELDS = ['name', 'sortOrder', 'createdAt'] as const;

export class BrandListQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    enum: BRAND_SORT_FIELDS,
    description: 'Default: in their order (sortOrder)',
  })
  @IsOptional()
  @IsIn(BRAND_SORT_FIELDS)
  override sortBy?: (typeof BRAND_SORT_FIELDS)[number] = undefined;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class BrandDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ type: String, nullable: true })
  tagline!: string | null;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty({ type: String, nullable: true })
  description!: string | null;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty({ type: String, nullable: true })
  androidAppUrl!: string | null;

  @ApiProperty({ type: String, nullable: true })
  iosAppUrl!: string | null;

  @ApiProperty({ type: String, nullable: true })
  logoUrl!: string | null;

  @ApiProperty({ type: String, nullable: true })
  secondaryLogoUrl!: string | null;

  @ApiProperty({ type: String, nullable: true })
  infoBannerUrl!: string | null;

  @ApiProperty({ type: String, nullable: true })
  shopBannerUrl!: string | null;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ description: 'Products of this brand (not deleted)' })
  productCount!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class BrandListDto implements PaginatedResult<BrandDto> {
  @ApiProperty({ type: [BrandDto] })
  items!: BrandDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
