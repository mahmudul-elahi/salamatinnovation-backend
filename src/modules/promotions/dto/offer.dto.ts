import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { DiscountType, OfferType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { IsMoney } from '../../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import {
  SlugField,
  trim,
  trimToNull,
} from '../../catalog/dto/catalog-fields.js';
import { StockVariantDto } from '../../inventory/dto/common.dto.js';

export class OfferItemInputDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Its price during the offer, at most the MRP. Leave out with a discount, or to keep the normal price.',
  })
  @IsOptional()
  @IsMoney()
  specialPrice?: string | null;

  @ApiPropertyOptional({
    enum: DiscountType,
    enumName: 'DiscountType',
    nullable: true,
  })
  @IsOptional()
  @IsEnum(DiscountType)
  discountType?: DiscountType | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Off the MRP: a percentage or an amount',
  })
  @IsOptional()
  @IsMoney()
  discountAmount?: string | null;
}

export class CreateOfferDto {
  @ApiProperty({ example: 'Winter flash sale' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  title!: string;

  @SlugField()
  slug?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  description?: string | null;

  @ApiProperty({ enum: OfferType, enumName: 'OfferType' })
  @IsEnum(OfferType)
  type!: OfferType;

  @ApiProperty({ example: '2026-12-09T04:00:00.000Z' })
  @IsISO8601({ strict: true })
  startsAt!: string;

  @ApiProperty({ example: '2026-12-11T17:59:59.000Z' })
  @IsISO8601({ strict: true })
  endsAt!: string;

  @ApiPropertyOptional({
    default: 0,
    description: 'When two offers have the same product, the highest wins',
  })
  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(1000)
  priority?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: [OfferItemInputDto],
    description: 'Replaces the ones it has',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique((item: OfferItemInputDto) => item.variantId)
  @ValidateNested({ each: true })
  @Type(() => OfferItemInputDto)
  items?: OfferItemInputDto[];
}

export class UpdateOfferDto extends PartialType(
  CreateOfferDto,
  UPDATE_DTO_OPTIONS,
) {}

export const OFFER_STATES = [
  'RUNNING',
  'SCHEDULED',
  'ENDED',
  'INACTIVE',
] as const;
export type OfferState = (typeof OFFER_STATES)[number];

export class OfferQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: OfferType, enumName: 'OfferType' })
  @IsOptional()
  @IsEnum(OfferType)
  type?: OfferType;

  @ApiPropertyOptional({ enum: OFFER_STATES })
  @IsOptional()
  @IsIn(OFFER_STATES)
  state?: OfferState;
}

export class PublicOfferDto {
  @ApiProperty() id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty({ type: String, nullable: true }) bannerUrl!: string | null;
  @ApiProperty({ enum: OfferType, enumName: 'OfferType' }) type!: OfferType;
  @ApiProperty() startsAt!: Date;
  @ApiProperty() endsAt!: Date;
}

export class OfferDto extends PublicOfferDto {
  @ApiProperty({ enum: OFFER_STATES }) state!: OfferState;
  @ApiProperty() priority!: number;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() itemCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class OfferListDto implements PaginatedResult<OfferDto> {
  @ApiProperty({ type: [OfferDto] }) items!: OfferDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class OfferItemDto {
  @ApiProperty({ type: StockVariantDto }) variant!: StockVariantDto;
  @ApiProperty({ enum: DiscountType, enumName: 'DiscountType', nullable: true })
  discountType!: DiscountType | null;
  @ApiProperty({ type: String, nullable: true }) discountAmount!: string | null;
  @ApiProperty({ type: String, nullable: true }) specialPrice!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'MRP' })
  maxRetailPrice!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'What it sells for while this offer sets its price',
  })
  offerPrice!: string | null;
}

export class OfferDetailDto extends OfferDto {
  @ApiProperty({ type: [OfferItemDto] }) items!: OfferItemDto[];
}

export class PublicOfferListDto {
  @ApiProperty({ type: [PublicOfferDto] }) items!: PublicOfferDto[];
}

export class OfferProductDto {
  @ApiProperty({ type: StockVariantDto }) variant!: StockVariantDto;
  @ApiProperty({ description: "The product's page" }) slug!: string;
  @ApiProperty({ type: String, nullable: true }) imageUrl!: string | null;
  @ApiProperty({ description: 'MRP' }) regularPrice!: string;
  @ApiProperty({ description: 'Today' }) price!: string;
  @ApiProperty({ description: 'Off the MRP' }) discountPercent!: number;
}

export class PublicOfferDetailDto extends PublicOfferDto {
  @ApiProperty({ type: [OfferProductDto] }) products!: OfferProductDto[];
}
