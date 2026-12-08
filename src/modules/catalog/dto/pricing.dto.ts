import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { CUSTOMER_TYPES, type CustomerType } from '../pricing/selling-price.js';

export class PricingQueryDto {
  @ApiPropertyOptional({
    enum: CUSTOMER_TYPES,
    default: 'RETAIL',
    description:
      'DEALER and B2B pay the dealer or B2B price where the variant has one',
  })
  @IsOptional()
  @IsIn(CUSTOMER_TYPES)
  customerType?: CustomerType;
}

export class AppliedOfferDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({
    enum: ['PERCENT', 'FIXED', 'PRICE'],
    description: 'Off the MRP, or the price itself',
  })
  type!: 'PERCENT' | 'FIXED' | 'PRICE';

  @ApiProperty({ example: '20.00' })
  amount!: string;
}

/** Amounts are strings with 2 decimals. */
export class VariantPricingDto {
  @ApiProperty()
  variantId!: string;

  @ApiProperty({ enum: CUSTOMER_TYPES })
  customerType!: CustomerType;

  @ApiProperty({ example: '3999.00', description: 'MRP' })
  maxRetailPrice!: string;

  @ApiProperty({ type: String, nullable: true })
  retailPrice!: string | null;

  @ApiProperty({ type: String, nullable: true })
  dealerPrice!: string | null;

  @ApiProperty({ type: String, nullable: true })
  b2bPrice!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '10.00' })
  discountPercent!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '700.00' })
  discountFixed!: string | null;

  @ApiProperty({
    type: AppliedOfferDto,
    nullable: true,
    description: 'The running offer that sets the price',
  })
  offer!: AppliedOfferDto | null;

  @ApiProperty({
    example: '3299.00',
    description:
      "MRP less the offer's discount, else the variant's percent discount, else its fixed discount",
  })
  sellingPrice!: string;

  @ApiProperty({
    example: '3299.00',
    description:
      'What this customer type pays: the dealer or B2B price where set, otherwise the selling price',
  })
  price!: string;
}
