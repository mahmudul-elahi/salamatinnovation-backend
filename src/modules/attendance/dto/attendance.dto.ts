import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AttendanceMarkCode,
  AttendanceStatus,
  CorrectionType,
  PunchBehavior,
  ReviewStatus,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';
import {
  BranchRefDto,
  IsDay,
  UserRefDto,
} from '../../accounting/dto/common.dto.js';
import { TIME_OF_DAY_PATTERN } from '../../employees/work-shift-time.js';

const STATUS = {
  enum: AttendanceStatus,
  enumName: 'AttendanceStatus',
} as const;
const BEHAVIOR = { enum: PunchBehavior, enumName: 'PunchBehavior' } as const;
const REVIEW = { enum: ReviewStatus, enumName: 'ReviewStatus' } as const;
const TYPE = { enum: CorrectionType, enumName: 'CorrectionType' } as const;

/** Blanks clear a text field. */
const toText = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
/** Form fields arrive as text; a blank one was not filled in. */
const toNumber = ({ value }: { value: unknown }) => {
  if (value === '') return undefined;
  return typeof value === 'string' ? Number(value) : value;
};
const toBoolean = ({ value }: { value: unknown }) => {
  if (value === '') return undefined;
  return value === 'true' ? true : value === 'false' ? false : value;
};

const Text = (max: number, description?: string) =>
  applyDecorators(
    ApiPropertyOptional({
      type: String,
      nullable: true,
      maxLength: max,
      description,
    }),
    IsOptional(),
    Transform(toText),
    IsString(),
    MaxLength(max),
  );

const IsTime = (field: string) =>
  Matches(TIME_OF_DAY_PATTERN, { message: `${field} must be HH:mm` });

// ------------------------------------------------------------- self-service

export class PunchDto {
  @Text(500)
  note?: string | null;

  @ApiPropertyOptional({ example: 23.7925 })
  @IsOptional()
  @Transform(toNumber)
  @IsLatitude()
  latitude?: number;

  @ApiPropertyOptional({ example: 90.4078 })
  @IsOptional()
  @Transform(toNumber)
  @IsLongitude()
  longitude?: number;

  @Text(500, 'What the map service calls the place')
  address?: string | null;

  @Text(200, 'Why there are no coordinates, e.g. "denied"')
  locationError?: string | null;

  @ApiPropertyOptional({
    type: 'string',
    format: 'binary',
    description: 'With multipart/form-data: an image, at most 5 MB',
  })
  @IsOptional()
  selfie?: unknown;
}

export class PunchInDto extends PunchDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'One of today.workShifts; needed when there are several. Ignored after the first punch of the day.',
  })
  @IsOptional()
  @Transform(toText)
  @IsUUID()
  workShiftId?: string | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  workFromHome?: boolean;
}

export class StartBreakDto {
  @ApiProperty({ description: "One of the shift's breaks" })
  @IsUUID()
  breakTimeId!: string;
}

export class ShiftRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class BreakOptionDto extends ShiftRefDto {
  @ApiProperty() durationMinutes!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '13:00',
    description: 'A fixed break: the same time for everyone, paid',
  })
  startTime!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '14:00' })
  endTime!: string | null;
}

export class AttendanceBreakDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: BreakOptionDto, nullable: true })
  breakTime!: BreakOptionDto | null;
  @ApiProperty() startedAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) endedAt!: Date | null;
}

export class GeoSettingsDto {
  @ApiProperty({ enum: ['none', 'google', 'mapbox', 'ip'] })
  provider!: 'none' | 'google' | 'mapbox' | 'ip';
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The key the browser uses to name the place',
  })
  apiKey!: string | null;
}

export class TodayDto {
  @ApiProperty({ example: '2026-12-08' }) date!: string;
  @ApiProperty({ example: 'Asia/Dhaka' }) timeZone!: string;
  @ApiProperty() punchedIn!: boolean;
  @ApiProperty({ type: Date, nullable: true }) inAt!: Date | null;
  @ApiProperty() workFromHome!: boolean;
  @ApiProperty({ ...STATUS, nullable: true }) status!: AttendanceStatus | null;
  @ApiProperty({ ...BEHAVIOR, nullable: true }) behavior!: PunchBehavior | null;
  @ApiProperty({
    description: 'Finished sessions, and fixed breaks between them',
  })
  workedSeconds!: number;
  @ApiProperty({ description: 'Finished breaks' }) breakSeconds!: number;
  @ApiProperty({ type: AttendanceBreakDto, nullable: true })
  currentBreak!: AttendanceBreakDto | null;
  @ApiProperty({ type: [AttendanceBreakDto] }) breaks!: AttendanceBreakDto[];
  @ApiProperty({ type: [BreakOptionDto] }) breakOptions!: BreakOptionDto[];
  @ApiProperty({ type: ShiftRefDto, nullable: true })
  workShift!: ShiftRefDto | null;
  @ApiProperty({
    type: [ShiftRefDto],
    description: 'More than one: ask which before punching in',
  })
  workShifts!: ShiftRefDto[];
  @ApiProperty({ type: GeoSettingsDto }) geo!: GeoSettingsDto;
}

