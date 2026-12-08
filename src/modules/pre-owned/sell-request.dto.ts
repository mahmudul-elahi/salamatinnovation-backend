import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { DeviceCondition, SellRequestStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import type { PaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { IsMoney } from '../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../common/validation/optional-not-null.js';
import { IsPhone } from '../../common/validation/phone.js';
import { trim, trimToNull } from '../catalog/dto/catalog-fields.js';

export class DeviceFeatureDto {
  @ApiProperty({ example: 'Battery' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: '87%' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  value!: string;
}

export class CreateSellRequestDto {
  @ApiProperty({ example: 'iPhone 13, 128 GB, like new' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title!: string;

  @ApiProperty()
  @IsUUID()
  categoryId!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  brandId?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  districtId?: number | null;

  @ApiProperty({ example: 'iPhone 13' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  model!: string;

  @ApiProperty({ enum: DeviceCondition, enumName: 'DeviceCondition' })
  @IsEnum(DeviceCondition)
  condition!: DeviceCondition;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  ram?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  storage?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  color?: string | null;

  @ApiPropertyOptional({ default: false })
  @IsOptionalNotNull()
  @IsBoolean()
  isExchangePossible?: boolean;

  @ApiProperty({ example: '42000' })
  @IsMoney()
  askingPrice!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptionalNotNull()
  @IsBoolean()
  isNegotiable?: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(500)
  videoUrl?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiProperty({ example: '01712345678' })
  @IsPhone()
  phone!: string;

  @ApiPropertyOptional({ type: [DeviceFeatureDto] })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => DeviceFeatureDto)
  features?: DeviceFeatureDto[];
}

export class UpdateSellRequestDto extends PartialType(
  CreateSellRequestDto,
  UPDATE_DTO_OPTIONS,
) {}

export class AnswerSellRequestDto {
  @ApiPropertyOptional({
    enum: SellRequestStatus,
    enumName: 'SellRequestStatus',
  })
  @IsOptionalNotNull()
  @IsEnum(SellRequestStatus)
  status?: SellRequestStatus;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'For staff',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  adminNote?: string | null;
}

export class SellRequestQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    enum: SellRequestStatus,
    enumName: 'SellRequestStatus',
  })
  @IsOptional()
  @IsEnum(SellRequestStatus)
  status?: SellRequestStatus;
}

class SellRequestImageDto {
  @ApiProperty() id!: string;
  @ApiProperty() url!: string;
}

class NameRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

class DistrictRefDto {
  @ApiProperty() id!: number;
  @ApiProperty() name!: string;
}

export class SellRequestDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'SDR-000012' }) number!: string;
  @ApiProperty({ enum: SellRequestStatus, enumName: 'SellRequestStatus' })
  status!: SellRequestStatus;
  @ApiProperty() title!: string;
  @ApiProperty({ type: NameRefDto, nullable: true })
  category!: NameRefDto | null;
  @ApiProperty({ type: NameRefDto, nullable: true }) brand!: NameRefDto | null;
  @ApiProperty({ type: DistrictRefDto, nullable: true })
  district!: DistrictRefDto | null;
  @ApiProperty() model!: string;
  @ApiProperty({ enum: DeviceCondition, enumName: 'DeviceCondition' })
  condition!: DeviceCondition;
  @ApiProperty({ type: String, nullable: true }) ram!: string | null;
  @ApiProperty({ type: String, nullable: true }) storage!: string | null;
  @ApiProperty({ type: String, nullable: true }) color!: string | null;
  @ApiProperty() isExchangePossible!: boolean;
  @ApiProperty() askingPrice!: string;
  @ApiProperty() isNegotiable!: boolean;
  @ApiProperty({ type: String, nullable: true }) videoUrl!: string | null;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty() phone!: string;
  @ApiProperty({ type: [DeviceFeatureDto] }) features!: DeviceFeatureDto[];
  @ApiProperty({ type: [SellRequestImageDto] }) images!: SellRequestImageDto[];
  @ApiProperty() createdAt!: Date;
}

export class SellRequestListDto implements PaginatedResult<SellRequestDto> {
  @ApiProperty({ type: [SellRequestDto] }) items!: SellRequestDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class StaffSellRequestDto extends SellRequestDto {
  @ApiProperty({ type: String, nullable: true, description: 'The account' })
  customer!: string | null;
  @ApiProperty({ type: String, nullable: true }) contactId!: string | null;
  @ApiProperty({ type: String, nullable: true }) adminNote!: string | null;
}

export class StaffSellRequestListDto implements PaginatedResult<StaffSellRequestDto> {
  @ApiProperty({ type: [StaffSellRequestDto] }) items!: StaffSellRequestDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
