import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { UPDATE_DTO_OPTIONS } from '../../../common/validation/optional-not-null.js';
import { TIME_OF_DAY_PATTERN } from '../work-shift-time.js';

const FixedTime = (field: string, example: string, description: string) =>
  applyDecorators(
    ApiPropertyOptional({ type: String, nullable: true, example, description }),
    IsOptional(),
    Matches(TIME_OF_DAY_PATTERN, {
      message: `${field} must be HH:mm (00:00-23:59)`,
    }),
  );

export class CreateBreakTimeDto {
  @ApiProperty({ example: 'Lunch' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({
    example: 30,
    description:
      'How long the break may last, in minutes (1 to 480). Required, unless startTime and endTime say it',
  })
  @ValidateIf(
    (dto: CreateBreakTimeDto) =>
      dto.durationMinutes !== undefined || !dto.startTime,
  )
  @IsInt()
  @Min(1)
  @Max(480)
  durationMinutes?: number;

  @FixedTime(
    'startTime',
    '13:00',
    'With endTime: a fixed break, the same time for everyone, once per shift. It is paid: punching out for it does not take it off the worked time. null for both: taken at any time',
  )
  startTime?: string | null;

  @FixedTime('endTime', '14:00', 'An endTime before startTime is the next day')
  endTime?: string | null;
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
  @ApiProperty({ type: String, nullable: true, example: '13:00' })
  startTime!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '14:00' })
  endTime!: string | null;
  @ApiProperty({ description: 'Work shifts that offer this break' })
  workShiftCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class BreakTimeListDto implements PaginatedResult<BreakTimeDto> {
  @ApiProperty({ type: [BreakTimeDto] }) items!: BreakTimeDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
