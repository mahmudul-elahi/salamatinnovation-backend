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

  @Ids('For these departments')
  departmentIds?: string[];

  @Ids('And these employees; neither: everyone')
  employeeIds?: string[];
}

export class UpdateEventDto extends PartialType(
  CreateEventDto,
  UPDATE_DTO_OPTIONS,
) {}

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
  @ApiProperty({ description: 'You are coming' }) going!: boolean;
}

export class EventDto extends OmitType(OwnEventDto, ['going']) {
  @ApiProperty({ enum: PublishState, enumName: 'PublishState' })
  state!: PublishState;
  @ApiProperty({
    enum: ['DRAFT', 'LIVE', 'ARCHIVED'],
    description: 'ARCHIVED also when it is over',
  })
  status!: 'DRAFT' | 'LIVE' | 'ARCHIVED';
  @ApiProperty({ type: [NamedRefDto] }) departments!: NamedRefDto[];
  @ApiProperty({ type: [NamedRefDto] }) employees!: NamedRefDto[];
  @ApiProperty({ type: [NamedRefDto], description: 'Who is coming' })
  attendees!: NamedRefDto[];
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
  @ApiProperty() createdAt!: Date;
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