// ---------------------------------------------------------------- the days

export class AttendanceEmployeeDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'EMP-0004' }) code!: string;
  @ApiProperty() name!: string;
  @ApiProperty() department!: string;
  @ApiProperty() designation!: string;
}

export class PunchPlaceDto {
  @ApiProperty({ type: String, nullable: true }) ip!: string | null;
  @ApiProperty({ type: String, nullable: true }) userAgent!: string | null;
  @ApiProperty({ type: Number, nullable: true }) latitude!: number | null;
  @ApiProperty({ type: Number, nullable: true }) longitude!: number | null;
  @ApiProperty({ type: String, nullable: true }) address!: string | null;
  @ApiProperty({ type: String, nullable: true }) locationError!: string | null;
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: "At the branch; null when the branch's place is not set",
  })
  inFence!: boolean | null;
}

export class AttendanceSessionDto {
  @ApiProperty() id!: string;
  @ApiProperty() inAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) outAt!: Date | null;
  @ApiProperty() seconds!: number;
  @ApiProperty() workFromHome!: boolean;
  @ApiProperty({ type: String, nullable: true }) inNote!: string | null;
  @ApiProperty({ type: String, nullable: true }) outNote!: string | null;
  @ApiProperty({
    type: PunchPlaceDto,
    nullable: true,
    description: 'Null when it was typed in',
  })
  inPlace!: PunchPlaceDto | null;
  @ApiProperty({ type: PunchPlaceDto, nullable: true })
  outPlace!: PunchPlaceDto | null;
  @ApiProperty({ type: String, nullable: true, description: 'Valid 1 hour' })
  inSelfieUrl!: string | null;
  @ApiProperty({ type: String, nullable: true })
  outSelfieUrl!: string | null;
}

export class AttendanceDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: AttendanceEmployeeDto })
  employee!: AttendanceEmployeeDto;
  @ApiProperty({ example: '2026-12-08' }) date!: string;
  @ApiProperty({ description: 'Times typed for the day are in this zone' })
  timeZone!: string;
  @ApiProperty({ type: BranchRefDto, nullable: true })
  branch!: BranchRefDto | null;
  @ApiProperty({ type: ShiftRefDto, nullable: true })
  workShift!: ShiftRefDto | null;
  @ApiProperty(STATUS) status!: AttendanceStatus;
  @ApiProperty(BEHAVIOR) behavior!: PunchBehavior;
  @ApiProperty({ type: Date, nullable: true }) firstInAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) lastOutAt!: Date | null;
  @ApiProperty() scheduledMinutes!: number;
  @ApiProperty({ description: 'Finished sessions and paidBreakSeconds' })
  workedSeconds!: number;
  @ApiProperty({
    description:
      'Fixed breaks spent punched out between two sessions: they count as worked',
  })
  paidBreakSeconds!: number;
  @ApiProperty({ description: 'Not taken off the worked time' })
  breakSeconds!: number;
  @ApiProperty({ description: 'Worked beyond the shift' })
  overtimeSeconds!: number;
  @ApiProperty({
    description:
      "Worked at least the shift's halfDayHours but less than its fullDayHours; from the next day on",
  })
  isHalfDay!: boolean;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: [AttendanceSessionDto] })
  sessions!: AttendanceSessionDto[];
  @ApiProperty({ type: [AttendanceBreakDto] }) breaks!: AttendanceBreakDto[];
}

export class AttendanceListDto implements PaginatedResult<AttendanceDto> {
  @ApiProperty({ type: [AttendanceDto] }) items!: AttendanceDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class AttendanceQueryDto extends PaginationDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDay('from')
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDay('to')
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional(STATUS)
  @IsOptional()
  @IsEnum(AttendanceStatus)
  status?: AttendanceStatus;

  @ApiPropertyOptional(BEHAVIOR)
  @IsOptional()
  @IsEnum(PunchBehavior)
  behavior?: PunchBehavior;
}

export class SessionInputDto {
  @ApiPropertyOptional({ description: 'An existing session to keep' })
  @IsOptionalNotNull()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: '10:00', description: 'HH:mm at the branch' })
  @IsTime('in')
  in!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '19:00',
    description: 'At or before `in`: the next day',
  })
  @IsOptional()
  @IsTime('out')
  out?: string | null;

  @ApiPropertyOptional()
  @IsOptionalNotNull()
  @IsBoolean()
  workFromHome?: boolean;
}

