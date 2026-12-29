import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ProductDisplayFlag } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { ShopPaginationDto } from '../../../common/pagination/pagination.dto.js';
import { BooleanQuery } from '../../cms/dto/fields.js';
import { RatingSummaryDto } from '../../cms/dto/reviews.dto.js';
import { SeoFieldsDto } from '../../product-content/dto/seo.dto.js';
import { PublicCouponDto } from '../../promotions/dto/coupon.dto.js';

const Text = () => ApiProperty({ type: String, nullable: true });

export class StoreQueryDto {
  @ApiPropertyOptional({
    description: "An online store's slug; left out: what every store shows",
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  store?: string;
}

export class RefurbishedQueryDto {
  @BooleanQuery('With refurbished products') isRefurbished?: boolean;
}

export class ShopRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
}

export class ProductCardDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
  @Text() headline!: string | null;
  @Text() imageUrl!: string | null;
  @ApiProperty({ type: ShopRefDto, nullable: true }) brand!: ShopRefDto | null;
  @ApiProperty({ type: ShopRefDto }) category!: ShopRefDto;
  @ApiProperty({ description: 'The variant the price is of' })
  variantId!: string;
  @ApiProperty({ description: 'With the running offer' }) price!: string;
  @ApiProperty({ description: 'MRP' }) regularPrice!: string;
  @Text() offerTitle!: string | null;
  @ApiProperty() inStock!: boolean;
  @ApiProperty() isPreorder!: boolean;
  @ApiProperty({
    enum: ProductDisplayFlag,
    enumName: 'ProductDisplayFlag',
    isArray: true,
  })
  displayFlags!: ProductDisplayFlag[];
  @ApiProperty() isRefurbished!: boolean;
  @ApiProperty({ type: Number, nullable: true }) rating!: number | null;
  @ApiProperty() reviewCount!: number;
  @ApiProperty() createdAt!: Date;
}

export class ProductCardListDto {
  @ApiProperty({ type: [ProductCardDto] }) items!: ProductCardDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
  @ApiProperty({ type: [ShopRefDto], description: 'To choose from' })
  brands!: ShopRefDto[];
}

export class CatalogueQueryDto extends ShopPaginationDto {
  @ApiPropertyOptional({ description: 'A slug; with everything under it' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  category?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Slugs, comma-separated',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  )
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  brand?: string[];

  @BooleanQuery('In stock or taking pre-orders') inStock?: boolean;
  @BooleanQuery('Added in the last 30 days') isNew?: boolean;
  @BooleanQuery() isRefurbished?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumberString()
  @MaxLength(15)
  minPrice?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumberString()
  @MaxLength(15)
  maxPrice?: string;

  @ApiPropertyOptional({
    enum: ProductDisplayFlag,
    enumName: 'ProductDisplayFlag',
  })
  @IsOptional()
  @IsEnum(ProductDisplayFlag)
  flag?: ProductDisplayFlag;

  @ApiPropertyOptional({
    enum: ['price_asc', 'price_desc', 'newest'],
    description: 'Default: best match, then in stock first',
  })
  @IsOptional()
  @IsIn(['price_asc', 'price_desc', 'newest'])
  override sortBy?: 'price_asc' | 'price_desc' | 'newest' = undefined;
}

// ---------------------------------------------------------------- categories

export class CategoryNodeDto extends ShopRefDto {
  @Text() logoUrl!: string | null;
  @ApiProperty({ type: () => [CategoryNodeDto] }) children!: CategoryNodeDto[];
}

export class CategoryNodeListDto {
  @ApiProperty({ type: [CategoryNodeDto] }) items!: CategoryNodeDto[];
}

export class ShowcaseCategoryDto extends ShopRefDto {
  @Text() logoUrl!: string | null;
  @ApiProperty({ type: [ProductCardDto] }) products!: ProductCardDto[];
}

export class ShowcaseDto {
  @ApiProperty({ type: [ShowcaseCategoryDto] }) items!: ShowcaseCategoryDto[];
}

export class ShopCategoryDto extends ShopRefDto {
  @Text() title!: string | null;
  @Text() description!: string | null;
  @Text() logoUrl!: string | null;
  @Text() secondaryLogoUrl!: string | null;
  @Text() bannerUrl!: string | null;
  @Text() infoBannerUrl!: string | null;
  @ApiProperty({ type: [ShopRefDto], description: 'Top first, itself last' })
  breadcrumbs!: ShopRefDto[];
  @ApiProperty({ type: [CategoryNodeDto] }) children!: CategoryNodeDto[];
  @ApiProperty({ type: SeoFieldsDto }) seo!: SeoFieldsDto;
}

export class BrandCardDto extends ShopRefDto {
  @Text() tagline!: string | null;
  @Text() logoUrl!: string | null;
  @ApiProperty() productCount!: number;
}

export class BrandCardListDto {
  @ApiProperty({ type: [BrandCardDto] }) items!: BrandCardDto[];
}

export class ShopBrandDto extends BrandCardDto {
  @Text() title!: string | null;
  @Text() description!: string | null;
  @Text() secondaryLogoUrl!: string | null;
  @Text() infoBannerUrl!: string | null;
  @Text() shopBannerUrl!: string | null;
  @Text() androidAppUrl!: string | null;
  @Text() iosAppUrl!: string | null;
  @ApiProperty({ type: SeoFieldsDto }) seo!: SeoFieldsDto;
}

// ------------------------------------------------------------------- product

export class ShopVariantValueDto {
  @ApiProperty() id!: string;
  @ApiProperty() attribute!: string;
  @ApiProperty() value!: string;
  @Text() colorHex!: string | null;
}

export class ShopVariantDto {
  @ApiProperty() id!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() name!: string;
  @ApiProperty() price!: string;
  @ApiProperty() regularPrice!: string;
  @Text() offerTitle!: string | null;
  @ApiProperty({ description: 'Units that can be ordered' }) stock!: number;
  @ApiProperty() isPreorder!: boolean;
  @ApiProperty({ type: [ShopVariantValueDto] }) values!: ShopVariantValueDto[];
}

export class ShopImageDto {
  @ApiProperty() url!: string;
  @Text() altText!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The colour it shows (a value of the variants)',
  })
  valueId!: string | null;
  @ApiProperty() isPrimary!: boolean;
}

