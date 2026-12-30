import { ApiProperty } from '@nestjs/swagger';
import { TrackingMode } from '@prisma/client';
import { LookupItemDto } from '../../lookups/dto/lookup.dto.js';

/** The variant fields the lookup items of a line or unit carry. */
export class VariantLookupItemDto extends LookupItemDto {
  @ApiProperty() variantId!: string;
  @ApiProperty() sku!: string;
  @ApiProperty({ type: String, nullable: true }) variantName!: string | null;
  @ApiProperty() productId!: string;
  @ApiProperty() productName!: string;
  @ApiProperty({ enum: TrackingMode, enumName: 'TrackingMode' })
  tracking!: TrackingMode;
}

/** `GET /lookups/pos-variants`. The id is the variant's. */
export class PosVariantLookupItemDto extends VariantLookupItemDto {
  @ApiProperty({ description: 'In stock at the selected branch' })
  stock!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3899.00',
    description:
      "The price for the customerId filter's price type (else retail); null when unpriced",
  })
  price!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '3999.00' })
  mrp!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3100.0000',
    description:
      "What the next unit sold costs: the selected branch's average cost. null without inventory:costs, or when it was never in stock there",
  })
  cost!: string | null;
}

/**
 * `GET /lookups/pos-serials`: a unit in stock (status IN_STOCK) at the
 * selected branch. The id is the unit's.
 */
export class PosSerialLookupItemDto extends VariantLookupItemDto {
  @ApiProperty({ example: '356789104512345' }) serial!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3899.00',
    description:
      "The price for the customerId filter's price type (else retail); null when unpriced",
  })
  price!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3999.00',
    description: "The unit's own MRP, else the variant's",
  })
  mrp!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3100.0000',
    description:
      "What this unit cost, else the branch's average cost. null without inventory:costs",
  })
  cost!: string | null;
}

class LookupCustomerDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() phone!: string;
}

/** `GET /lookups/sale-return-items`: a sale line that can come back. */
export class SaleReturnLookupItemDto extends VariantLookupItemDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null for goods without serials',
  })
  serial!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3899.00',
    description: 'Paid per unit',
  })
  unitPrice!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '0.00' })
  careCharge!: string | null;
  @ApiProperty({ description: 'Units left to return' }) available!: number;
  @ApiProperty() saleId!: string;
  @ApiProperty({ example: 'PS-000123' }) saleNumber!: string;
  @ApiProperty({ type: LookupCustomerDto }) customer!: LookupCustomerDto;
}
