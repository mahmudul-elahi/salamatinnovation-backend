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
import { toBoolean } from '../../catalog/dto/catalog-fields.js';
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

const SERIAL_SORT_FIELDS = [
  'updatedAt',
  'createdAt',
  'serial',
  'lastPrintedAt',
] as const;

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

  @ApiPropertyOptional({
    description: 'true: labels printed at least once; false: never printed',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isPrinted?: boolean;

  @ApiPropertyOptional({ format: 'date-time', description: 'Recorded from' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ format: 'date-time', description: 'Recorded until' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: SERIAL_SORT_FIELDS, default: 'updatedAt' })
  @IsOptional()
  @IsIn(SERIAL_SORT_FIELDS)
  override sortBy?: (typeof SERIAL_SORT_FIELDS)[number] = undefined;
}

export class SerialPartyDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Contact ID; null for a seller only typed on an unrecorded purchase',
  })
  id!: string | null;
  @ApiProperty() name!: string;
}

export class SerialEventPartyDto extends SerialPartyDto {
  @ApiProperty({ enum: ['SUPPLIER', 'CUSTOMER'] })
  kind!: 'SUPPLIER' | 'CUSTOMER';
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

  @ApiProperty({ type: String, nullable: true })
  productImageUrl!: string | null;

  @ApiProperty({
    type: SerialPartyDto,
    nullable: true,
    description:
      'Who it was last bought from; null without contacts:read or purchases:read',
  })
  supplier!: SerialPartyDto | null;

  @ApiProperty({
    type: SerialPartyDto,
    nullable: true,
    description:
      'Who has it, while it is SOLD; null without contacts:read or sales:read',
  })
  customer!: SerialPartyDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '124500.00',
    description: 'What it was sold for after discount, while it is SOLD',
  })
  salePrice!: string | null;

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

interface MrpChange {
  from: string | null;
  to: string | null;
}

/** What a serial event keeps besides its columns; every key is optional. */
export class SerialEventDetailsDto {
  @ApiPropertyOptional({
    example: 'ST-000012',
    description:
      'Number of the document behind the event (transfer, adjustment, purchase, sale, return…)',
  })
  number?: string;

  @ApiPropertyOptional({
    type: UserRefDto,
    nullable: true,
    description: 'Stock transfers: who handed the goods over',
  })
  handedOverBy?: UserRefDto | null;

  @ApiPropertyOptional({
    type: UserRefDto,
    nullable: true,
    description: 'Stock transfers: who received them',
  })
  receivedBy?: UserRefDto | null;

  @ApiPropertyOptional({
    oneOf: [
      { type: 'string', example: '125000.00' },
      {
        type: 'object',
        properties: {
          from: { type: 'string', nullable: true },
          to: { type: 'string', nullable: true },
        },
        required: ['from', 'to'],
      },
    ],
    description:
      'GENERATED: the MRP the labels were made with. MRP_CHANGED: { from, to }, null when there was none',
  })
  mrp?: string | MrpChange;

  @ApiPropertyOptional({
    enum: SerialStatus,
    enumName: 'SerialStatus',
    description: 'Trade-ins: the status the unit had before it came back',
  })
  previousStatus?: SerialStatus;

  @ApiPropertyOptional({
    description: 'Set when the unit moved as faulty stock',
  })
  faulty?: boolean;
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

  @ApiProperty({ type: SerialEventDetailsDto })
  details!: SerialEventDetailsDto;

  @ApiProperty({
    type: SerialEventPartyDto,
    nullable: true,
    description:
      'Purchases, sales and their returns: the supplier or customer (contacts:read, or purchases:read / sales:read)',
  })
  party!: SerialEventPartyDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '124500.00',
    description:
      'What the unit was bought, sold or returned for; supplier prices need inventory:costs',
  })
  price!: string | null;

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
  @ApiProperty({ type: String, nullable: true })
  productImageUrl!: string | null;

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
