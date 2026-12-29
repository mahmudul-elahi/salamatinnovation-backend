import { ApiProperty } from '@nestjs/swagger';
import { VariantLookupItemDto } from '../../sales/dto/sale-lookups.dto.js';

class LookupSupplierDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() phone!: string;
}

/** `GET /lookups/purchase-variants`. The id is the variant's. */
export class PurchaseVariantLookupItemDto extends VariantLookupItemDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3200.00',
    description: 'Last paid for one; null if never bought',
  })
  lastPrice!: string | null;
}

/** `GET /lookups/purchase-return-items`: a purchase line that can go back. */
export class PurchaseReturnLookupItemDto extends VariantLookupItemDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null for goods without serials',
  })
  serial!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '3200.00',
    description: 'Paid per unit',
  })
  unitPrice!: string | null;
  @ApiProperty({ description: 'Units left to send back' }) available!: number;
  @ApiProperty() purchaseId!: string;
  @ApiProperty({ example: 'PP-000123' }) purchaseNumber!: string;
  @ApiProperty({ type: LookupSupplierDto }) supplier!: LookupSupplierDto;
}
