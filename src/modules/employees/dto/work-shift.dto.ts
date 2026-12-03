import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Weekday, WorkShiftType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { TIME_OF_DAY_PATTERN } from '../work-shift-time.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const TIME_DESCRIPTION =
  '24-hour HH:mm, local time at the branch. An endTime before startTime means the shift ends the next day.';

/** The hours of a SCHEDULED shift on one weekday. */
export class WorkShiftDayDto {
  @ApiProperty({ enum: Weekday, enumName: 'Weekday' })
  @IsEnum(Weekday)
  weekday!: Weekday;

  @ApiProperty({ example: '10:00', description: TIME_DESCRIPTION })
  @Matches(TIME_OF_DAY_PATTERN, {
    message: 'startTime must be HH:mm (00:00-23:59)',
  })
  startTime!: string;

  @ApiProperty({ example: '18:00', description: TIME_DESCRIPTION })
  @Matches(TIME_OF_DAY_PATTERN, {
    message: 'endTime must be HH:mm (00:00-23:59)',
  })
  endTime!: string;
}

const isRegular = (o: { type?: WorkShiftType }) =>
  o.type === undefined || o.type === WorkShiftType.REGULAR;

export class CreateWorkShiftDto {
  @ApiProperty({ example: 'Morning' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({
    enum: WorkShiftType,
    enumName: 'WorkShiftType',
    default: WorkShiftType.REGULAR,
    description:
      'REGULAR: the same startTime and endTime every working day. SCHEDULED: hours per weekday in `days`.',
  })
  @IsOptionalNotNull()
  @IsEnum(WorkShiftType)
  type?: WorkShiftType;

  @ApiPropertyOptional({
    example: '08:00',
    description: `REGULAR shifts only (required for them). ${TIME_DESCRIPTION}`,
  })
  @ValidateIf(isRegular)
  @Matches(TIME_OF_DAY_PATTERN, {
    message: 'startTime must be HH:mm (00:00-23:59)',
  })
  startTime?: string;

  @ApiPropertyOptional({
    example: '16:00',
    description: `REGULAR shifts only (required for them). ${TIME_DESCRIPTION}`,
  })
  @ValidateIf(isRegular)
  @Matches(TIME_OF_DAY_PATTERN, {
    message: 'endTime must be HH:mm (00:00-23:59)',
  })
  endTime?: string;

  @ApiPropertyOptional({
    type: [WorkShiftDayDto],
    description:
      'SCHEDULED shifts only (at least one day): the hours of each working weekday; a weekday left out has no hours.',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => WorkShiftDayDto)
  days?: WorkShiftDayDto[];

  @ApiPropertyOptional({
    enum: Weekday,
    enumName: 'Weekday',
    isArray: true,
    example: ['FRIDAY'],
    description: 'Days off every week',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayUnique()
  @IsEnum(Weekday, { each: true })
  weekendDays?: Weekday[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Breaks staff on this shift may take, from GET /break-times',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  breakTimeIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'Departments whose employees work this shift when they have none of their own',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  departmentIds?: string[];

  @ApiPropertyOptional({ example: 'Opening shift' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;
}

/**
 * Send only what changes. Lists (days, weekendDays, breakTimeIds,
 * departmentIds) replace the current ones. Changing the type needs the new
 * type's hours: startTime and endTime for REGULAR, days for SCHEDULED.
 */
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

  @ApiPropertyOptional({ enum: WorkShiftType, enumName: 'WorkShiftType' })
  @IsOptional()
  @IsEnum(WorkShiftType)
  type?: WorkShiftType;

  @ApiPropertyOptional({ description: 'Shifts of this department' })
  @IsOptional()
  @IsUUID()
  departmentId?: string;
}

/** A shift as shown on an employee. */
export class WorkShiftRefDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'Morning' }) name!: string;
  @ApiProperty({ enum: WorkShiftType, enumName: 'WorkShiftType' })
  type!: WorkShiftType;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '08:00',
    description: 'null for SCHEDULED shifts (see days)',
  })
  startTime!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, example: '16:00' })
  endTime!: string | null;
}

export class WorkShiftDayViewDto extends WorkShiftDayDto {
  @ApiProperty({ example: 480 }) durationMinutes!: number;
  @ApiProperty() crossesMidnight!: boolean;
}

class NamedRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class WorkShiftBreakRefDto extends NamedRefDto {
  @ApiProperty({ example: 30 }) durationMinutes!: number;
}

export class WorkShiftDto extends WorkShiftRefDto {
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 480,
    description: 'Length of a working day in minutes; null for SCHEDULED',
  })
  durationMinutes!: number | null;
  @ApiPropertyOptional({
    type: Boolean,
    nullable: true,
    description: 'True when the shift ends the next day; null for SCHEDULED',
  })
  crossesMidnight!: boolean | null;
  @ApiProperty({
    type: [WorkShiftDayViewDto],
    description: 'SCHEDULED only: hours per weekday, Sunday first',
  })
  days!: WorkShiftDayViewDto[];
  @ApiProperty({ enum: Weekday, enumName: 'Weekday', isArray: true })
  weekendDays!: Weekday[];
  @ApiProperty({
    example: 2880,
    description: 'Scheduled minutes in a whole week, weekend days excluded',
  })
  weeklyMinutes!: number;
  @ApiProperty({ type: [WorkShiftBreakRefDto] })
  breakTimes!: WorkShiftBreakRefDto[];
  @ApiProperty({
    type: [NamedRefDto],
    description: 'Departments that work it by default',
  })
  departments!: NamedRefDto[];
  @ApiPropertyOptional({ type: String, nullable: true })
  description!: string | null;
  @ApiProperty({
    description: 'Employees (not deleted) with this as their own shift',
  })
  employeeCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class WorkShiftListDto implements PaginatedResult<WorkShiftDto> {
  @ApiProperty({ type: [WorkShiftDto] }) items!: WorkShiftDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