export class ShopVideoDto {
  @ApiProperty() url!: string;
  @Text() title!: string | null;
  @Text() valueId!: string | null;
}

export class ShopSpecItemDto {
  @Text() name!: string | null;
  @ApiProperty() details!: string;
}

export class ShopSpecGroupDto {
  @ApiProperty() name!: string;
  @ApiProperty({ type: [ShopSpecItemDto] }) items!: ShopSpecItemDto[];
}

export class ShopCarePlanDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ description: "Of the item's price" }) percent!: string;
  @Text() description!: string | null;
}

export class ShopGiftVariantDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class ShopGiftDto {
  @ApiProperty() productId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() quantity!: number;
  @Text() imageUrl!: string | null;
  @ApiProperty({
    type: [ShopGiftVariantDto],
    description: 'Choose one: giftVariantId of the cart item',
  })
  variants!: ShopGiftVariantDto[];
}

export class ShopProductDto extends ProductCardDto {
  @Text() code!: string | null;
  @Text() shortDescription!: string | null;
  @Text() description!: string | null;
  @ApiProperty({ type: [String] }) tags!: string[];
  @Text() weight!: string | null;
  @Text() dimensions!: string | null;
  @Text() materials!: string | null;
  @Text() otherInfo!: string | null;
  @ApiProperty() isChinese!: boolean;
  @ApiProperty() isUnofficial!: boolean;
  @ApiProperty() hasOfficialWarranty!: boolean;
  @ApiProperty({ type: Number, nullable: true }) warrantyDays!: number | null;
  @Text() warrantyText!: string | null;
  @Text() serviceWarranty!: string | null;
  @ApiProperty() purchasePoint!: number;
  @Text() bookingAmount!: string | null;
  @ApiProperty({ type: [ShopRefDto] }) breadcrumbs!: ShopRefDto[];
  @ApiProperty({ type: [ShopVariantDto] }) variants!: ShopVariantDto[];
  @ApiProperty({ type: [ShopImageDto] }) images!: ShopImageDto[];
  @ApiProperty({ type: [ShopVideoDto] }) videos!: ShopVideoDto[];
  @ApiProperty({ type: [ShopSpecGroupDto] }) specs!: ShopSpecGroupDto[];
  @ApiProperty({ type: [ShopCarePlanDto] }) carePlans!: ShopCarePlanDto[];
  @ApiProperty({ type: [ShopGiftDto] }) gifts!: ShopGiftDto[];
  @ApiProperty({ type: RatingSummaryDto }) reviews!: RatingSummaryDto;
  @ApiProperty({
    type: PublicCouponDto,
    nullable: true,
    description: 'The closest public coupon for it',
  })
  coupon!: PublicCouponDto | null;
  @ApiProperty({ type: SeoFieldsDto }) seo!: SeoFieldsDto;
  @ApiProperty({ type: [ProductCardDto] }) related!: ProductCardDto[];
}

export class ProductSlugDto {
  @ApiProperty() slug!: string;
  @ApiProperty() updatedAt!: Date;
}

export class ProductSlugListDto {
  @ApiProperty({ type: [ProductSlugDto] }) items!: ProductSlugDto[];
}