export class UpdateAttendanceDto {
  @ApiPropertyOptional({
    type: [SessionInputDto],
    description: 'All sessions of the day: those left out are deleted',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SessionInputDto)
  sessions?: SessionInputDto[];

  @ApiPropertyOptional()
  @IsOptionalNotNull()
  @IsUUID()
  workShiftId?: string;

  @ApiPropertyOptional({
    ...BEHAVIOR,
    description: 'Default worked out from the first punch',
  })
  @IsOptionalNotNull()
  @IsEnum(PunchBehavior)
  behavior?: PunchBehavior;

  @ApiPropertyOptional(STATUS)
  @IsOptionalNotNull()
  @IsEnum(AttendanceStatus)
  status?: AttendanceStatus;

  @Text(1000, 'Why')
  note?: string | null;
}

export class CreateAttendanceDto extends UpdateAttendanceDto {
  @ApiProperty()
  @IsUUID()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-08' })
  @IsDay('date')
  date!: string;
}

export class MarkParamsDto {
  @ApiProperty()
  @IsUUID()
  employeeId!: string;

  @ApiProperty({ example: '2026-12-11' })
  @IsDay('date')
  date!: string;
}

export class MarkDayDto {
  @ApiProperty({ enum: AttendanceMarkCode, enumName: 'AttendanceMarkCode' })
  @IsEnum(AttendanceMarkCode)
  code!: AttendanceMarkCode;

  @Text(1000, 'Why')
  note?: string | null;
}

export class BreakQueryDto extends PaginationDto {
  @ApiPropertyOptional({ example: '2026-12-08' })
  @IsOptional()
  @IsDay('date')
  date?: string;

  @ApiPropertyOptional({ description: 'Only breaks going on now' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  active?: boolean;
}

export class FloorBreakDto extends StartBreakDto {
  @ApiProperty()
  @IsUUID()
  employeeId!: string;
}

export class EmployeeBreakDto extends AttendanceBreakDto {
  @ApiProperty({ type: AttendanceEmployeeDto })
  employee!: AttendanceEmployeeDto;
  @ApiProperty({ type: BranchRefDto, nullable: true })
  branch!: BranchRefDto | null;
}

export class EmployeeBreakListDto implements PaginatedResult<EmployeeBreakDto> {
  @ApiProperty({ type: [EmployeeBreakDto] }) items!: EmployeeBreakDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

// ------------------------------------------------------------- corrections

export class UpdateCorrectionDto {
  @ApiProperty({
    ...TYPE,
    description:
      'MISSING_PUNCH, EARLY_OUT, REMOTE_WORK (marks it as worked from home), LATE (excuses a late start; times are optional)',
  })
  @IsEnum(CorrectionType)
  type!: CorrectionType;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The session to change; leave out to add one',
  })
  @IsOptional()
  @IsUUID()
  sessionId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '10:00',
    description: 'HH:mm at the branch; needed for a new session',
  })
  @IsOptional()
  @IsTime('in')
  in?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '19:00' })
  @IsOptional()
  @IsTime('out')
  out?: string | null;

  @Text(1000)
  note?: string | null;
}

export class CreateCorrectionDto extends UpdateCorrectionDto {
  @ApiProperty({ example: '2026-12-07' })
  @IsDay('date')
  date!: string;

  @ApiPropertyOptional({
    description: 'Someone else (needs attendance:write); default yourself',
  })
  @IsOptionalNotNull()
  @IsUUID()
  employeeId?: string;
}

export class ReviewCorrectionDto {
  @ApiProperty({
    ...REVIEW,
    description: 'Leaving APPROVED puts the attendance back as it was',
  })
  @IsEnum(ReviewStatus)
  status!: ReviewStatus;

  @Text(1000)
  comment?: string | null;
}

export class OwnCorrectionQueryDto extends PaginationDto {
  @ApiPropertyOptional(REVIEW)
  @IsOptional()
  @IsEnum(ReviewStatus)
  status?: ReviewStatus;
}

export class CorrectionQueryDto extends OwnCorrectionQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;
}

export class CorrectionDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: AttendanceEmployeeDto })
  employee!: AttendanceEmployeeDto;
  @ApiProperty({ example: '2026-12-07' }) date!: string;
  @ApiProperty(TYPE) type!: CorrectionType;
  @ApiProperty({ type: String, nullable: true }) sessionId!: string | null;
  @ApiProperty({ type: Date, nullable: true, description: 'Before approval' })
  originalInAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) originalOutAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) inAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) outAt!: Date | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty(REVIEW) status!: ReviewStatus;
  @ApiProperty({ type: String, nullable: true }) comment!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  reviewedBy!: UserRefDto | null;
  @ApiProperty({ type: Date, nullable: true }) reviewedAt!: Date | null;
  @ApiProperty() createdAt!: Date;
}

export class CorrectionListDto implements PaginatedResult<CorrectionDto> {
  @ApiProperty({ type: [CorrectionDto] }) items!: CorrectionDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
