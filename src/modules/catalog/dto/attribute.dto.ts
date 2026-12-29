import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { plainToInstance, Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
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
import { toBoolean, trim, trimToNull } from './catalog-fields.js';

export class AttributeValueInputDto {
  @ApiPropertyOptional({
    description: 'An existing value to keep or rename; left out for a new one',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: '128GB' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  value!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '#1C1C1E',
    description: 'For colour attributes: the swatch colour',
  })
  @Transform(({ value }: { value: unknown }) => {
    const text = trimToNull({ value });
    return typeof text === 'string' ? text.toUpperCase() : text;
  })
  @IsOptional()
  @Matches(/^#[0-9A-F]{6}$/, { message: 'colorHex must look like #1C1C1E' })
  colorHex?: string | null;
}

/**
 * Plain strings are accepted for values, as Laravel took them. A transform
 * replaces what @Type() would do, so each item becomes the class here.
 */
const toValueInputs = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((item: unknown) =>
        plainToInstance(
          AttributeValueInputDto,
          typeof item === 'string' ? { value: item } : item,
        ),
      )
    : value;

export class CreateAttributeDto {
  @ApiProperty({ example: 'Storage' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({
    description:
      'Its values are colours (swatches, images per colour). Default: true when the name is Color or Colour.',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isColor?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({
    type: [AttributeValueInputDto],
    description:
      'The values in display order. Plain strings are accepted. On edit the list replaces the old one: values left out are deleted (refused while a variant uses one).',
  })
  @Transform(toValueInputs)
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  values!: AttributeValueInputDto[];
}

export class UpdateAttributeDto extends PartialType(
  CreateAttributeDto,
  UPDATE_DTO_OPTIONS,
) {}

export class AttributeListQueryDto extends PaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Colour attributes only, or none' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isColor?: boolean;
}

export class AttributeValueDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  value!: string;

  @ApiProperty({ type: String, nullable: true })
  colorHex!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Public link; set with PUT /attributes/{id}/values/{valueId}/image',
  })
  imageUrl!: string | null;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty({ description: 'Variants that have this value' })
  variantCount!: number;
}

export class AttributeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  isColor!: boolean;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ type: [AttributeValueDto] })
  values!: AttributeValueDto[];

  @ApiProperty({ description: 'Products whose variants differ by it' })
  productCount!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class AttributeListDto implements PaginatedResult<AttributeDto> {
  @ApiProperty({ type: [AttributeDto] })
  items!: AttributeDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
