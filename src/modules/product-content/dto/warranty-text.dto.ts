import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { toBoolean, trim } from '../../catalog/dto/catalog-fields.js';

export class CreateWarrantyTextDto {
  @ApiProperty({ example: 'Keep the box and the invoice for a claim.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  text!: string;

  @ApiPropertyOptional({
    default: true,
    description:
      'Off: the website shows the product’s own warrantyText instead. Products keep the link.',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateWarrantyTextDto extends PartialType(
  CreateWarrantyTextDto,
  UPDATE_DTO_OPTIONS,
) {}

export class WarrantyTextListQueryDto extends PaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class WarrantyTextDto {
  @ApiProperty() id!: string;
  @ApiProperty() text!: string;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({ description: 'Products that show it, without deleted ones' })
  productCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class WarrantyTextListDto implements PaginatedResult<WarrantyTextDto> {
  @ApiProperty({ type: [WarrantyTextDto] }) items!: WarrantyTextDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
