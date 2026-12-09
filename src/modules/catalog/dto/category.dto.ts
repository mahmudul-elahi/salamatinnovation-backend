import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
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

export class CreateCategoryDto {
  @ApiProperty({ example: 'Smartphones' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The parent category; null or left out for a top-level one',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @SlugField()
  slug?: string;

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
    default: true,
    description: 'Shown in pickers and on the storefront',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

/** Send only what changes. */
export class UpdateCategoryDto extends PartialType(
  CreateCategoryDto,
  UPDATE_DTO_OPTIONS,
) {}

export class CategoryStatusDto {
  @ApiProperty()
  @IsBoolean()
  isActive!: boolean;
}

export const CATEGORY_SORT_FIELDS = ['name', 'sortOrder', 'createdAt'] as const;

export class CategoryListQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    enum: CATEGORY_SORT_FIELDS,
    description: 'Default: newest first',
  })
  @IsOptional()
  @IsIn(CATEGORY_SORT_FIELDS)
  override sortBy?: (typeof CATEGORY_SORT_FIELDS)[number] = undefined;

  @ApiPropertyOptional({
    description: 'Children of this category; "root" for top-level ones',
  })
  @IsOptional()
  @IsString()
  parentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

/** One category in a reordered tree; its place gives its parent and order. */
export class CategoryOrderNodeDto {
  @ApiProperty()
  @IsUUID()
  id!: string;

  @ApiPropertyOptional({
    type: () => [CategoryOrderNodeDto],
    description: 'Its sub-categories in order',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => CategoryOrderNodeDto)
  children?: CategoryOrderNodeDto[];
}

export class CategoryOrderDto {
  @ApiProperty({
    type: [CategoryOrderNodeDto],
    description:
      'Top-level categories in order, each with its children. Categories left out keep their place.',
  })
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => CategoryOrderNodeDto)
  items!: CategoryOrderNodeDto[];
}

export class CategoryRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class CategoryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  parentId!: string | null;

  @ApiProperty({ type: CategoryRefDto, nullable: true })
  parent!: CategoryRefDto | null;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty({ type: String, nullable: true })
  description!: string | null;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty({ type: String, nullable: true })
  logoUrl!: string | null;

  @ApiProperty({ type: String, nullable: true })
  secondaryLogoUrl!: string | null;

  @ApiProperty({ type: String, nullable: true })
  bannerUrl!: string | null;

  @ApiProperty({ type: String, nullable: true })
  infoBannerUrl!: string | null;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ description: 'Products directly in it (not deleted)' })
  productCount!: number;

  @ApiProperty()
  childCount!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class CategoryListDto implements PaginatedResult<CategoryDto> {
  @ApiProperty({ type: [CategoryDto] })
  items!: CategoryDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class CategoryTreeNodeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ type: String, nullable: true })
  logoUrl!: string | null;

  @ApiProperty()
  productCount!: number;

  @ApiProperty({ type: () => [CategoryTreeNodeDto] })
  children!: CategoryTreeNodeDto[];
}

export class CategoryTreeDto {
  @ApiProperty({ type: [CategoryTreeNodeDto] })
  items!: CategoryTreeNodeDto[];
}
