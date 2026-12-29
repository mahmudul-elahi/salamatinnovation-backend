import {
  ApiProperty,
  ApiPropertyOptional,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import {
  ProductDisplayFlag,
  ProductStatus,
  TrackingMode,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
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
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { IsMoney, IsPercent } from '../../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { VariantPricingDto } from './pricing.dto.js';
import {
  SlugField,
  TagsField,
  toBoolean,
  trim,
  trimToNull,
} from './catalog-fields.js';

/** The price fields of a variant; amounts as strings with up to 2 decimals. */
export class VariantPriceFieldsDto {
  @ApiPropertyOptional({
    example: '3999.00',
    description:
      'MRP, the base of the selling price. Required for a new variant. Needs prices:write to change.',
  })
  @IsOptionalNotNull()
  @IsMoney()
  maxRetailPrice?: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: '3799.00' })
  @IsOptional()
  @IsMoney()
  retailPrice?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '3500.00',
    description: 'What dealers pay',
  })
  @IsOptional()
  @IsMoney()
  dealerPrice?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '3600.00',
    description: 'What B2B buyers pay',
  })
  @IsOptional()
  @IsMoney()
  b2bPrice?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '10',
    description: 'Discount off the MRP in percent; wins over discountFixed',
  })
  @IsOptional()
  @IsPercent()
  discountPercent?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '700.00',
    description: 'Discount off the MRP as an amount',
  })
  @IsOptional()
  @IsMoney()
  discountFixed?: string | null;
}

