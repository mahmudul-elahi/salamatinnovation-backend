import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { StockReason } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { toBoolean } from '../../catalog/dto/catalog-fields.js';
import { BranchRefDto, StockVariantDto, UserRefDto } from './common.dto.js';

const COST_NOTE = 'null without inventory:costs';
import { enumCountsProperty } from '../../../common/openapi/enum-counts.js';

export const STOCK_SORT_FIELDS = ['product', 'quantity', 'updatedAt'] as const;

export class StockListQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    description:
      'One branch; default the selected one (X-Branch-Id), else every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional({ description: 'In this category or any below it' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @ApiPropertyOptional({
    description:
      'Only counts at or below the low stock threshold (inventory settings)',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  lowStock?: boolean;

  @ApiPropertyOptional({
    description: 'true: only counts above 0 (default: every count, 0 too)',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  inStock?: boolean;

  @ApiPropertyOptional({
    enum: STOCK_SORT_FIELDS,
    description: 'Default: by product name',
  })
  @IsOptional()
  @IsIn(STOCK_SORT_FIELDS)
  override sortBy?: (typeof STOCK_SORT_FIELDS)[number] = undefined;
}

export class StockRowDto {
  @ApiProperty({ type: BranchRefDto })
  branch!: BranchRefDto;

  @ApiProperty({ type: StockVariantDto })
  variant!: StockVariantDto;

  @ApiProperty({ description: 'May be below 0 when negative stock is allowed' })
  quantity!: number;

  @ApiProperty({ type: String, nullable: true, description: COST_NOTE })
  avgCost!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: `What the units cost together; ${COST_NOTE}`,
  })
  value!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '1499.00' })
  maxRetailPrice!: string | null;

  @ApiProperty({ description: 'At or below the low stock threshold' })
  isLow!: boolean;

  @ApiProperty()
  updatedAt!: Date;
}

export class StockSummaryDto {
  @ApiProperty({ type: BranchRefDto })
  branch!: BranchRefDto;

  @ApiProperty({ description: 'Variants with a count above 0' })
  variants!: number;

  @ApiProperty({ description: 'Units in stock' })
  units!: number;

  @ApiProperty({ type: String, nullable: true, description: COST_NOTE })
  value!: string | null;

  @ApiProperty({
    description: 'Units in stock at their MRP',
    example: '125000.00',
  })
  mrpValue!: string;
}

export class StockCalculationQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    description:
      'One branch; default the selected one, else every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Movements from this time (earlier ones are the opening count)',
  })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'Up to this time' })
  @IsOptional()
  @IsDateString()
  to?: string;
}

export class StockCalculationRowDto {
  @ApiProperty({ type: StockVariantDto })
  variant!: StockVariantDto;

  @ApiProperty({ description: 'The count before `from`' })
  openingBalance!: number;

  @ApiProperty(
    enumCountsProperty(
      StockReason,
      'Units moved in the period by reason (+ in, - out); every reason is present',
    ),
  )
  byReason!: Record<StockReason, number>;

  @ApiProperty({ description: 'The count at `to`' })
  closingBalance!: number;
}

export class MovementListQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    description:
      'One branch; default the selected one, else every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  serialUnitId?: string;

  @ApiPropertyOptional({ enum: StockReason, enumName: 'StockReason' })
  @IsOptional()
  @IsEnum(StockReason)
  reason?: StockReason;

  @ApiPropertyOptional({ example: 'STOCK_TRANSFER' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sourceType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sourceId?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  to?: string;
}

export class MovementSerialDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  serial!: string;
}

export class MovementDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: BranchRefDto })
  branch!: BranchRefDto;

  @ApiProperty({ type: StockVariantDto })
  variant!: StockVariantDto;

  @ApiProperty({ description: '+ in, - out' })
  quantity!: number;

  @ApiProperty({ description: "The branch's count after it" })
  balance!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: `Change of the stock value; ${COST_NOTE}`,
  })
  value!: string | null;

  @ApiProperty({ enum: StockReason, enumName: 'StockReason' })
  reason!: StockReason;

  @ApiProperty({ example: 'STOCK_TRANSFER' })
  sourceType!: string;

  @ApiProperty()
  sourceId!: string;

  @ApiProperty({ type: String, nullable: true })
  sourceLineId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The number of the document, e.g. ST-000012, when known',
  })
  sourceNumber!: string | null;

  @ApiProperty({ type: MovementSerialDto, nullable: true })
  serialUnit!: MovementSerialDto | null;

  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;

  @ApiProperty()
  createdAt!: Date;
}

export class LevelDifferenceDto {
  @ApiProperty({
    type: BranchRefDto,
    nullable: true,
    description: 'null only if the branch no longer exists',
  })
  branch!: BranchRefDto | null;

  @ApiProperty({
    type: StockVariantDto,
    nullable: true,
    description: 'null only if the variant no longer exists',
  })
  variant!: StockVariantDto | null;

  @ApiProperty()
  branchId!: string;

  @ApiProperty()
  variantId!: string;

  @ApiProperty()
  levelQuantity!: number;

  @ApiProperty({ description: 'Sum of the movements' })
  movedQuantity!: number;

  @ApiProperty()
  levelValue!: string;

  @ApiProperty()
  movedValue!: string;
}

export class SerialDifferenceDto {
  @ApiProperty({
    type: BranchRefDto,
    nullable: true,
    description: 'null only if the branch no longer exists',
  })
  branch!: BranchRefDto | null;

  @ApiProperty({
    type: StockVariantDto,
    nullable: true,
    description: 'null only if the variant no longer exists',
  })
  variant!: StockVariantDto | null;

  @ApiProperty()
  branchId!: string;

  @ApiProperty()
  variantId!: string;

  @ApiProperty()
  levelQuantity!: number;

  @ApiProperty()
  unitsInStock!: number;
}

export class StockCheckDto {
  @ApiProperty({ description: 'No difference found' })
  ok!: boolean;

  @ApiProperty({
    type: [LevelDifferenceDto],
    description:
      'Counts or values that are not the sum of their movements (first 500)',
  })
  levels!: LevelDifferenceDto[];

  @ApiProperty({
    type: [SerialDifferenceDto],
    description:
      'Serial products whose count is not their units in stock (first 500)',
  })
  serials!: SerialDifferenceDto[];

  @ApiProperty()
  checkedAt!: Date;
}

export class StockListDto implements PaginatedResult<StockRowDto> {
  @ApiProperty({ type: [StockRowDto] })
  items!: StockRowDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class StockCalculationListDto implements PaginatedResult<StockCalculationRowDto> {
  @ApiProperty({ type: [StockCalculationRowDto] })
  items!: StockCalculationRowDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class MovementListDto implements PaginatedResult<MovementDto> {
  @ApiProperty({ type: [MovementDto] })
  items!: MovementDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class StockSummaryQueryDto {
  @ApiPropertyOptional({
    description:
      'One branch; default the selected one (X-Branch-Id), else every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}
