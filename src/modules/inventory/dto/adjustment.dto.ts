import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { AdjustmentType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  NotEquals,
  ValidateNested,
} from 'class-validator';
import { IsMoney } from '../../../common/validation/money.js';
import { BranchRefDto, StockVariantDto } from './common.dto.js';
import {
  MAX_DOCUMENT_ITEMS,
  MAX_LINE_QUANTITY,
  StockDocumentDto,
  StockDocumentInputDto,
  StockDocumentListQueryDto,
} from './document.dto.js';
import { MovementSerialDto } from './stock.dto.js';

export class AdjustmentItemInputDto {
  @ApiPropertyOptional({
    description:
      'A unit going out (lookups/serials of the branch); for serial products',
  })
  @IsOptional()
  @IsUUID()
  serialUnitId?: string;

  @ApiPropertyOptional({
    description:
      'A serial number: a unit coming in (FOUND, OPENING, COUNT_CORRECTION with quantity 1), or one going out, as scanned',
    example: '356789104512345',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  serial?: string;

  @ApiPropertyOptional({
    description:
      'The variant: needed for products without serial numbers and for new units coming in',
  })
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @ApiPropertyOptional({
    minimum: -MAX_LINE_QUANTITY,
    maximum: MAX_LINE_QUANTITY,
    description:
      'Units. DAMAGE, LOSS: going out; FOUND, OPENING: coming in (give a positive number either way). COUNT_CORRECTION: + more than the count showed, - fewer; for a serial unit +1 or -1.',
  })
  @IsOptional()
  @IsInt()
  @NotEquals(0)
  @Min(-MAX_LINE_QUANTITY)
  @Max(MAX_LINE_QUANTITY)
  quantity?: number;

  @ApiPropertyOptional({
    example: '850.00',
    description:
      "Cost of each unit coming in; default the branch's average cost (a returned-to-stock unit keeps its own)",
  })
  @IsOptional()
  @IsMoney()
  unitCost?: string;
}

export class CreateAdjustmentDto extends StockDocumentInputDto {
  @ApiProperty({
    enum: AdjustmentType,
    enumName: 'AdjustmentType',
    description:
      'DAMAGE (Laravel damage products) and LOSS take stock out; FOUND and OPENING bring it in; COUNT_CORRECTION does either per line',
  })
  @IsEnum(AdjustmentType)
  type!: AdjustmentType;

  @ApiPropertyOptional({
    description: 'Default the selected branch (X-Branch-Id)',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiProperty({ type: [AdjustmentItemInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => AdjustmentItemInputDto)
  items!: AdjustmentItemInputDto[];
}

export class AdjustmentListQueryDto extends StockDocumentListQueryDto {
  @ApiPropertyOptional({ enum: AdjustmentType, enumName: 'AdjustmentType' })
  @IsOptional()
  @IsEnum(AdjustmentType)
  type?: AdjustmentType;

  @ApiPropertyOptional({
    description: 'Default the selected branch, else every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class AdjustmentDto extends StockDocumentDto {
  @ApiProperty({ enum: AdjustmentType, enumName: 'AdjustmentType' })
  type!: AdjustmentType;

  @ApiProperty({ type: BranchRefDto })
  branch!: BranchRefDto;

  @ApiProperty({ description: 'Units coming in' })
  unitsIn!: number;

  @ApiProperty({ description: 'Units going out' })
  unitsOut!: number;
}

export class AdjustmentItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: StockVariantDto })
  variant!: StockVariantDto;

  @ApiProperty({
    type: MovementSerialDto,
    nullable: true,
    description: 'The unit (going out, or once received)',
  })
  serialUnit!: MovementSerialDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Serial number of a unit coming in',
  })
  serial!: string | null;

  @ApiProperty({ description: '+ in, - out' })
  quantity!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Cost of each unit coming in; null without inventory:costs',
  })
  unitCost!: string | null;
}

export class AdjustmentDetailDto extends AdjustmentDto {
  @ApiProperty({ type: [AdjustmentItemDto] })
  items!: AdjustmentItemDto[];
}

export class AdjustmentListDto implements PaginatedResult<AdjustmentDto> {
  @ApiProperty({ type: [AdjustmentDto] })
  items!: AdjustmentDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
