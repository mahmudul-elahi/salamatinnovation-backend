import { applyDecorators } from '@nestjs/common';
import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { AnnouncementPriority, EventType, PublishState } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { IsDay } from '../../accounting/dto/common.dto.js';
import { LinkedFileDto } from '../../after-sales/dto/after-sales.dto.js';
import { toNote } from '../../finance/dto/money-entry.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const Title = () =>
  applyDecorators(
    ApiProperty({ maxLength: 191 }),
    Transform(trim),
    IsString(),
    IsNotEmpty(),
    MaxLength(191),
  );

const OptionalText = (max: number, description?: string) =>
  applyDecorators(
    ApiPropertyOptional({
      type: String,
      nullable: true,
      maxLength: max,
      description,
    }),
    IsOptional(),
    Transform(toNote),
    IsString(),
    MaxLength(max),
  );

const Ids = (description: string) =>
  applyDecorators(
    ApiPropertyOptional({ type: [String], description }),
    IsOptionalNotNull(),
    IsArray(),
    ArrayUnique(),
    ArrayMaxSize(500),
    IsUUID(undefined, { each: true }),
  );

export class NamedRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class FromToDto {
  @ApiProperty({ example: '2026-12-01' })
  @IsDay('from')
  from!: string;

  @ApiProperty({ example: '2026-12-31', description: 'At most 2 years on' })
  @IsDay('to')
  to!: string;
}

// ----------------------------------------------------------------- holidays

export class CreateHolidayDto {
  @Title()
  name!: string;

  @ApiProperty({ example: '2026-12-16' })
  @IsDay('startDate')
  startDate!: string;

  @ApiPropertyOptional({
    example: '2026-12-16',
    description: 'Last day; default startDate',
  })
  @IsOptionalNotNull()
  @IsDay('endDate')
  endDate?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Also on the same days of every later year',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  repeatsYearly?: boolean;

  @Ids('Only for these departments; none: everyone')
  departmentIds?: string[];

  @ApiPropertyOptional({
    example: '2',
    default: '2',
    description:
      'What hours worked on the holiday pay in all, times the normal rate: from 1 (nothing extra) to 10. The holiday itself is paid either way, so 2 adds one more time the rate',
  })
  @IsOptionalNotNull()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'number' ? String(value) : value,
  )
  @Matches(/^([1-9](\.\d{1,2})?|10(\.0{1,2})?)$/, {
    message: 'payMultiplier must be from 1 to 10 with up to 2 decimals',
  })
  payMultiplier?: string;

  @OptionalText(1000)
  description?: string | null;
}

export class UpdateHolidayDto extends PartialType(
  CreateHolidayDto,
  UPDATE_DTO_OPTIONS,
) {}

export class HolidayDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ example: '2026-12-16' }) startDate!: string;
  @ApiProperty({ example: '2026-12-16' }) endDate!: string;
  @ApiProperty() repeatsYearly!: boolean;
  @ApiProperty({ example: '2' }) payMultiplier!: string;
  @ApiProperty({ type: [NamedRefDto] }) departments!: NamedRefDto[];
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
}

export class HolidayListDto {
  @ApiProperty({ type: [HolidayDto] }) items!: HolidayDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

// ------------------------------------------------------------------- events

export class CreateEventDto {
  @ApiPropertyOptional({ enum: EventType, enumName: 'EventType' })
  @IsOptionalNotNull()
  @IsEnum(EventType)
  type?: EventType;

  @Title()
  title!: string;

  @ApiProperty({ example: '2026-12-20T10:00:00+06:00' })
  @IsISO8601({ strict: true })
  startsAt!: string;

  @ApiProperty({ example: '2026-12-20T12:00:00+06:00' })
  @IsISO8601({ strict: true })
  endsAt!: string;

  @OptionalText(191)
  location?: string | null;

  @OptionalText(10_000)
  description?: string | null;

  @ApiPropertyOptional({ enum: PublishState, enumName: 'PublishState' })
  @IsOptionalNotNull()
  @IsEnum(PublishState)
  state?: PublishState;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Most people who can join; null: no limit',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  capacity?: number | null;

