import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ReviewStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';
import { IsDay, UserRefDto } from '../../accounting/dto/common.dto.js';
import { AttendanceEmployeeDto } from './attendance.dto.js';

const REVIEW = { enum: ReviewStatus, enumName: 'ReviewStatus' } as const;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const toText = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export class CreateShiftSwapDto {
  @ApiProperty({ example: '2027-01-04' })
  @IsDay('date')
  date!: string;

  @ApiPropertyOptional({
    description: 'Default yourself; someone else needs attendance:write',
  })
  @IsOptionalNotNull()
  @IsUUID()
  employeeId?: string;

  @ApiProperty({ description: 'Who they swap with' })
  @IsUUID()
  otherEmployeeId!: string;

  @ApiPropertyOptional({
    description:
      'The shift the employee gives away; needed only when their department has several and none is theirs',
  })
  @IsOptionalNotNull()
  @IsUUID()
  employeeShiftId?: string;

  @ApiPropertyOptional({ description: 'The same for the other employee' })
  @IsOptionalNotNull()
  @IsUUID()
  otherShiftId?: string;

  @ApiProperty({ maxLength: 1000 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class ReviewShiftSwapDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @Transform(toText)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string | null;
}

export class OwnShiftSwapQueryDto extends PaginationDto {
  @ApiPropertyOptional(REVIEW)
  @IsOptional()
  @IsEnum(ReviewStatus)
  status?: ReviewStatus;

  @ApiPropertyOptional({ example: '2027-01-01', description: 'From this day' })
  @IsOptional()
  @IsDay('from')
  from?: string;

  @ApiPropertyOptional({ example: '2027-01-31', description: 'To this day' })
  @IsOptional()
  @IsDay('to')
  to?: string;
}

export class ShiftSwapQueryDto extends OwnShiftSwapQueryDto {
  @ApiPropertyOptional({ description: 'Swaps they take part in' })
  @IsOptional()
  @IsUUID()
  employeeId?: string;
}

export class SwapShiftDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'Showroom' }) name!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '10:00',
    description: 'On that day; null on a day off',
  })
  startTime!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '21:00' })
  endTime!: string | null;
}

export class ShiftSwapDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '2027-01-04' }) date!: string;
  @ApiProperty({ type: AttendanceEmployeeDto })
  employee!: AttendanceEmployeeDto;
  @ApiProperty({
    type: SwapShiftDto,
    description: 'Their usual shift; the other employee works it that day',
  })
  employeeShift!: SwapShiftDto;
  @ApiProperty({ type: AttendanceEmployeeDto })
  otherEmployee!: AttendanceEmployeeDto;
  @ApiProperty({
    type: SwapShiftDto,
    description: 'Their usual shift; the employee works it that day',
  })
  otherShift!: SwapShiftDto;
  @ApiProperty() reason!: string;
  @ApiProperty(REVIEW) status!: ReviewStatus;
  @ApiProperty({ type: String, nullable: true }) comment!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  requestedBy!: UserRefDto | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  reviewedBy!: UserRefDto | null;
  @ApiProperty({ type: Date, nullable: true }) reviewedAt!: Date | null;
  @ApiProperty() createdAt!: Date;
}

export class ShiftSwapListDto implements PaginatedResult<ShiftSwapDto> {
  @ApiProperty({ type: [ShiftSwapDto] }) items!: ShiftSwapDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
