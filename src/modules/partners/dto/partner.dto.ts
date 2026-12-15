import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import {
  PartnerEventType,
  PartnerStatus,
  PartnerTier,
  PartnerType,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { IsPhone } from '../../../common/validation/phone.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() || null : value;
import { enumCountsProperty } from '../../../common/openapi/enum-counts.js';

/** The types an approved partner can have (APPLICATION is waiting). */
export const PARTNER_KINDS = [
  PartnerType.DEALER,
  PartnerType.RETAILER,
  PartnerType.B2B,
  PartnerType.FRANCHISE,
] as const;
export type PartnerKind = (typeof PARTNER_KINDS)[number];

export class CreatePartnerDto {
  @ApiProperty({
    enum: PartnerType,
    enumName: 'PartnerType',
    description:
      'APPLICATION waits as PENDING until approved into one of the others',
  })
  @IsEnum(PartnerType)
  type!: PartnerType;

  @ApiPropertyOptional({
    enum: PartnerTier,
    enumName: 'PartnerTier',
    default: PartnerTier.STANDARD,
  })
  @IsOptionalNotNull()
  @IsEnum(PartnerTier)
  tier?: PartnerTier;

  @ApiProperty({ example: 'Karim Ahmed', description: 'The owner' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiProperty({ example: 'Karim Telecom' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  businessName!: string;

  @ApiProperty({
    example: '01712345678',
    description: 'Any Bangladeshi or international form; stored as E.164',
  })
  @IsPhone()
  primaryPhone!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsPhone()
  secondaryPhone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(lower)
  @IsOptional()
  @IsEmail()
  @MaxLength(100)
  email?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  tradeLicenseNo?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  tinNo?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: "The owner's NID number; stored encrypted",
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(30)
  ownerNidNo?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Street' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  districtId?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Sets the district too',
  })
  @IsOptional()
  @IsInt()
  areaId?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trim)
  @IsOptional()
  @IsUrl()
  @MaxLength(255)
  platformUrl?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Facebook',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  orderChannel?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string | null;
}

export class UpdatePartnerDto extends PartialType(
  OmitType(CreatePartnerDto, ['type'] as const),
  UPDATE_DTO_OPTIONS,
) {
  @ApiPropertyOptional({
    enum: PARTNER_KINDS,
    description:
      'Move a partner to another type; an application changes type by approval',
  })
  @IsOptionalNotNull()
  @IsIn(PARTNER_KINDS)
  type?: PartnerKind;
}

export class PartnerStatusDto {
  @ApiProperty({ enum: [PartnerStatus.ACTIVE, PartnerStatus.INACTIVE] })
  @IsIn([PartnerStatus.ACTIVE, PartnerStatus.INACTIVE])
  status!: 'ACTIVE' | 'INACTIVE';

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Why, kept in the history',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class ApprovePartnerDto {
  @ApiProperty({ enum: PARTNER_KINDS, description: 'What it becomes' })
  @IsIn(PARTNER_KINDS)
  type!: PartnerKind;

  @ApiPropertyOptional({ enum: PartnerTier, enumName: 'PartnerTier' })
  @IsOptionalNotNull()
  @IsEnum(PartnerTier)
  tier?: PartnerTier;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class RejectPartnerDto {
  @ApiProperty({ example: 'Outside our delivery area' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export const PARTNER_SORT_FIELDS = [
  'name',
  'businessName',
  'code',
  'createdAt',
] as const;

const list = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.split(',').filter(Boolean) : value;

export class PartnerQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    enum: PARTNER_SORT_FIELDS,
    description: 'Default: newest first',
  })
  @IsOptional()
  @IsIn(PARTNER_SORT_FIELDS)
  override sortBy?: (typeof PARTNER_SORT_FIELDS)[number] = undefined;

  @ApiPropertyOptional({
    enum: PartnerType,
    isArray: true,
    description: 'One or more, comma-separated (dealer screen: DEALER)',
  })
  @Transform(list)
  @IsOptional()
  @IsArray()
  @IsEnum(PartnerType, { each: true })
  type?: PartnerType[];

  @ApiPropertyOptional({ enum: PartnerStatus, isArray: true })
  @Transform(list)
  @IsOptional()
  @IsArray()
  @IsEnum(PartnerStatus, { each: true })
  status?: PartnerStatus[];

  @ApiPropertyOptional({ enum: PartnerTier, isArray: true })
  @Transform(list)
  @IsOptional()
  @IsArray()
  @IsEnum(PartnerTier, { each: true })
  tier?: PartnerTier[];

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  districtId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  areaId?: number;
}

export class PartnerMetricsQueryDto {
  @ApiPropertyOptional({ enum: PartnerType, isArray: true })
  @Transform(list)
  @IsOptional()
  @IsArray()
  @IsEnum(PartnerType, { each: true })
  type?: PartnerType[];
}

export class BulkDeletePartnersDto {
  @ApiProperty({ type: [String], maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids!: string[];
}

class PlaceDto {
  @ApiProperty() id!: number;
  @ApiProperty() name!: string;
}

class NamedDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class PartnerDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'PT-000123' }) code!: string;
  @ApiProperty({ enum: PartnerType, enumName: 'PartnerType' })
  type!: PartnerType;
  @ApiProperty({ enum: PartnerTier, enumName: 'PartnerTier' })
  tier!: PartnerTier;
  @ApiProperty({ enum: PartnerStatus, enumName: 'PartnerStatus' })
  status!: PartnerStatus;
  @ApiProperty() name!: string;
  @ApiProperty() businessName!: string;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({ example: '+8801712345678' }) primaryPhone!: string;
  @ApiProperty({ type: String, nullable: true }) secondaryPhone!: string | null;
  @ApiProperty({ type: String, nullable: true }) tradeLicenseNo!: string | null;
  @ApiProperty({ type: String, nullable: true }) tinNo!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '••••6789',
    description: 'In full for partners:write, otherwise the last four digits',
  })
  ownerNidNo!: string | null;
  @ApiProperty({ type: String, nullable: true }) address!: string | null;
  @ApiProperty({ type: PlaceDto, nullable: true }) district!: PlaceDto | null;
  @ApiProperty({ type: PlaceDto, nullable: true }) area!: PlaceDto | null;
  @ApiProperty({ description: 'Street, area, thana, district, postcode' })
  addressLine!: string;
  @ApiProperty({ type: String, nullable: true }) platformUrl!: string | null;
  @ApiProperty({ type: String, nullable: true }) orderChannel!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: String, nullable: true }) logoUrl!: string | null;
  @ApiProperty({ type: String, nullable: true }) ownerPhotoUrl!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Download link, valid 1 hour',
  })
  tradeLicenseUrl!: string | null;
  @ApiProperty({ type: String, nullable: true }) ownerNidUrl!: string | null;
  @ApiProperty({ type: NamedDto, nullable: true }) createdBy!: NamedDto | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class PartnerEventDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: PartnerEventType, enumName: 'PartnerEventType' })
  event!: PartnerEventType;
  @ApiProperty({ type: String, nullable: true, example: 'PENDING' })
  fromValue!: string | null;
  @ApiProperty({ type: String, nullable: true, example: 'ACTIVE' })
  toValue!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: NamedDto, nullable: true }) actor!: NamedDto | null;
  @ApiProperty() createdAt!: Date;
}

export class PartnerDetailDto extends PartnerDto {
  @ApiProperty({ type: [PartnerEventDto], description: 'Newest first' })
  history!: PartnerEventDto[];
}

export class PartnerListDto {
  @ApiProperty({ type: [PartnerDto] }) items!: PartnerDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class PartnerMetricsDto {
  @ApiProperty() total!: number;
  @ApiProperty(enumCountsProperty(PartnerStatus, 'Partners per status'))
  byStatus!: Record<PartnerStatus, number>;
  @ApiProperty(enumCountsProperty(PartnerTier, 'Partners per tier'))
  byTier!: Record<PartnerTier, number>;
  @ApiProperty(enumCountsProperty(PartnerType, 'Partners per type'))
  byType!: Record<PartnerType, number>;
  @ApiProperty({ description: 'Added since the 1st of this month' })
  newThisMonth!: number;
}
