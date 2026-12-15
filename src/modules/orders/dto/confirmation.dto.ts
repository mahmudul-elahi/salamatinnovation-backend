import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { OrderConfirmationOptionType, OrderStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { IsMoney } from '../../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import {
  ContactRefDto,
  EntryRefDto,
  IsDay,
  PaymentMethodRefDto,
  UserRefDto,
} from '../../accounting/dto/common.dto.js';
import { toNote } from '../../finance/dto/money-entry.dto.js';
import { MAX_QUANTITY, OrderItemDto } from './order.dto.js';

// ------------------------------------------------------------------- options

export class CreateConfirmationOptionDto {
  @ApiProperty({
    enum: OrderConfirmationOptionType,
    enumName: 'OrderConfirmationOptionType',
  })
  @IsEnum(OrderConfirmationOptionType)
  type!: OrderConfirmationOptionType;

  @ApiProperty({ example: 'Pathao' })
  @Transform(toNote)
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  name!: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'orange' })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(20)
  color?: string | null;

  @ApiPropertyOptional({ default: 0 })
  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateConfirmationOptionDto extends PartialType(
  CreateConfirmationOptionDto,
  UPDATE_DTO_OPTIONS,
) {}

export class ConfirmationOptionRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) color!: string | null;
}

export class ConfirmationOptionDto extends ConfirmationOptionRefDto {
  @ApiProperty({
    enum: OrderConfirmationOptionType,
    enumName: 'OrderConfirmationOptionType',
  })
  type!: OrderConfirmationOptionType;
  @ApiProperty() sortOrder!: number;
  @ApiProperty() isActive!: boolean;
}

export class ConfirmationOptionListDto {
  @ApiProperty({ type: [ConfirmationOptionDto] })
  items!: ConfirmationOptionDto[];
}

// ------------------------------------------------------------- confirmations

export class ConfirmDto {
  @ApiPropertyOptional({
    example: '2026-12-09',
    description: 'Default today',
  })
  @IsOptionalNotNull()
  @IsDay('confirmationDate')
  confirmationDate?: string;
}

export class DeliveryInfoDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  deliveryStatusId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'The courier',
  })
  @IsOptional()
  @IsUUID()
  deliveryById?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: "The courier's invoice",
  })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(191)
  invoiceNo?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(toNote)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(500)
  trackUrl?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(2000)
  deliveryNote?: string | null;
}

export class ConfirmationItemInputDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity!: number;

  @ApiProperty({ example: '15500.00', description: 'The price agreed, each' })
  @IsMoney()
  unitPrice!: string;
}

export class SaveConfirmationDto extends DeliveryInfoDto {
  @ApiProperty({ description: 'A customer' })
  @IsUUID()
  customerId!: string;

  @ApiProperty({ example: '2026-12-09' })
  @IsDay('date')
  date!: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-12-09' })
  @IsOptional()
  @IsDay('confirmationDate')
  confirmationDate?: string | null;

  @ApiProperty({ description: 'Where it goes' })
  @Transform(toNote)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  address!: string;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  districtId?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  areaId?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'WhatsApp' })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(50)
  sourceMedia?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isOnline?: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Who took the order',
  })
  @IsOptional()
  @IsUUID()
  orderPersonId?: string | null;

  @ApiProperty({ type: [ConfirmationItemInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ConfirmationItemInputDto)
  items!: ConfirmationItemInputDto[];

  @ApiPropertyOptional({ default: '0' })
  @IsOptionalNotNull()
  @IsMoney()
  shippingCharge?: string;

  @ApiPropertyOptional({
    default: '0',
    description: 'Already received; becomes a payment of the order',
  })
  @IsOptionalNotNull()
  @IsMoney()
  advanceAmount?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  advanceMediaId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Where the advance is booked when the order is approved; may be chosen then. On update, left out keeps the stored one and null clears it.',
  })
  @IsOptional()
  @IsUUID()
  advancePaymentMethodId?: string | null;

  @ApiPropertyOptional({
    default: '0',
    description:
      'What the courier collects. May include courier fees, so it is typed, and is not what the customer owes.',
  })
  @IsOptionalNotNull()
  @IsMoney()
  cod?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(2000)
  note?: string | null;
}

export class ConfirmationQueryDto extends PaginationDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDay('from')
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDay('to')
  to?: string;

  @ApiPropertyOptional({ example: 'WhatsApp' })
  @IsOptional()
  @IsString()
  sourceMedia?: string;

  @ApiPropertyOptional({ enum: ['online', 'offline'] })
  @IsOptional()
  @IsIn(['online', 'offline'])
  orderType?: 'online' | 'offline';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  orderPersonId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  advanceMediaId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  deliveryStatusId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  deliveryById?: string;

  @ApiPropertyOptional({
    enum: ['yes', 'no'],
    description: 'Whether the customer said yes on the phone',
  })
  @IsOptional()
  @IsIn(['yes', 'no'])
  confirmed?: 'yes' | 'no';
}

class ConfirmationOrderDto extends EntryRefDto {
  @ApiProperty({ enum: OrderStatus, enumName: 'OrderStatus' })
  status!: OrderStatus;
}

export class ConfirmationDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: ConfirmationOrderDto }) order!: ConfirmationOrderDto;
  @ApiProperty({ example: '2026-12-09' }) date!: string;
  @ApiProperty({ type: String, nullable: true })
  confirmationDate!: string | null;
  @ApiProperty({ type: ContactRefDto }) customer!: ContactRefDto;
  @ApiProperty() address!: string;
  @ApiProperty({ type: Number, nullable: true }) districtId!: number | null;
  @ApiProperty({ type: Number, nullable: true }) areaId!: number | null;
  @ApiProperty({ type: String, nullable: true }) sourceMedia!: string | null;
  @ApiProperty() isOnline!: boolean;
  @ApiProperty({ type: UserRefDto, nullable: true })
  orderPerson!: UserRefDto | null;
  @ApiProperty({ type: [OrderItemDto], description: "The order's lines" })
  items!: OrderItemDto[];
  @ApiProperty() goodsTotal!: string;
  @ApiProperty() shippingCharge!: string;
  @ApiProperty() grandTotal!: string;
  @ApiProperty({ type: ConfirmationOptionRefDto, nullable: true })
  advanceMedia!: ConfirmationOptionRefDto | null;
  @ApiProperty({
    type: PaymentMethodRefDto,
    nullable: true,
    description:
      'Where the advance is booked. On update, leave advancePaymentMethodId out to keep it; null clears it.',
  })
  advancePaymentMethod!: PaymentMethodRefDto | null;
  @ApiProperty() advanceAmount!: string;
  @ApiProperty() dueAmount!: string;
  @ApiProperty() cod!: string;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: ConfirmationOptionRefDto, nullable: true })
  deliveryStatus!: ConfirmationOptionRefDto | null;
  @ApiProperty({ type: ConfirmationOptionRefDto, nullable: true })
  deliveryBy!: ConfirmationOptionRefDto | null;
  @ApiProperty({ type: String, nullable: true }) invoiceNo!: string | null;
  @ApiProperty({ type: String, nullable: true }) trackUrl!: string | null;
  @ApiProperty({ type: String, nullable: true }) deliveryNote!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
}

export class ConfirmationListDto implements PaginatedResult<ConfirmationDto> {
  @ApiProperty({ type: [ConfirmationDto] }) items!: ConfirmationDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
