import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { IsPercent } from '../../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import {
  toBoolean,
  trim,
  trimToNull,
} from '../../catalog/dto/catalog-fields.js';

export class CreateCarePlanDto {
  @ApiProperty({ example: 'Screen Care 1 Year' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiProperty({
    example: '5',
    description:
      "Its price as a percentage of the item's price, 1 to 100 (Laravel value)",
  })
  @IsPercent()
  percent!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCarePlanDto extends PartialType(
  CreateCarePlanDto,
  UPDATE_DTO_OPTIONS,
) {}

export class CarePlanListQueryDto extends PaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class ProductCarePlansDto {
  @ApiProperty({
    type: [String],
    description:
      'The care plans offered with the product, in order; [] for none',
  })
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  carePlanIds!: string[];
}

export class CarePlanDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ example: '5.00' })
  percent!: string;

  @ApiProperty({ type: String, nullable: true })
  description!: string | null;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Public link; set with PUT /care-plans/{id}/image',
  })
  imageUrl!: string | null;

  @ApiProperty({ description: 'Products that offer it' })
  productCount!: number;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class CarePlanListDto implements PaginatedResult<CarePlanDto> {
  @ApiProperty({ type: [CarePlanDto] })
  items!: CarePlanDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
