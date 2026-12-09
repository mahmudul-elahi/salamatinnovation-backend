import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { LeaveAccrual, LeaveDuration, LeaveStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { IsDay, UserRefDto } from '../../accounting/dto/common.dto.js';
import { LinkedFileDto } from '../../after-sales/dto/after-sales.dto.js';
import { AttendanceEmployeeDto } from '../../attendance/dto/attendance.dto.js';
import { TIME_OF_DAY_PATTERN } from '../../employees/work-shift-time.js';
import { toNote } from '../../finance/dto/money-entry.dto.js';

const ACCRUAL = { enum: LeaveAccrual, enumName: 'LeaveAccrual' } as const;
const DURATION = { enum: LeaveDuration, enumName: 'LeaveDuration' } as const;
const STATUS = { enum: LeaveStatus, enumName: 'LeaveStatus' } as const;
const TEXT = { type: String, nullable: true } as const;

export class CreateLeaveTypeDto {
  @ApiProperty({ example: 'Casual leave', maxLength: 100 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty()
  @IsBoolean()
  isPaid!: boolean;

  @ApiPropertyOptional({
    ...ACCRUAL,
    default: LeaveAccrual.MONTHLY,
    description: 'Whether `days` are granted each month or each leave year',
  })
  @IsOptionalNotNull()
  @IsEnum(LeaveAccrual)
  accrual?: LeaveAccrual;

  @ApiProperty({
    example: 1.5,
    description: 'An unpaid type with 0 days has no limit',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(366)
  days!: number;

  @ApiPropertyOptional({
    default: false,
    description: 'What is left moves to the next leave year',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  carryForward?: boolean;

  @ApiPropertyOptional({
    default: false,
    description: 'Less in the period someone joins, nothing before it',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  prorate?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isEnabled?: boolean;
}

export class UpdateLeaveTypeDto extends PartialType(
  CreateLeaveTypeDto,
  UPDATE_DTO_OPTIONS,
) {}

export class LeaveTypeDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() isPaid!: boolean;
  @ApiProperty(ACCRUAL) accrual!: LeaveAccrual;
  @ApiProperty() days!: number;
  @ApiProperty() carryForward!: boolean;
  @ApiProperty() prorate!: boolean;
  @ApiProperty() isEnabled!: boolean;
}

export class LeaveTypeListDto {
  @ApiProperty({ type: [LeaveTypeDto] }) items!: LeaveTypeDto[];
}

export class LeaveAllowanceDto {
  @ApiProperty({ type: LeaveTypeDto }) leaveType!: LeaveTypeDto;
  @ApiProperty({
    description: 'All granted this leave year, the next two included',
  })
  earned!: number;
  @ApiProperty({ description: 'From the leave year before' })
  carriedForward!: number;
  @ApiProperty({ description: 'By hand; can be negative' }) adjusted!: number;
  @ApiProperty({ description: 'Approved' }) used!: number;
  @ApiProperty({ description: 'Asked for, not decided' }) pending!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'earned - used - pending; null: no limit',
  })
  available!: number | null;
}

export class LeaveAllowancesDto {
  @ApiProperty({ example: '2026-01-01' }) yearStart!: string;
  @ApiProperty({ example: '2026-12-31' }) yearEnd!: string;
  @ApiProperty({ type: [LeaveAllowanceDto] }) items!: LeaveAllowanceDto[];
}

export class AdjustAllowanceDto {
  @ApiProperty({
    example: 2,
    description:
      'Days added to (or, below 0, taken from) what was earned this leave year. Replaces the last adjustment; 0 removes it.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(-366)
  @Max(366)
  days!: number;

  @ApiPropertyOptional({ ...TEXT, maxLength: 500, description: 'Why' })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class GrantResultDto {
  @ApiProperty({ description: 'Grants added' }) granted!: number;
  @ApiProperty({ description: 'Carried-over balances added or corrected' })
  carried!: number;
}

export class UpdateLeaveRequestDto {
  @ApiProperty()
  @IsUUID()
  leaveTypeId!: string;

  @ApiProperty({
    ...DURATION,
    description: 'HALF_DAY and HOURS count as half a day',
  })
  @IsEnum(LeaveDuration)
  duration!: LeaveDuration;

  @ApiProperty({ example: '2026-12-20' })
  @IsDay('startDate')
  startDate!: string;

  @ApiPropertyOptional({ ...TEXT, description: 'MULTI_DAY only: last day' })
  @IsOptional()
  @IsDay('endDate')
  endDate?: string | null;

  @ApiPropertyOptional({ ...TEXT, example: '10:00', description: 'HOURS only' })
  @IsOptional()
  @Matches(TIME_OF_DAY_PATTERN, { message: 'startTime must be HH:mm' })
  startTime?: string | null;

  @ApiPropertyOptional({ ...TEXT, example: '13:00', description: 'HOURS only' })
  @IsOptional()
  @Matches(TIME_OF_DAY_PATTERN, { message: 'endTime must be HH:mm' })
  endTime?: string | null;

  @ApiPropertyOptional({ ...TEXT, maxLength: 1000 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class CreateLeaveRequestDto extends UpdateLeaveRequestDto {
  @ApiPropertyOptional({
    description: 'Someone else (needs leave:write); default yourself',
  })
  @IsOptionalNotNull()
  @IsUUID()
  employeeId?: string;
}

export class ReviewLeaveDto {
  @ApiProperty(STATUS)
  @IsEnum(LeaveStatus)
  status!: LeaveStatus;

  @ApiPropertyOptional({ ...TEXT, maxLength: 1000 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  comment?: string | null;
}

export class OwnLeaveQueryDto extends PaginationDto {
  @ApiPropertyOptional(STATUS)
  @IsOptional()
  @IsEnum(LeaveStatus)
  status?: LeaveStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  leaveTypeId?: string;

  @ApiPropertyOptional({ description: 'Leave that ends on or after this day' })
  @IsOptional()
  @IsDay('from')
  from?: string;

  @ApiPropertyOptional({ description: 'Leave that starts by this day' })
  @IsOptional()
  @IsDay('to')
  to?: string;
}

export class LeaveQueryDto extends OwnLeaveQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;
}

class LeaveTypeRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() isPaid!: boolean;
}

export class LeaveRequestDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: AttendanceEmployeeDto })
  employee!: AttendanceEmployeeDto;
  @ApiProperty({ type: LeaveTypeRefDto }) leaveType!: LeaveTypeRefDto;
  @ApiProperty(DURATION) duration!: LeaveDuration;
  @ApiProperty({ example: '2026-12-20' }) startDate!: string;
  @ApiProperty({ example: '2026-12-22' }) endDate!: string;
  @ApiProperty(TEXT) startTime!: string | null;
  @ApiProperty(TEXT) endTime!: string | null;
  @ApiProperty({ description: 'Without days off and holidays' }) days!: number;
  @ApiProperty(TEXT) note!: string | null;
  @ApiProperty(STATUS) status!: LeaveStatus;
  @ApiProperty(TEXT) comment!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  reviewedBy!: UserRefDto | null;
  @ApiProperty({ type: Date, nullable: true }) reviewedAt!: Date | null;
  @ApiProperty({ type: [LinkedFileDto] }) attachments!: LinkedFileDto[];
  @ApiProperty() createdAt!: Date;
}

export class LeaveRequestListDto {
  @ApiProperty({ type: [LeaveRequestDto] }) items!: LeaveRequestDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class LeaveCountsDto {
  @ApiProperty() pending!: number;
  @ApiProperty() approved!: number;
  @ApiProperty() rejected!: number;
  @ApiProperty() cancelled!: number;
}

export class LeaveSummaryDto {
  @ApiProperty({ example: '2026-12' }) month!: string;
  @ApiProperty({ type: LeaveCountsDto }) counts!: LeaveCountsDto;
  @ApiProperty({ type: [LeaveRequestDto] }) requests!: LeaveRequestDto[];
}
