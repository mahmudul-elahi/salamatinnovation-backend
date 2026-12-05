import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { SerialEventType, SerialStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { IsMoney } from '../../../common/validation/money.js';
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';
import {
  LABEL_LAYOUTS,
  type LabelLayout,
} from '../../product-content/dto/barcode.dto.js';
import { BranchRefDto, StockVariantDto, UserRefDto } from './common.dto.js';

/** Serial units in one request (generate, print). */
export const MAX_SERIALS = 500;
/** Serial labels in one PDF made at once. */
export const MAX_INSTANT_SERIAL_LABELS = 100;

const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((v) => (typeof v === 'string' ? v.trim().toUpperCase() : v))
    : value;

export class SerialListQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    description:
      'Units at this branch; default the selected one (X-Branch-Id), else every branch you work in',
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

  @ApiPropertyOptional({ enum: SerialStatus, enumName: 'SerialStatus' })
  @IsOptional()
  @IsEnum(SerialStatus)
  status?: SerialStatus;
}

export class SerialUnitDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: '356789104512345' })
  serial!: string;

  @ApiProperty({ type: StockVariantDto })
  variant!: StockVariantDto;

  @ApiProperty({
    type: BranchRefDto,
    nullable: true,
    description:
      'Where it is; where it was sold or written off; for a printed label, the branch that printed it',
  })
  branch!: BranchRefDto | null;

  @ApiProperty({ enum: SerialStatus, enumName: 'SerialStatus' })
  status!: SerialStatus;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'What it was bought for; null without inventory:costs',
  })
  unitCost!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '1499.00',
    description: 'Its own MRP, printed on its label',
  })
  mrp!: string | null;

  @ApiProperty()
  printCount!: number;

  @ApiProperty({ type: Date, nullable: true })
  lastPrintedAt!: Date | null;

  @ApiProperty({ type: UserRefDto, nullable: true })
  generatedBy!: UserRefDto | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class SerialEventDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: SerialEventType, enumName: 'SerialEventType' })
  type!: SerialEventType;

  @ApiProperty({ type: BranchRefDto, nullable: true })
  fromBranch!: BranchRefDto | null;

  @ApiProperty({ type: BranchRefDto, nullable: true })
  toBranch!: BranchRefDto | null;

  @ApiProperty({ type: String, nullable: true, example: 'STOCK_TRANSFER' })
  sourceType!: string | null;

  @ApiProperty({ type: String, nullable: true })
  sourceId!: string | null;

  @ApiProperty({
    description:
      'e.g. { number: "ST-000012", handedOverBy: {…}, receivedBy: {…} } or { mrp: { from, to } }',
  })
  details!: Record<string, unknown>;

  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;

  @ApiProperty()
  createdAt!: Date;
}

export class SerialDetailDto extends SerialUnitDto {
  @ApiProperty({ type: [SerialEventDto], description: 'Oldest first' })
  events!: SerialEventDto[];
}

export class SerialEventsQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: SerialEventType, enumName: 'SerialEventType' })
  @IsOptional()
  @IsEnum(SerialEventType)
  type?: SerialEventType;

  @ApiPropertyOptional({
    description:
      'Events from or to this branch; default the selected one, else every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  to?: string;
}

export class SerialEventRowDto extends SerialEventDto {
  @ApiProperty()
  serialUnitId!: string;

  @ApiProperty()
  serial!: string;

  @ApiProperty({ type: StockVariantDto })
  variant!: StockVariantDto;
}

export class UpdateSerialDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '1499.00',
    description: 'Its own MRP; null: the variant MRP',
  })
  @ValidateIf((dto: UpdateSerialDto) => dto.mrp !== null)
  @IsMoney()
  mrp!: string | null;
}

export class GenerateSerialsDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiPropertyOptional({
    type: [String],
    description: `Serial numbers or IMEIs typed in (up to ${MAX_SERIALS}); else give count`,
  })
  @IsOptional()
  @Transform(trimEach)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SERIALS)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serials?: string[];

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_SERIALS,
    description: 'Make this many random 12-digit serial numbers',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_SERIALS)
  count?: number;

  @ApiPropertyOptional({
    example: '1499.00',
    description: 'MRP to print; default the variant MRP',
  })
  @IsOptionalNotNull()
  @IsMoney()
  mrp?: string;
}

export class GeneratedSerialDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  serial!: string;
}

export class SerialLabelsRequestDto {
  @ApiProperty({ type: [String], description: 'The units, in print order' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_SERIALS)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  serialUnitIds!: string[];

  @ApiPropertyOptional({
    example: '1499.00',
    description:
      "Set the units' MRP before printing (recorded in their history)",
  })
  @IsOptionalNotNull()
  @IsMoney()
  mrp?: string;
}

export class PrintSerialLabelsDto extends SerialLabelsRequestDto {
  @ApiPropertyOptional({ enum: LABEL_LAYOUTS, default: 'label-60x40' })
  @IsOptional()
  @IsIn(LABEL_LAYOUTS)
  layout?: LabelLayout;

  @ApiPropertyOptional({ default: true, description: 'Print the MRP' })
  @IsOptional()
  @IsBoolean()
  showPrice?: boolean;
}

export class SerialLabelDto {
  @ApiProperty()
  serialUnitId!: string;

  @ApiProperty()
  serial!: string;

  @ApiProperty()
  productName!: string;

  @ApiProperty()
  variantName!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The unit's MRP, else the variant's",
  })
  mrp!: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 12 })
  warrantyMonths!: number | null;

  @ApiProperty({
    example:
      'https://www.salamatinnovation.com/product/verify?serial_number=356789104512345',
    description: 'What the QR code on the label opens',
  })
  verifyUrl!: string;
}

export class SerialListDto implements PaginatedResult<SerialUnitDto> {
  @ApiProperty({ type: [SerialUnitDto] })
  items!: SerialUnitDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class SerialEventListDto implements PaginatedResult<SerialEventRowDto> {
  @ApiProperty({ type: [SerialEventRowDto] })
  items!: SerialEventRowDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
