import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { trim } from './money-entry.dto.js';

export class CreateMoneyCategoryDto {
  @ApiProperty({
    example: 'Shop rent',
    maxLength: 150,
    description: 'Unique, upper and lower case alike',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({
    default: true,
    description: 'false closes it: nothing new is booked to it',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateMoneyCategoryDto extends PartialType(
  CreateMoneyCategoryDto,
  UPDATE_DTO_OPTIONS,
) {}

export class MoneyCategoryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '5900-0003', description: 'Its account' })
  code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) logoUrl!: string | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({ description: 'Entries booked to it, deleted ones left out' })
  entryCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class MoneyCategoryListDto implements PaginatedResult<MoneyCategoryDto> {
  @ApiProperty({ type: [MoneyCategoryDto] }) items!: MoneyCategoryDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
