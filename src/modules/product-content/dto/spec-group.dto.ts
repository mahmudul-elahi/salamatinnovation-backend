import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { plainToInstance, Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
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
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';
import { trim } from '../../catalog/dto/catalog-fields.js';

export class SpecItemInputDto {
  @ApiPropertyOptional({
    description: 'An existing item to keep or rename; left out for a new one',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Resolution' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;
}

/** Items may be sent as plain strings (Laravel `values`). */
const toItemInputs = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((item: unknown) =>
        plainToInstance(
          SpecItemInputDto,
          typeof item === 'string' ? { name: item } : item,
        ),
      )
    : value;

export class CreateSpecGroupDto {
  @ApiProperty({ example: 'Display' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiPropertyOptional({
    type: [SpecItemInputDto],
    description:
      'Its items in display order, e.g. Size, Resolution. Plain strings are accepted.',
  })
  @IsOptional()
  @Transform(toItemInputs)
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  items?: SpecItemInputDto[];
}

export class UpdateSpecGroupDto {
  @ApiPropertyOptional({ example: 'Display' })
  @IsOptionalNotNull()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({
    type: [SpecItemInputDto],
    description:
      'Replaces the item list: items are matched by ID, else by name; items left out are deleted (refused while a product specification uses one).',
  })
  @IsOptionalNotNull()
  @Transform(toItemInputs)
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  items?: SpecItemInputDto[];
}

export class SpecGroupOrderDto {
  @ApiProperty({
    type: [String],
    description:
      'Group IDs in their new order; groups left out keep their order after these',
  })
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids!: string[];
}

export class SpecGroupListQueryDto extends PaginationDto {}

export class SpecItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty({ description: 'Product specification rows that use it' })
  specCount!: number;
}

export class SpecGroupDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty({ type: [SpecItemDto] })
  items!: SpecItemDto[];

  @ApiProperty({ description: 'Product specification rows in this group' })
  specCount!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class SpecGroupListDto implements PaginatedResult<SpecGroupDto> {
  @ApiProperty({ type: [SpecGroupDto] })
  items!: SpecGroupDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