  @ApiPropertyOptional({
    type: [String],
    maxItems: 20,
    example: ['Chicken', 'Beef', 'Vegetarian'],
    description:
      'What people can choose to eat; empty for no meal. Taking one away clears it from those who chose it',
  })
  @IsOptionalNotNull()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((v) => (typeof v === 'string' ? v.trim() : v))
      : value,
  )
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(100, { each: true })
  mealOptions?: string[];

  @Ids('For these departments')
  departmentIds?: string[];

  @Ids('And these employees; neither: everyone')
  employeeIds?: string[];
}

export class UpdateEventDto extends PartialType(
  CreateEventDto,
  UPDATE_DTO_OPTIONS,
) {}

export class RsvpDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'One of mealOptions; send again to change it',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  mealChoice?: string | null;

  @ApiPropertyOptional({
    default: false,
    description:
      'When the event is full, wait for a place instead of getting EVENT_FULL',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  joinWaitingList?: boolean;
}

export class EventCheckInDto {
  @ApiProperty({ description: 'What the QR code at the door holds' })
  @IsString()
  @MaxLength(200)
  code!: string;
}

export class EventCheckInCodeDto {
  @ApiProperty({
    description:
      'Put this text in the QR code; employees send it to POST /events/check-in',
  })
  code!: string;
  @ApiProperty() eventId!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ description: 'Check-in opens 2 hours before the start' })
  opensAt!: Date;
  @ApiProperty({ description: 'and closes when the event ends' })
  closesAt!: Date;
}

export class EventAttendeeDto extends NamedRefDto {
  @ApiProperty({ type: String, nullable: true }) mealChoice!: string | null;
  @ApiProperty({ type: Date, nullable: true }) checkedInAt!: Date | null;
}

export class OwnEventDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: EventType, enumName: 'EventType' }) type!: EventType;
  @ApiProperty() title!: string;
  @ApiProperty() startsAt!: Date;
  @ApiProperty() endsAt!: Date;
  @ApiProperty({ type: String, nullable: true }) location!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'As it was typed: clean any HTML before showing it',
  })
  description!: string | null;
  @ApiProperty({ type: Number, nullable: true }) capacity!: number | null;
  @ApiProperty({ description: 'How many are coming' }) goingCount!: number;
  @ApiProperty({ description: 'How many wait for a place' })
  waitingCount!: number;
  @ApiProperty({ type: [String] }) mealOptions!: string[];
  @ApiProperty({ description: 'You are coming' }) going!: boolean;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Your place in the waiting list, 1 is next; null when not in it',
  })
  waitingPosition!: number | null;
  @ApiProperty({ type: String, nullable: true, description: 'Yours' })
  mealChoice!: string | null;
  @ApiProperty({ type: Date, nullable: true, description: 'You checked in' })
  checkedInAt!: Date | null;
}

export class EventDto extends OmitType(OwnEventDto, [
  'going',
  'waitingPosition',
  'mealChoice',
  'checkedInAt',
]) {
  @ApiProperty({ enum: PublishState, enumName: 'PublishState' })
  state!: PublishState;
  @ApiProperty({
    enum: ['DRAFT', 'LIVE', 'ARCHIVED'],
    description: 'ARCHIVED also when it is over',
  })
  status!: 'DRAFT' | 'LIVE' | 'ARCHIVED';
  @ApiProperty({ type: [NamedRefDto] }) departments!: NamedRefDto[];
  @ApiProperty({ type: [NamedRefDto] }) employees!: NamedRefDto[];
  @ApiProperty({ type: [EventAttendeeDto], description: 'Who is coming' })
  attendees!: EventAttendeeDto[];
  @ApiProperty({
    type: [EventAttendeeDto],
    description: 'Who waits for a place, first in line first',
  })
  waitingList!: EventAttendeeDto[];
  @ApiProperty() createdAt!: Date;
}

export class EventListDto {
  @ApiProperty({ type: [EventDto] }) items!: EventDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class OwnEventListDto {
  @ApiProperty({ type: [OwnEventDto] }) items!: OwnEventDto[];
}

export class EventQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: PublishState, enumName: 'PublishState' })
  @IsOptional()
  @IsEnum(PublishState)
  state?: PublishState;

  @ApiPropertyOptional({ enum: EventType, enumName: 'EventType' })
  @IsOptional()
  @IsEnum(EventType)
  type?: EventType;
}

