import { ApiProperty } from '@nestjs/swagger';
import { TrackingMode } from '@prisma/client';
import { Decimal } from 'decimal.js';

export class BranchRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'GUL-01' })
  code!: string;

  @ApiProperty()
  name!: string;
}

export class UserRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

/** A variant with its product, as stock screens show it. */
export class StockVariantDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty({ example: '8GB / 128GB / Black' })
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  barcode!: string | null;

  @ApiProperty()
  productId!: string;

  @ApiProperty()
  productName!: string;

  @ApiProperty({ enum: TrackingMode, enumName: 'TrackingMode' })
  tracking!: TrackingMode;
}

export const stockVariantSelect = {
  id: true,
  sku: true,
  name: true,
  barcode: true,
  product: { select: { id: true, name: true, tracking: true } },
} as const;

export function toStockVariant(row: {
  id: string;
  sku: string;
  name: string;
  barcode: string | null;
  product: { id: string; name: string; tracking: TrackingMode };
}): StockVariantDto {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    barcode: row.barcode,
    productId: row.product.id,
    productName: row.product.name,
    tracking: row.product.tracking,
  };
}

export const branchRefSelect = { id: true, code: true, name: true } as const;
export const userRefSelect = { id: true, name: true } as const;

/** A cost with 4 decimals, as text ("1250.5000"), or null. */
export function costText(
  value: { toString(): string } | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  return new Decimal(value.toString()).toFixed(4);
}
