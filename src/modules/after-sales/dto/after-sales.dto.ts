import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { ReviewStatus, WarrantyRequestStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { IsPhone } from '../../../common/validation/phone.js';
import {
  ContactRefDto,
  EntryRefDto,
  UserRefDto,
} from '../../accounting/dto/common.dto.js';
import {
  toBoolean,
  trim,
  trimToNull,
} from '../../catalog/dto/catalog-fields.js';
import { StockVariantDto } from '../../inventory/dto/common.dto.js';
import { SerialRefDto } from '../../purchases/dto/purchase.dto.js';

class AdminNoteDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 5000 })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(5000)
  adminNote?: string | null;
}

// ------------------------------------------------------------------ policies

export class CreateWarrantyPolicyDto {
  @ApiProperty({ example: 'Official warranty' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  title!: string;

  @ApiProperty({ example: '1 Year' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  duration!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Terms and conditions',
  })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(20_000)
  description?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateWarrantyPolicyDto extends PartialType(
  CreateWarrantyPolicyDto,
  UPDATE_DTO_OPTIONS,
) {}

export class WarrantyPolicyQueryDto extends PaginationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class WarrantyPolicyDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() duration!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class WarrantyPolicyListDto implements PaginatedResult<WarrantyPolicyDto> {
  @ApiProperty({ type: [WarrantyPolicyDto] }) items!: WarrantyPolicyDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

// ------------------------------------------------------------------ requests

export class CreateWarrantyRequestDto extends AdminNoteDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  name!: string;

  @ApiProperty({ example: '01712345678' })
  @IsPhone()
  phone!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(255)
  productName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(100)
  serial?: string | null;

  @ApiProperty({ description: 'What is wrong' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  message!: string;
}

export class UpdateWarrantyRequestDto extends PartialType(
  CreateWarrantyRequestDto,
  UPDATE_DTO_OPTIONS,
) {
  @ApiPropertyOptional({
    enum: WarrantyRequestStatus,
    enumName: 'WarrantyRequestStatus',
  })
  @IsOptionalNotNull()
  @IsEnum(WarrantyRequestStatus)
  status?: WarrantyRequestStatus;
}

export class WarrantyRequestQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    enum: WarrantyRequestStatus,
    enumName: 'WarrantyRequestStatus',
  })
  @IsOptional()
  @IsEnum(WarrantyRequestStatus)
  status?: WarrantyRequestStatus;
}

export class LinkedFileDto {
  @ApiProperty() id!: string;
  @ApiProperty() fileName!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'A link that works for an hour',
  })
  url!: string | null;
}

export class WarrantyRequestDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'WR-000012' }) number!: string;
  @ApiProperty() name!: string;
  @ApiProperty() phone!: string;
  @ApiProperty({ type: String, nullable: true }) productName!: string | null;
  @ApiProperty({ type: String, nullable: true }) serial!: string | null;
  @ApiProperty() message!: string;
  @ApiProperty({ type: String, nullable: true }) adminNote!: string | null;
  @ApiProperty({
    enum: WarrantyRequestStatus,
    enumName: 'WarrantyRequestStatus',
  })
  status!: WarrantyRequestStatus;
  @ApiProperty({ type: [LinkedFileDto] }) attachments!: LinkedFileDto[];
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class WarrantyRequestListDto implements PaginatedResult<WarrantyRequestDto> {
  @ApiProperty({ type: [WarrantyRequestDto] }) items!: WarrantyRequestDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

// -------------------------------------------------------------------- claims

export class WarrantyCheckQueryDto {
  @ApiProperty({ description: 'Serial number or IMEI' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  serial!: string;
}

export class CreateWarrantyClaimDto extends WarrantyCheckQueryDto {
  @ApiProperty({ maxLength: 2000 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;
}

/** Also decides product verifications. */
export class DecideDto extends AdminNoteDto {
  @ApiProperty({ enum: ReviewStatus, enumName: 'DecisionStatus' })
  @IsEnum(ReviewStatus)
  status!: ReviewStatus;
}

export class ReviewQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: ReviewStatus, enumName: 'DecisionStatus' })
  @IsOptional()
  @IsEnum(ReviewStatus)
  status?: ReviewStatus;
}

export class WarrantyCheckDto {
  @ApiProperty({ type: SerialRefDto }) serial!: SerialRefDto;
  @ApiProperty({ type: StockVariantDto }) variant!: StockVariantDto;
  @ApiProperty({
    type: EntryRefDto,
    nullable: true,
    description: 'Its last sale; null when never sold, or returned',
  })
  sale!: EntryRefDto | null;
  @ApiProperty({ type: String, nullable: true }) soldOn!: string | null;
  @ApiProperty({ type: ContactRefDto, nullable: true })
  customer!: ContactRefDto | null;
  @ApiProperty({ type: String, nullable: true, example: '2027-12-09' })
  warrantyUntil!: string | null;
  @ApiProperty() isWithinWarranty!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why it cannot be claimed; null when it can',
  })
  problem!: string | null;
}