export class VariantInputDto extends VariantPriceFieldsDto {
  @ApiProperty({ example: 'SGS24-8-256-BLK' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  sku!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '8801234567897',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  barcode?: string | null;

  @ApiProperty({
    type: [String],
    description:
      'One value per attribute of the product, e.g. 8GB, 256GB, Black; empty for a product without options. Identifies the variant: on edit, a row with the same values is the same variant.',
  })
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  attributeValueIds!: string[];

  @ApiPropertyOptional({ default: false, description: 'Pre-booking only' })
  @IsOptionalNotNull()
  @IsBoolean()
  isPreorder?: boolean;

  @ApiPropertyOptional({
    default: true,
    description:
      'Off: the website shows it as out of stock, whatever the branches hold. The counter follows the real stock. A pre-order variant can still be booked.',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isInStock?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateProductDto {
  @ApiProperty({ example: 'Samsung Galaxy S24' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @SlugField()
  slug?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Product code (Laravel product_code); unique',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  code?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  sku?: string | null;

  @ApiProperty({ description: 'GET /lookups/categories' })
  @IsUUID()
  categoryId!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'GET /lookups/brands',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsUUID()
  brandId?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  headline?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  shortDescription?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'HTML' })
  @IsOptional()
  @IsString()
  @MaxLength(200000)
  description?: string | null;

  @TagsField()
  tags?: string[];

  @ApiPropertyOptional({ type: String, nullable: true, example: '168 g' })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  weight?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '147 x 70.6 x 7.6 mm',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  dimensions?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  materials?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  otherInfo?: string | null;

  @ApiPropertyOptional({
    enum: TrackingMode,
    enumName: 'TrackingMode',
    default: TrackingMode.NONE,
    description: 'SERIAL: every unit has a serial or IMEI (step 14)',
  })
  @IsOptionalNotNull()
  @IsEnum(TrackingMode)
  tracking?: TrackingMode;

  @ApiPropertyOptional({
    enum: ProductStatus,
    enumName: 'ProductStatus',
    default: ProductStatus.ACTIVE,
  })
  @IsOptionalNotNull()
  @IsEnum(ProductStatus)
  status?: ProductStatus;

  @ApiPropertyOptional({
    enum: ProductDisplayFlag,
    enumName: 'ProductDisplayFlag',
    isArray: true,
    description:
      'Storefront placements: slider, new arrival, coming soon, featured',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayUnique()
  @IsEnum(ProductDisplayFlag, { each: true })
  displayFlags?: ProductDisplayFlag[];

  @ApiPropertyOptional({
    default: false,
    description: 'Shown on the online stores; needs products:publish',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isOnline?: boolean;

  @ApiPropertyOptional({
    default: false,
    description: 'Sold only at the counter; never online',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  posOnly?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptionalNotNull()
  @IsBoolean()
  isChinese?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptionalNotNull()
  @IsBoolean()
  isUnofficial?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptionalNotNull()
  @IsBoolean()
  isRefurbished?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptionalNotNull()
  @IsBoolean()
  hasOfficialWarranty?: boolean;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 365 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(36500)
  warrantyDays?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  warrantyText?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'A shared text (GET /warranty-texts), shown instead of warrantyText; null for none',
  })
  @IsOptional()
  @IsUUID()
  warrantyTextId?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(190)
  serviceWarranty?: string | null;

  @ApiPropertyOptional({
    default: 0,
    description: 'Loyalty points per unit sold',
  })
  @IsOptionalNotNull()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  purchasePoint?: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '5000.00',
    description: 'Pre-booking deposit',
  })
  @IsOptional()
  @IsMoney()
  bookingAmount?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortNumber?: number | null;

  @ApiPropertyOptional({
    type: [String],
    description:
      'The attributes the variants differ by, in display order. Default: in the order the first variant lists its values.',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  attributeIds?: string[];

  @ApiProperty({
    type: [VariantInputDto],
    description:
      'At least one. On edit the list replaces the old one: rows match existing variants by their values, new combinations are added, and variants left out are deleted (refused while they have history; deactivate those instead).',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => VariantInputDto)
  variants!: VariantInputDto[];
}

/** Send only what changes; `variants` replaces the list. */
export class UpdateProductDto extends PartialType(
  CreateProductDto,
  UPDATE_DTO_OPTIONS,
) {}

/** The list screen's switches (Laravel product-status, product-ecommerce…). */
export class ProductFlagsDto extends PartialType(
  PickType(CreateProductDto, [
    'status',
    'displayFlags',
    'isOnline',
    'posOnly',
    'isChinese',
    'isUnofficial',
    'isRefurbished',
    'hasOfficialWarranty',
  ] as const),
  UPDATE_DTO_OPTIONS,
) {}

export class VariantUpdateDto extends VariantPriceFieldsDto {
  @ApiProperty()
  @IsUUID()
  id!: string;

  @ApiPropertyOptional()
  @Transform(trim)
  @IsOptionalNotNull()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  sku?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  barcode?: string | null;

  @ApiPropertyOptional()
  @IsOptionalNotNull()
  @IsBoolean()
  isPreorder?: boolean;

  @ApiPropertyOptional({ description: 'Off: out of stock on the website' })
  @IsOptionalNotNull()
  @IsBoolean()
  isInStock?: boolean;

  @ApiPropertyOptional()
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    example: '3299.00',
    description:
      'The price to sell at, as the variant screen edits it (Laravel sale_price): sets discountFixed to MRP minus it and clears discountPercent. Not with discountPercent or discountFixed.',
  })
  @IsOptionalNotNull()
  @IsMoney()
  salePrice?: string;
}

export class VariantsUpdateDto {
  @ApiProperty({
    type: [VariantUpdateDto],
    description: 'Variants of this product to change; send only what changes',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => VariantUpdateDto)
  items!: VariantUpdateDto[];
}

export const PRODUCT_SORT_FIELDS = [
  'name',
  'createdAt',
  'updatedAt',
  'sortNumber',
] as const;

export class ProductListQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    enum: PRODUCT_SORT_FIELDS,
    description: 'Default: newest first',
  })
  @IsOptional()
  @IsIn(PRODUCT_SORT_FIELDS)
  override sortBy?: (typeof PRODUCT_SORT_FIELDS)[number] = undefined;

  @ApiPropertyOptional({
    description: 'In this category or any below it',
  })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @ApiPropertyOptional({ enum: ProductStatus, enumName: 'ProductStatus' })
  @IsOptional()
  @IsEnum(ProductStatus)
  status?: ProductStatus;

  @ApiPropertyOptional({
    enum: ProductDisplayFlag,
    enumName: 'ProductDisplayFlag',
    description: 'Has this storefront placement',
  })
  @IsOptional()
  @IsEnum(ProductDisplayFlag)
  flag?: ProductDisplayFlag;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isOnline?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  posOnly?: boolean;

  @ApiPropertyOptional({ enum: TrackingMode, enumName: 'TrackingMode' })
  @IsOptional()
  @IsEnum(TrackingMode)
  tracking?: TrackingMode;

  @ApiPropertyOptional({ description: 'Deleted products instead' })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  deleted?: boolean;
}

export class RefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class PriceSpanDto {
  @ApiProperty({ example: '3299.00' })
  min!: string;

  @ApiProperty({ example: '4499.00' })
  max!: string;
}

export class ProductDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty({ type: String, nullable: true })
  code!: string | null;

  @ApiProperty({ type: String, nullable: true })
  sku!: string | null;

  @ApiProperty({ type: RefDto })
  category!: RefDto;

  @ApiProperty({ type: RefDto, nullable: true })
  brand!: RefDto | null;

  @ApiProperty({ enum: TrackingMode, enumName: 'TrackingMode' })
  tracking!: TrackingMode;

  @ApiProperty({ enum: ProductStatus, enumName: 'ProductStatus' })
  status!: ProductStatus;

  @ApiProperty({
    enum: ProductDisplayFlag,
    enumName: 'ProductDisplayFlag',
    isArray: true,
  })
  displayFlags!: ProductDisplayFlag[];

  @ApiProperty()
  isOnline!: boolean;

  @ApiProperty()
  posOnly!: boolean;

  @ApiProperty()
  isChinese!: boolean;

  @ApiProperty()
  isUnofficial!: boolean;

  @ApiProperty()
  isRefurbished!: boolean;

  @ApiProperty()
  hasOfficialWarranty!: boolean;

  @ApiProperty({ type: String, nullable: true })
  thumbnailUrl!: string | null;

  @ApiProperty({ description: 'Active variants' })
  variantCount!: number;

  @ApiProperty({
    type: PriceSpanDto,
    nullable: true,
    description: 'Lowest and highest selling price of its active variants',
  })
  sellingPrice!: PriceSpanDto | null;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty({ description: 'Specifications filled in' })
  specCount!: number;

  @ApiProperty({ type: [RefDto], description: 'In their order' })
  carePlans!: RefDto[];

  @ApiProperty({ type: Date, nullable: true })
  deletedAt!: Date | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class ProductListDto implements PaginatedResult<ProductDto> {
  @ApiProperty({ type: [ProductDto] })
  items!: ProductDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class VariantValueDto {
  @ApiProperty()
  attributeId!: string;

  @ApiProperty({ example: 'Storage' })
  attribute!: string;

  @ApiProperty()
  id!: string;

  @ApiProperty({ example: '256GB' })
  value!: string;

  @ApiProperty({ type: String, nullable: true })
  colorHex!: string | null;
}

export class VariantDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty({ type: String, nullable: true })
  barcode!: string | null;

  @ApiProperty({ example: '8GB / 256GB / Black' })
  name!: string;

  @ApiProperty({ type: [VariantValueDto] })
  values!: VariantValueDto[];

  @ApiProperty()
  isPreorder!: boolean;

  @ApiProperty({
    description:
      'The switch staff set, not the count: off shows it as out of stock on the website',
  })
  isInStock!: boolean;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty({ type: VariantPricingDto, nullable: true })
  pricing!: VariantPricingDto | null;
}

export class ProductAttributeValueDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  value!: string;

  @ApiProperty({ type: String, nullable: true })
  colorHex!: string | null;
}

export class ProductAttributeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  isColor!: boolean;

  @ApiProperty({
    type: [ProductAttributeValueDto],
    description: 'The values its variants use',
  })
  values!: ProductAttributeValueDto[];
}

export class ProductDetailDto extends ProductDto {
  @ApiProperty({ type: String, nullable: true })
  headline!: string | null;

  @ApiProperty({ type: String, nullable: true })
  shortDescription!: string | null;

  @ApiProperty({ type: String, nullable: true })
  description!: string | null;

  @ApiProperty({ type: String, nullable: true })
  weight!: string | null;

  @ApiProperty({ type: String, nullable: true })
  dimensions!: string | null;

  @ApiProperty({ type: String, nullable: true })
  materials!: string | null;

  @ApiProperty({ type: String, nullable: true })
  otherInfo!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  warrantyDays!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Its own text; sharedWarrantyText is shown instead when set',
  })
  warrantyText!: string | null;

  @ApiProperty({ type: String, nullable: true })
  warrantyTextId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The text of warrantyTextId; an edit there shows here',
  })
  sharedWarrantyText!: string | null;

  @ApiProperty({ type: String, nullable: true })
  serviceWarranty!: string | null;

  @ApiProperty()
  purchasePoint!: number;

  @ApiProperty({ type: String, nullable: true })
  bookingAmount!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  sortNumber!: number | null;

  @ApiProperty({ type: [ProductAttributeDto] })
  attributes!: ProductAttributeDto[];

  @ApiProperty({
    type: [VariantDto],
    description: 'Active and inactive, in their order',
  })
  variants!: VariantDto[];

  @ApiProperty({ type: RefDto, nullable: true })
  createdBy!: RefDto | null;
}

export class VariantListDto {
  @ApiProperty({ type: [VariantDto] })
  items!: VariantDto[];
}
