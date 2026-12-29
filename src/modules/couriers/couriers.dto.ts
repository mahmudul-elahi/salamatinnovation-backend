import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CourierProvider,
  ShipmentEventSource,
  ShipmentState,
} from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { IsOptionalNotNull } from '../../common/validation/optional-not-null.js';
import { IsPhone } from '../../common/validation/phone.js';
import {
  BranchRefDto,
  PeriodQueryDto,
  UserRefDto,
} from '../accounting/dto/common.dto.js';
import { BooleanQuery, Flag, OptionalText } from '../cms/dto/fields.js';
import {
  DELIVERY_TYPES,
  type DeliveryType,
  ITEM_TYPES,
  type ItemType,
} from './courier.js';

const toList = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((part) => part.trim().toUpperCase())
        .filter(Boolean)
    : value;

const CourierId = (description: string) => (target: object, key: string) => {
  ApiPropertyOptional({ type: String, description })(target, key);
  IsOptionalNotNull()(target, key);
  Matches(/^\d{1,12}$/, { message: `${key} must be an id of the courier` })(
    target,
    key,
  );
};

// ------------------------------------------------------------------ requests

export class PlaceQueryDto {
  @CourierId('The city of the zones, zone of the areas, district of the thanas')
  parentId?: string;

  @ApiPropertyOptional({ description: 'Part of the name' })
  @IsOptional()
  @IsString()
  search?: string;
}

/** Whatever is left out comes from the sale. */
export class BookShipmentDto {
  @ApiProperty({ enum: CourierProvider, enumName: 'CourierProvider' })
  @IsEnum(CourierProvider)
  provider!: CourierProvider;

  @CourierId('Pick-up store; default the one of the settings')
  storeId?: string;

  @OptionalText(100)
  recipientName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsPhone()
  recipientPhone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsPhone()
  otherPhone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsEmail()
  @MaxLength(100)
  email?: string | null;

  @OptionalText(250)
  address?: string | null;

  @CourierId('Pathao city')
  cityId?: string;

  @CourierId('Pathao zone')
  zoneId?: string;

  @CourierId('Pathao area (optional) or RedX area')
  areaId?: string;

  @OptionalText(100, 'Steadfast: added to the address')
  district?: string | null;

  @OptionalText(100, 'Steadfast: added to the address')
  thana?: string | null;

  @ApiPropertyOptional({ enum: ITEM_TYPES, default: 'PARCEL' })
  @IsOptionalNotNull()
  @IsIn(ITEM_TYPES)
  itemType?: ItemType;

  @ApiPropertyOptional({
    enum: DELIVERY_TYPES,
    default: 'HOME',
    description: 'POINT: Steadfast only. ON_DEMAND: Pathao only.',
  })
  @IsOptionalNotNull()
  @IsIn(DELIVERY_TYPES)
  deliveryType?: DeliveryType;

  @ApiPropertyOptional({ default: 1 })
  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(1000)
  quantity?: number;

  @ApiPropertyOptional({ default: 0.5 })
  @IsOptionalNotNull()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.1)
  @Max(100)
  weightKg?: number;

  @ApiPropertyOptional({
    description: 'Whole taka to collect; default what the sale still owes',
  })
  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  amount?: number;

  @Flag(false, 'Steadfast: takes another parcel back')
  isExchange?: boolean;

  @OptionalText(255, 'Default: the products sold')
  itemDescription?: string | null;

  @OptionalText(250, 'For the courier')
  note?: string | null;

  @Flag(false, 'Book although the sale already has a parcel on the way')
  again?: boolean;
}

export class ShipmentQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({
    type: String,
    example: 'PATHAO,REDX',
    description: 'One or more couriers',
  })
  @IsOptional()
  @Transform(toList)
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(CourierProvider, { each: true })
  provider?: CourierProvider[];

  @ApiPropertyOptional({ enum: ShipmentState, enumName: 'ShipmentState' })
  @IsOptional()
  @IsEnum(ShipmentState)
  state?: ShipmentState;

  @ApiPropertyOptional({ description: 'Parcels of this sale' })
  @IsOptional()
  @IsString()
  saleId?: string;
}

export class SyncPathaoDto {
  @CourierId('Pathao store; default the one of the settings')
  storeId?: string;
}

export class FraudQueryDto {
  @BooleanQuery('Ask bdcourier.com when its last answer is older than a day')
  live?: boolean;
}

// ----------------------------------------------------------------- responses

export class CourierDto {
  @ApiProperty({ enum: CourierProvider, enumName: 'CourierProvider' })
  provider!: CourierProvider;
  @ApiProperty({ example: 'Pathao' }) name!: string;
  @ApiProperty() isConfigured!: boolean;
  @ApiProperty({
    type: [String],
    example: ['stores', 'cities', 'zones', 'areas'],
    description: 'Lists under /api/couriers/{provider}/',
  })
  places!: string[];
}

export class CourierListDto {
  @ApiProperty({ type: [CourierDto] }) items!: CourierDto[];
}

export class CourierPlaceDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) detail!: string | null;
}

export class CourierPlaceListDto {
  @ApiProperty({ type: [CourierPlaceDto] }) items!: CourierPlaceDto[];
  @ApiProperty({
    description: 'false: no keys in Settings yet, so stores is empty',
  })
  isConfigured!: boolean;
}

