import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SeoEntityType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { TagsField, trimToNull } from '../../catalog/dto/catalog-fields.js';

/** `product`, `category`, `brand` or `pre-owned` in the URL. */
export const toSeoEntityType = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.toUpperCase().replace('-', '_') : value;

export class SeoParamsDto {
  @ApiProperty({ enum: ['product', 'category', 'brand', 'pre-owned'] })
  @Transform(toSeoEntityType)
  @IsEnum(SeoEntityType, {
    message: 'entityType must be product, category, brand or pre-owned',
  })
  entityType!: SeoEntityType;

  @ApiProperty({
    description:
      'The product, category or brand ID; for pre-owned, the product ID',
  })
  @IsUUID()
  entityId!: string;
}

export class SeoStorefrontQueryDto {
  @ApiPropertyOptional({
    description:
      'An online store (ONLINE branch); left out for the shared values every store falls back on',
  })
  @IsOptional()
  @IsUUID()
  storefrontId?: string;
}

export class UpdateSeoDto {
  @ApiPropertyOptional({
    description:
      'An online store (ONLINE branch) whose own values these are; left out or null for the shared values',
    type: String,
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  storefrontId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Samsung Galaxy S24 price in Bangladesh',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  metaTitle?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  metaDescription?: string | null;

  @TagsField()
  tags?: string[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'HTML from the editor, shown on the product, category or brand page',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(200_000)
  longDescription?: string | null;
}

export class SeoFieldsDto {
  @ApiProperty({ type: String, nullable: true })
  metaTitle!: string | null;

  @ApiProperty({ type: String, nullable: true })
  metaDescription!: string | null;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty({ type: String, nullable: true })
  longDescription!: string | null;
}

export class SeoRowDto extends SeoFieldsDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null for the shared row',
  })
  storefrontId!: string | null;

  @ApiProperty()
  updatedAt!: Date;
}

export class SeoViewDto {
  @ApiProperty({ enum: SeoEntityType })
  entityType!: SeoEntityType;

  @ApiProperty()
  entityId!: string;

  @ApiProperty({ description: 'The record name (Laravel title)' })
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ type: String, nullable: true })
  storefrontId!: string | null;

  @ApiProperty({
    type: SeoRowDto,
    nullable: true,
    description: 'The values every store falls back on',
  })
  shared!: SeoRowDto | null;

  @ApiProperty({
    type: SeoRowDto,
    nullable: true,
    description:
      "The store's own values; null without storefrontId or when it has none",
  })
  storefront!: SeoRowDto | null;

  @ApiProperty({
    type: SeoFieldsDto,
    description:
      'What the store shows: its own value of each field, else the shared one',
  })
  effective!: SeoFieldsDto;
}
