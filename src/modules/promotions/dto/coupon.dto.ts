import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { DiscountType, SalesChannel } from '@prisma/client';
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
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { IsMoney } from '../../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { IsDay } from '../../accounting/dto/common.dto.js';
import { COUPON_STATES, type CouponState } from '../coupon-rules.js';

const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

/** A code a customer or cashier typed; null or blank: none. */
export const toCouponCode = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() || null : value;

const TargetIds = (what: string) => (target: object, key: string) => {
  ApiPropertyOptional({ type: [String], description: what })(target, key);
  IsOptionalNotNull()(target, key);
  IsArray()(target, key);
  ArrayMaxSize(500)(target, key);
  ArrayUnique()(target, key);
  IsUUID('all', { each: true })(target, key);
};

export class CreateCouponDto {
  @ApiProperty({ example: 'EID10' })
  @Transform(upper)
  @Matches(/^[A-Z0-9_-]{3,50}$/, {
    message: 'code is 3 to 50 letters, digits, dashes and underscores',
  })
  code!: string;

  @ApiProperty({ enum: DiscountType, enumName: 'DiscountType' })
  @IsEnum(DiscountType)
  discountType!: DiscountType;

  @ApiProperty({ example: '10', description: 'A percentage, or an amount' })
  @IsMoney()
  discountValue!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'What the goods must come to, after their own discounts',
  })
  @IsOptional()
  @IsMoney()
  minPurchase?: string | null;

  @ApiProperty({ example: '2026-12-09' })
  @IsDay('startDate')
  startDate!: string;

  @ApiProperty({ example: '2026-12-31', description: 'The last day it works' })
  @IsDay('endDate')
  endDate!: string;

  @ApiPropertyOptional({ type: Number, nullable: true, description: 'In all' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  usageLimit?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    default: 1,
    description: 'Null: no limit',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  perCustomerLimit?: number | null;

  @ApiPropertyOptional({
    default: false,
    description: 'Shown on the storefront',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isPublic?: boolean;

  @ApiPropertyOptional({
    enum: SalesChannel,
    enumName: 'SalesChannel',
    isArray: true,
    default: [SalesChannel.ONLINE],
    description: 'Online orders, the counter, or both',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsEnum(SalesChannel, { each: true })
  channels?: SalesChannel[];

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Only for customers of this elite tier and above',
  })
  @IsOptional()
  @IsUUID()
  minTierId?: string | null;

  @TargetIds('With no product, category, brand or used device: everything')
  productIds?: string[];

  @TargetIds('With the categories below them')
  categoryIds?: string[];

  @TargetIds('Brands')
  brandIds?: string[];

  @TargetIds('Used devices for sale (GET /pre-owned)')
  preOwnedIds?: string[];

  @ApiPropertyOptional({
    default: false,
    description:
      'For every used device, the ones added later too. Other targets can be added to it.',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  allPreOwned?: boolean;
}

export class UpdateCouponDto extends PartialType(
  CreateCouponDto,
  UPDATE_DTO_OPTIONS,
) {}

export class CouponQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: COUPON_STATES })
  @IsOptional()
  @IsIn(COUPON_STATES)
  state?: CouponState;
}

export const COUPON_TARGET_TYPES = [
  'PRODUCT',
  'CATEGORY',
  'BRAND',
  'PRE_OWNED',
  'ALL_PRE_OWNED',
] as const;

export class CouponTargetDto {
  @ApiProperty({ enum: COUPON_TARGET_TYPES })
  type!: (typeof COUPON_TARGET_TYPES)[number];
  @ApiProperty({ description: 'For ALL_PRE_OWNED: "ALL_PRE_OWNED"' })
  id!: string;
  @ApiProperty() name!: string;
}

/** What customers may know. */
export class PublicCouponDto {
  @ApiProperty() code!: string;
  @ApiProperty({ enum: DiscountType, enumName: 'DiscountType' })
  discountType!: DiscountType;
  @ApiProperty() discountValue!: string;
  @ApiProperty({ type: String, nullable: true }) minPurchase!: string | null;
  @ApiProperty() startDate!: string;
  @ApiProperty() endDate!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Only from this elite tier up',
  })
  minTier!: string | null;
  @ApiProperty({
    type: [CouponTargetDto],
    description: 'What it is for; none: everything',
  })
  targets!: CouponTargetDto[];
}

export class PublicCouponListDto {
  @ApiProperty({ type: [PublicCouponDto] }) items!: PublicCouponDto[];
}

export class CouponDto extends PublicCouponDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: COUPON_STATES, description: 'Today' })
  state!: CouponState;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() isPublic!: boolean;
  @ApiProperty({ description: 'For every used device' }) allPreOwned!: boolean;
  @ApiProperty({ enum: SalesChannel, enumName: 'SalesChannel', isArray: true })
  channels!: SalesChannel[];
  @ApiProperty({ type: Number, nullable: true }) usageLimit!: number | null;
  @ApiProperty({ type: Number, nullable: true })
  perCustomerLimit!: number | null;
  @ApiProperty({ type: String, nullable: true }) minTierId!: string | null;
  @ApiProperty({
    description: 'Orders and sales with it, without cancelled and deleted ones',
  })
  uses!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class CouponListDto implements PaginatedResult<CouponDto> {
  @ApiProperty({ type: [CouponDto] }) items!: CouponDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class CouponUseDto {
  @ApiProperty({ enum: ['ORDER', 'SALE'] }) type!: 'ORDER' | 'SALE';
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'ORD-20261209-000012' }) number!: string;
  @ApiProperty() customer!: string;
  @ApiProperty() phone!: string;
  @ApiProperty() discount!: string;
  @ApiProperty() at!: Date;
}

export class CouponUseListDto implements PaginatedResult<CouponUseDto> {
  @ApiProperty({ type: [CouponUseDto] }) items!: CouponUseDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
