import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { DiscountType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { PaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import {
  PaginationDto,
  ShopPaginationDto,
} from '../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { IsMoney } from '../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../common/validation/optional-not-null.js';
import { UserRefDto } from '../accounting/dto/common.dto.js';
import { toBoolean, trim, trimToNull } from '../catalog/dto/catalog-fields.js';
import { BranchRefDto, StockVariantDto } from '../inventory/dto/common.dto.js';

export class CreatePreOwnedDto {
  @ApiProperty({ description: 'The device: a unit in stock' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  serial!: string;

  @ApiProperty({ example: '52000.00' })
  @IsMoney()
  price!: string;

  @ApiPropertyOptional({
    enum: DiscountType,
    enumName: 'DiscountType',
    nullable: true,
  })
  @IsOptional()
  @IsEnum(DiscountType)
  discountType?: DiscountType | null;

  @ApiPropertyOptional({ description: 'A percentage or an amount' })
  @IsOptionalNotNull()
  @IsMoney()
  discountValue?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The deposit when only booking it',
  })
  @IsOptional()
  @IsMoney()
  bookingAmount?: string | null;

  @ApiPropertyOptional({ default: 0, description: 'Loyalty points it gives' })
  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  purchasePoint?: number;

  @ApiPropertyOptional({ type: String, nullable: true, example: '87%' })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  batteryHealth?: string | null;

  @ApiPropertyOptional({ default: false })
  @IsOptionalNotNull()
  @IsBoolean()
  hasBox?: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  chargingTime?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  officialWarranty?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  description?: string | null;

  @ApiPropertyOptional({ default: true, description: 'Shown online' })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    default: false,
    description:
      'Marks it sold without a sale: nobody can order it, and the unit stays in stock. false lists it again',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isSold?: boolean;

  @ApiProperty({
    type: [String],
    description: 'What customers filter on: condition, storage, region',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  attributeValueIds!: string[];

  @ApiPropertyOptional({ type: [String], description: 'Offered with it' })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  carePlanIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'The customer picks one of these variants, free',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  giftVariantIds?: string[];
}

export class UpdatePreOwnedDto extends PartialType(
  OmitType(CreatePreOwnedDto, ['serial'] as const),
  UPDATE_DTO_OPTIONS,
) {}

export class ImageOrderDto {
  @ApiProperty({
    type: [String],
    description:
      'Every image ID, in their new order; the first is the main one',
  })
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids!: string[];
}

export const DEVICE_STATES = ['AVAILABLE', 'ON_ORDER', 'SOLD', 'AWAY'] as const;
export type DeviceState = (typeof DEVICE_STATES)[number];

export class PreOwnedQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: DEVICE_STATES })
  @IsOptional()
  @IsIn(DEVICE_STATES)
  state?: DeviceState;

  @ApiPropertyOptional({ description: 'Shown online or hidden' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

/** "a,b" or repeated: a list. */
const toList = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.split(',').filter(Boolean) : value;

export class ShopPreOwnedQueryDto extends ShopPaginationDto {
  @ApiPropertyOptional({ description: 'Devices of one product' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  product?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Attribute value IDs (GET pre-owned/filters), comma-separated. Values of one attribute widen the choice; other attributes narrow it.',
  })
  @IsOptional()
  @Transform(toList)
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  values?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsMoney()
  minPrice?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsMoney()
  maxPrice?: string;

  @ApiPropertyOptional({ default: false, description: 'Sold ones too' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  includeSold?: boolean;

  @ApiPropertyOptional({
    enum: ['newest', 'price_asc', 'price_desc'],
    default: 'newest',
  })
  @IsOptional()
  @IsIn(['newest', 'price_asc', 'price_desc'])
  override sortBy?: 'newest' | 'price_asc' | 'price_desc' = undefined;
}

class AttributeRefDto {
  @ApiProperty() valueId!: string;
  @ApiProperty({ example: 'Condition' }) attribute!: string;
  @ApiProperty({ example: 'Like new' }) value!: string;
}

/** A device as a customer sees it: no serial number, no branch. */
export class ShopPreOwnedDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: StockVariantDto }) variant!: StockVariantDto;
  @ApiProperty() productSlug!: string;
  @ApiProperty({ type: String, nullable: true }) imageUrl!: string | null;
  @ApiProperty() regularPrice!: string;
  @ApiProperty({ description: 'After its discount' }) price!: string;
  @ApiProperty() isAvailable!: boolean;
  @ApiProperty({ type: String, nullable: true }) batteryHealth!: string | null;
  @ApiProperty() hasBox!: boolean;
  @ApiProperty({ type: String, nullable: true }) chargingTime!: string | null;
  @ApiProperty({ type: String, nullable: true })
  officialWarranty!: string | null;
  @ApiProperty({ type: [AttributeRefDto] }) attributes!: AttributeRefDto[];
}

export class ShopPreOwnedListDto implements PaginatedResult<ShopPreOwnedDto> {
  @ApiProperty({ type: [ShopPreOwnedDto] }) items!: ShopPreOwnedDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

class DeviceCarePlanDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ description: 'Percent of the price' }) percent!: string;
}

class DeviceImageDto {
  @ApiProperty() id!: string;
  @ApiProperty() url!: string;
}

class DeviceContentDto extends ShopPreOwnedDto {
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty({ type: String, nullable: true }) bookingAmount!: string | null;
  @ApiProperty() purchasePoint!: number;
  @ApiProperty({ type: [DeviceImageDto] }) images!: DeviceImageDto[];
  @ApiProperty({ type: [DeviceCarePlanDto] }) carePlans!: DeviceCarePlanDto[];
  @ApiProperty({ type: [StockVariantDto], description: 'Pick one, free' })
  gifts!: StockVariantDto[];
}

export class ShopPreOwnedDetailDto extends DeviceContentDto {
  @ApiProperty({
    type: [ShopPreOwnedDto],
    description: 'Others of the same product first',
  })
  related!: ShopPreOwnedDto[];
}

export class PreOwnedDto extends DeviceContentDto {
  @ApiProperty() serial!: string;
  @ApiProperty({
    enum: DEVICE_STATES,
    description:
      'ON_ORDER: promised to an online customer. AWAY: not in stock, not sold (on its way to a branch, sent back…).',
  })
  state!: DeviceState;
  @ApiProperty({ description: 'state is SOLD: by a sale, or set by hand' })
  isSold!: boolean;
  @ApiProperty({ type: BranchRefDto, nullable: true })
  branch!: BranchRefDto | null;
  @ApiProperty({ enum: DiscountType, enumName: 'DiscountType', nullable: true })
  discountType!: DiscountType | null;
  @ApiProperty() discountValue!: string;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({
    type: UserRefDto,
    nullable: true,
    description: 'Who listed it; null for devices listed before 2026-12-30',
  })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class PreOwnedListDto implements PaginatedResult<PreOwnedDto> {
  @ApiProperty({ type: [PreOwnedDto] }) items!: PreOwnedDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class PreOwnedModelDto {
  @ApiProperty() productId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ type: String, nullable: true }) imageUrl!: string | null;
  @ApiProperty({ description: 'Available now' }) devices!: number;
  @ApiProperty({ type: String, nullable: true, description: 'The cheapest' })
  fromPrice!: string | null;
}

export class PreOwnedModelListDto implements PaginatedResult<PreOwnedModelDto> {
  @ApiProperty({ type: [PreOwnedModelDto] }) items!: PreOwnedModelDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

/** The heading of a product's page of used devices. */
export class PreOwnedModelPageDto extends PreOwnedModelDto {
  @ApiProperty({ type: String, nullable: true }) metaTitle!: string | null;
  @ApiProperty({ type: String, nullable: true })
  metaDescription!: string | null;
  @ApiProperty({ type: String, nullable: true })
  longDescription!: string | null;
}

class FilterRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
}

class FilterValueDto {
  @ApiProperty() id!: string;
  @ApiProperty() value!: string;
}

class FilterAttributeDto {
  @ApiProperty({ example: 'Storage' }) name!: string;
  @ApiProperty({ type: [FilterValueDto] }) values!: FilterValueDto[];
}

export class PreOwnedFiltersDto {
  @ApiProperty({ type: [FilterRefDto] }) brands!: FilterRefDto[];
  @ApiProperty({ type: [FilterRefDto] }) categories!: FilterRefDto[];
  @ApiProperty({ type: [FilterAttributeDto] })
  attributes!: FilterAttributeDto[];
}
