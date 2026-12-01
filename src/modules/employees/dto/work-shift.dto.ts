import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { TIME_OF_DAY_PATTERN } from '../work-shift-time.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { UPDATE_DTO_OPTIONS } from '../../../common/validation/optional-not-null.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const TIME_DESCRIPTION =
  '24-hour HH:mm, local time at the branch. An endTime before startTime means the shift ends the next day.';

export class CreateWorkShiftDto {
  @ApiProperty({ example: 'Morning' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: '08:00', description: TIME_DESCRIPTION })
  @Matches(TIME_OF_DAY_PATTERN, {
    message: 'startTime must be HH:mm (00:00-23:59)',
  })
  startTime!: string;

  @ApiProperty({ example: '16:00', description: TIME_DESCRIPTION })
  @Matches(TIME_OF_DAY_PATTERN, {
    message: 'endTime must be HH:mm (00:00-23:59)',
  })
  endTime!: string;

  @ApiPropertyOptional({ example: 'Opening shift' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;
}

export class UpdateWorkShiftDto extends PartialType(
  CreateWorkShiftDto,
  UPDATE_DTO_OPTIONS,
) {}

export const WORK_SHIFT_SORT_FIELDS = [
  'name',
  'startTime',
  'createdAt',
] as const;

export class WorkShiftListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: WORK_SHIFT_SORT_FIELDS, default: 'startTime' })
  @IsOptional()
  @IsIn(WORK_SHIFT_SORT_FIELDS)
  override sortBy?: (typeof WORK_SHIFT_SORT_FIELDS)[number] = undefined;
}

/** A shift as shown on an employee. */
export class WorkShiftRefDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'Morning' }) name!: string;
  @ApiProperty({ example: '08:00' }) startTime!: string;
  @ApiProperty({ example: '16:00' }) endTime!: string;
}

export class WorkShiftDto extends WorkShiftRefDto {
  @ApiProperty({ example: 480, description: 'Shift length in minutes' })
  durationMinutes!: number;
  @ApiProperty({ description: 'True when the shift ends the next day' })
  crossesMidnight!: boolean;
  @ApiPropertyOptional({ type: String, nullable: true })
  description!: string | null;
  @ApiProperty({ description: 'Employees (not deleted) on this shift' })
  employeeCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class WorkShiftListDto implements PaginatedResult<WorkShiftDto> {
  @ApiProperty({ type: [WorkShiftDto] }) items!: WorkShiftDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
