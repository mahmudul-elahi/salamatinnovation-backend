import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export const LABEL_LAYOUTS = ['label-60x40', 'a4-3x8'] as const;
export type LabelLayout = (typeof LABEL_LAYOUTS)[number];

export const MAX_LABEL_ITEMS = 200;
export const MAX_COPIES = 500;
/** Labels in one PDF made through POST /documents. */
export const MAX_LABELS = 2000;
/** Labels in one PDF made at once (POST /barcodes/labels/pdf). */
export const MAX_INSTANT_LABELS = 100;

export class AssignBarcodesDto {
  @ApiPropertyOptional({ description: 'Every variant of this product' })
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional({ type: [String], description: 'These variants' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  variantIds?: string[];
}

export class AssignedBarcodeDto {
  @ApiProperty()
  variantId!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty({ example: '2001234567897' })
  barcode!: string;

  @ApiProperty({ description: 'Made now (false: it had one already)' })
  generated!: boolean;
}

export class LabelItemDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: MAX_COPIES })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_COPIES)
  copies?: number;
}

export class LabelsRequestDto {
  @ApiProperty({ type: [LabelItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LABEL_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => LabelItemDto)
  items!: LabelItemDto[];
}

export class PrintLabelsDto extends LabelsRequestDto {
  @ApiPropertyOptional({
    enum: LABEL_LAYOUTS,
    default: 'label-60x40',
    description:
      'label-60x40: one 60 x 40 mm label per page (thermal label printers, as Laravel); a4-3x8: A4 sheets of 24 labels (63.5 x 33.9 mm)',
  })
  @IsOptional()
  @IsIn(LABEL_LAYOUTS)
  layout?: LabelLayout;

  @ApiPropertyOptional({ default: true, description: 'Print the MRP' })
  @IsOptional()
  @IsBoolean()
  showPrice?: boolean;
}

export class LabelDto {
  @ApiProperty()
  variantId!: string;

  @ApiProperty()
  productName!: string;

  @ApiProperty({ example: '8GB / 128GB / Black' })
  variantName!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty({ description: "The variant's barcode, else its SKU" })
  code!: string;

  @ApiProperty({ enum: ['ean13', 'code128'] })
  symbology!: 'ean13' | 'code128';

  @ApiProperty({ type: String, nullable: true, example: '1499.00' })
  maxRetailPrice!: string | null;

  @ApiProperty()
  copies!: number;
}
