import { ApiProperty } from '@nestjs/swagger';
import { VariantLookupItemDto } from '../../sales/dto/sale-lookups.dto.js';

/** `GET /lookups/stock-variants`. The id is the variant's. */
export class StockVariantLookupItemDto extends VariantLookupItemDto {
  @ApiProperty({
    description:
      'In stock at the branch; without one, at every branch you work in',
  })
  quantity!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3999.00',
    description: 'Maximum retail price; null when unpriced',
  })
  mrp!: string | null;
}