export class ShipmentEventDto {
  @ApiProperty({ enum: ShipmentEventSource, enumName: 'ShipmentEventSource' })
  source!: ShipmentEventSource;
  @ApiProperty() status!: string;
  @ApiProperty({ type: String, nullable: true }) message!: string | null;
  @ApiProperty() at!: Date;
}

class SaleNumberDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'PS-000123' }) number!: string;
}

export class ShipmentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: CourierProvider, enumName: 'CourierProvider' })
  provider!: CourierProvider;
  @ApiProperty() consignmentId!: string;
  @ApiProperty({ type: String, nullable: true }) trackingCode!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The courier's tracking page",
  })
  trackingUrl!: string | null;
  @ApiProperty({ type: String, nullable: true }) invoiceNumber!: string | null;
  @ApiProperty({ type: SaleNumberDto, nullable: true })
  sale!: SaleNumberDto | null;
  @ApiProperty({ type: BranchRefDto, nullable: true })
  branch!: BranchRefDto | null;
  @ApiProperty({ type: String, nullable: true }) storeName!: string | null;
  @ApiProperty() recipientName!: string;
  @ApiProperty() recipientPhone!: string;
  @ApiProperty() address!: string;
  @ApiProperty({ type: String, nullable: true }) area!: string | null;
  @ApiProperty({ type: String, nullable: true }) itemType!: string | null;
  @ApiProperty({ type: String, nullable: true }) deliveryType!: string | null;
  @ApiProperty({ type: Number, nullable: true }) quantity!: number | null;
  @ApiProperty({ type: Number, nullable: true }) weightKg!: number | null;
  @ApiProperty({ description: 'To collect from the customer' }) amount!: string;
  @ApiProperty() isExchange!: boolean;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ description: "The courier's words" }) status!: string;
  @ApiProperty({ enum: ShipmentState, enumName: 'ShipmentState' })
  state!: ShipmentState;
  @ApiProperty({ type: String, nullable: true }) paymentStatus!: string | null;
  @ApiProperty({ type: String, nullable: true }) deliveryFee!: string | null;
  @ApiProperty({ type: String, nullable: true }) discount!: string | null;
  @ApiProperty() bookedAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) statusAt!: Date | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
}

class ShipmentTotalsDto {
  @ApiProperty() amount!: string;
  @ApiProperty() discount!: string;
  @ApiProperty() deliveryFee!: string;
}

export class ShipmentListDto {
  @ApiProperty({ type: [ShipmentDto] }) items!: ShipmentDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
  @ApiProperty({ type: ShipmentTotalsDto, description: 'Of every page' })
  totals!: ShipmentTotalsDto;
}

class CourierMessageDto {
  @ApiProperty() text!: string;
  @ApiProperty({ type: Date, nullable: true }) at!: Date | null;
}

export class ShipmentTrackingDto extends ShipmentDto {
  @ApiProperty({ type: [ShipmentEventDto], description: 'Newest first' })
  events!: ShipmentEventDto[];
  @ApiProperty({ type: [CourierMessageDto], description: 'RedX only' })
  messages!: CourierMessageDto[];
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why the courier could not be asked just now',
  })
  problem!: string | null;
}

export class PathaoSyncDto {
  @ApiProperty({ enum: ['NEVER', 'RUNNING', 'DONE', 'FAILED'] })
  state!: 'NEVER' | 'RUNNING' | 'DONE' | 'FAILED';
  @ApiProperty() added!: number;
  @ApiProperty() updated!: number;
  @ApiProperty({ type: String, nullable: true }) error!: string | null;
  @ApiProperty({ type: String, nullable: true }) startedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) finishedAt!: string | null;
}

class ImportProblemDto {
  @ApiProperty({ description: 'Row of the file' }) row!: number;
  @ApiProperty({ type: [String] }) errors!: string[];
}

export class SteadfastImportDto {
  @ApiProperty() total!: number;
  @ApiProperty() added!: number;
  @ApiProperty() updated!: number;
  @ApiProperty({ description: 'Rows without an order id' }) skipped!: number;
  @ApiProperty() failedCount!: number;
  @ApiProperty({ type: [ImportProblemDto], description: 'The first 100' })
  failures!: ImportProblemDto[];
}

export const RISKS = ['SAFE', 'WARNING', 'DANGER'] as const;
export type Risk = (typeof RISKS)[number];

class CourierRecordDto {
  @ApiProperty({ example: 'Pathao' }) courier!: string;
  @ApiProperty() success!: number;
  @ApiProperty() cancelled!: number;
}

export class FraudCheckDto {
  @ApiProperty() phone!: string;
  @ApiProperty({
    enum: RISKS,
    description:
      'DANGER: half or more cancelled. WARNING: a fifth or more. SAFE: less, or nothing known.',
  })
  risk!: Risk;
  @ApiProperty({
    enum: ['OWN', 'BDCOURIER'],
    description: 'OWN: the parcels known here only',
  })
  source!: 'OWN' | 'BDCOURIER';
  @ApiProperty() total!: number;
  @ApiProperty() success!: number;
  @ApiProperty() cancelled!: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Percent' })
  successRate!: number | null;
  @ApiProperty({ type: [CourierRecordDto] }) couriers!: CourierRecordDto[];
  @ApiProperty({ type: Date, nullable: true }) checkedAt!: Date | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why bdcourier.com could not be asked',
  })
  problem!: string | null;
}
