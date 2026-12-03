import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { UPDATE_DTO_OPTIONS } from '../../../common/validation/optional-not-null.js';

export class CreateBreakTimeDto {
  @ApiProperty({ example: 'Lunch' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    example: 30,
    description: 'How long the break may last, in minutes (1 to 480)',
  })
  @IsInt()
  @Min(1)
  @Max(480)
  durationMinutes!: number;
}

export class UpdateBreakTimeDto extends PartialType(
  CreateBreakTimeDto,
  UPDATE_DTO_OPTIONS,
) {}

export const BREAK_TIME_SORT_FIELDS = [
  'name',
  'durationMinutes',
  'createdAt',
] as const;

export class BreakTimeListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: BREAK_TIME_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(BREAK_TIME_SORT_FIELDS)
  override sortBy?: (typeof BREAK_TIME_SORT_FIELDS)[number] = undefined;
}

export class BreakTimeDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'Lunch' }) name!: string;
  @ApiProperty({ example: 30 }) durationMinutes!: number;
  @ApiProperty({ description: 'Work shifts that offer this break' })
  workShiftCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class BreakTimeListDto implements PaginatedResult<BreakTimeDto> {
  @ApiProperty({ type: [BreakTimeDto] }) items!: BreakTimeDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