export class WarrantyClaimDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: SerialRefDto }) serial!: SerialRefDto;
  @ApiProperty({ type: StockVariantDto }) variant!: StockVariantDto;
  @ApiProperty({ type: EntryRefDto, nullable: true }) sale!: EntryRefDto | null;
  @ApiProperty({ type: ContactRefDto, nullable: true })
  customer!: ContactRefDto | null;
  @ApiProperty() reason!: string;
  @ApiProperty({ type: String, nullable: true }) warrantyUntil!: string | null;
  @ApiProperty({ description: 'On the day of the claim' })
  isWithinWarranty!: boolean;
  @ApiProperty({ enum: ReviewStatus, enumName: 'WarrantyClaimStatus' })
  status!: ReviewStatus;
  @ApiProperty({ type: String, nullable: true }) adminNote!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class WarrantyClaimListDto implements PaginatedResult<WarrantyClaimDto> {
  @ApiProperty({ type: [WarrantyClaimDto] }) items!: WarrantyClaimDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

// ------------------------------------------------------------- verifications

export class CreateProductVerificationDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  name!: string;

  @ApiProperty({ example: '01712345678' })
  @IsPhone()
  phone!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(trimToNull)
  @IsEmail()
  @MaxLength(191)
  email?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  productId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The code on the box',
  })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(191)
  barcode?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Where it was bought',
  })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(191)
  shopName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(1000)
  address?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(20)
  postcode?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  districtId?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  areaId?: number | null;
}

export class UpdateProductVerificationDto extends PartialType(
  CreateProductVerificationDto,
  UPDATE_DTO_OPTIONS,
) {}

class ProductNameDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class ProductVerificationDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() phone!: string;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({ type: ProductNameDto, nullable: true })
  product!: ProductNameDto | null;
  @ApiProperty({ type: String, nullable: true }) barcode!: string | null;
  @ApiProperty({ type: String, nullable: true }) shopName!: string | null;
  @ApiProperty({ type: String, nullable: true }) address!: string | null;
  @ApiProperty({ type: String, nullable: true }) postcode!: string | null;
  @ApiProperty({ type: Number, nullable: true }) districtId!: number | null;
  @ApiProperty({ type: Number, nullable: true }) areaId!: number | null;
  @ApiProperty({ description: 'In one line' }) fullAddress!: string;
  @ApiProperty({ type: LinkedFileDto, nullable: true })
  invoice!: LinkedFileDto | null;
  @ApiProperty({ enum: ReviewStatus, enumName: 'ProductVerificationStatus' })
  status!: ReviewStatus;
  @ApiProperty({ type: String, nullable: true }) adminNote!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class ProductVerificationListDto implements PaginatedResult<ProductVerificationDto> {
  @ApiProperty({ type: [ProductVerificationDto] })
  items!: ProductVerificationDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