// ------------------------------------------------------------ announcements

const ANNOUNCEMENT_STATUSES = [
  'DRAFT',
  'SCHEDULED',
  'LIVE',
  'ARCHIVED',
] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];

export class CreateAnnouncementDto {
  @Title()
  title!: string;

  @OptionalText(20_000)
  description?: string | null;

  @ApiPropertyOptional({ example: '2026-12-08', description: 'Default today' })
  @IsOptionalNotNull()
  @IsDay('publishDate')
  publishDate?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2026-12-31',
    description: 'Last day it is shown',
  })
  @IsOptional()
  @IsDay('expiryDate')
  expiryDate?: string | null;

  @ApiPropertyOptional({
    enum: AnnouncementPriority,
    enumName: 'AnnouncementPriority',
  })
  @IsOptionalNotNull()
  @IsEnum(AnnouncementPriority)
  priority?: AnnouncementPriority;

  @ApiPropertyOptional({ enum: PublishState, enumName: 'PublishState' })
  @IsOptionalNotNull()
  @IsEnum(PublishState)
  state?: PublishState;

  @ApiPropertyOptional({
    default: false,
    description: 'Readers are asked to confirm',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  acknowledgementRequired?: boolean;

  @Ids('Only for these departments; none: everyone')
  departmentIds?: string[];
}

export class UpdateAnnouncementDto extends PartialType(
  CreateAnnouncementDto,
  UPDATE_DTO_OPTIONS,
) {}

export class OwnAnnouncementDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'As it was typed: clean any HTML before showing it',
  })
  description!: string | null;
  @ApiProperty({ example: '2026-12-08' }) publishDate!: string;
  @ApiProperty({ type: String, nullable: true }) expiryDate!: string | null;
  @ApiProperty({
    enum: AnnouncementPriority,
    enumName: 'AnnouncementPriority',
  })
  priority!: AnnouncementPriority;
  @ApiProperty() acknowledgementRequired!: boolean;
  @ApiProperty({ description: 'You confirmed reading it' })
  acknowledged!: boolean;
  @ApiProperty({ type: [LinkedFileDto] }) attachments!: LinkedFileDto[];
}

export class ReceiptDto extends NamedRefDto {
  @ApiProperty() at!: Date;
}

export class AnnouncementDto extends OmitType(OwnAnnouncementDto, [
  'acknowledged',
]) {
  @ApiProperty({ enum: PublishState, enumName: 'PublishState' })
  state!: PublishState;
  @ApiProperty({ enum: ANNOUNCEMENT_STATUSES }) status!: AnnouncementStatus;
  @ApiProperty({ type: [NamedRefDto] }) departments!: NamedRefDto[];
  @ApiProperty({ type: [ReceiptDto], description: 'Who confirmed reading it' })
  acknowledgedBy!: ReceiptDto[];
  @ApiProperty({ description: 'Active employees it is for' })
  audienceCount!: number;
  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'When those who had not confirmed were last reminded',
  })
  remindedAt!: Date | null;
  @ApiProperty() createdAt!: Date;
}

export class RemindedDto {
  @ApiProperty({ description: 'How many employees were told again' })
  reminded!: number;
}

export class AnnouncementListDto {
  @ApiProperty({ type: [AnnouncementDto] }) items!: AnnouncementDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class OwnAnnouncementListDto {
  @ApiProperty({ type: [OwnAnnouncementDto] }) items!: OwnAnnouncementDto[];
}

export class AnnouncementQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: ANNOUNCEMENT_STATUSES })
  @IsOptional()
  @IsIn(ANNOUNCEMENT_STATUSES)
  status?: AnnouncementStatus;

  @ApiPropertyOptional({
    enum: AnnouncementPriority,
    enumName: 'AnnouncementPriority',
  })
  @IsOptional()
  @IsEnum(AnnouncementPriority)
  priority?: AnnouncementPriority;
}
