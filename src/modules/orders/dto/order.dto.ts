import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { enumCountsProperty } from '../../../common/openapi/enum-counts.js';
import {
  DocPaymentStatus,
  OrderPaymentMethod,
  OrderPaymentState,
  OrderSource,
  OrderStatus,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { IsMoney } from '../../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { IsPhone } from '../../../common/validation/phone.js';
import {
  BranchRefDto,
  ContactRefDto,
  EntryRefDto,
  PaymentMethodRefDto,
  PeriodQueryDto,
  UserRefDto,
} from '../../accounting/dto/common.dto.js';
import { toNote } from '../../finance/dto/money-entry.dto.js';
import { StockVariantDto } from '../../inventory/dto/common.dto.js';
import { toCouponCode } from '../../promotions/dto/coupon.dto.js';
import { ORDER_ACTIONS, type OrderAction } from '../order-status.js';

/** Most units of one line. */
export const MAX_QUANTITY = 1000;

// ------------------------------------------------------------------ requests

export class OrderQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ enum: OrderStatus, enumName: 'OrderStatus' })
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;

  @ApiPropertyOptional({ enum: OrderSource, enumName: 'OrderSource' })
  @IsOptional()
  @IsEnum(OrderSource)
  source?: OrderSource;

  @ApiPropertyOptional({
    enum: OrderPaymentMethod,
    enumName: 'OrderPaymentMethod',
  })
  @IsOptional()
  @IsEnum(OrderPaymentMethod)
  paymentMethod?: OrderPaymentMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;
}

/** Where it goes; both the storefront and staff send this. */
export class DeliveryDto {
  @ApiProperty()
  @Transform(toNote)
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  recipientName!: string;

  @ApiProperty({ example: '01712345678' })
  @IsPhone()
  recipientPhone!: string;

  @ApiProperty({ example: 'House 6D, Road 7B, Sector 4' })
  @Transform(toNote)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  street!: string;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  districtId?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  areaId?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(2000)
  customerNote?: string | null;
}

export class UpdateOrderDto extends PartialType(
  DeliveryDto,
  UPDATE_DTO_OPTIONS,
) {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'For staff',
  })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(2000)
  note?: string | null;

  @ApiPropertyOptional({ example: '70.00' })
  @IsOptionalNotNull()
  @IsMoney()
  shippingCharge?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Another coupon; null takes it off',
  })
  @IsOptional()
  @Transform(toCouponCode)
  @IsString()
  @MaxLength(50)
  couponCode?: string | null;
}

export class OrderItemInputDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity!: number;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'One offered with the product',
  })
  @IsOptional()
  @IsUUID()
  carePlanId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: "One of the product's free gifts",
  })
  @IsOptional()
  @IsUUID()
  giftVariantId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'This used device of the variant (quantity 1), with its own price, care plans and gifts',
  })
  @IsOptional()
  @IsUUID()
  preOwnedId?: string | null;
}

export class UpdateOrderItemDto extends PartialType(
  OmitType(OrderItemInputDto, ['preOwnedId'] as const),
  UPDATE_DTO_OPTIONS,
) {
  @ApiPropertyOptional({
    example: '1500.00',
    description: 'The price of one, before the discount (needs orders:price)',
  })
  @IsOptionalNotNull()
  @IsMoney()
  unitPrice?: string;

  @ApiPropertyOptional({
    example: '50.00',
    description: 'Off each one, at most the price (needs orders:price)',
  })
  @IsOptionalNotNull()
  @IsMoney()
  unitDiscount?: string;
}

export class OrderActionDto {
  @ApiProperty({ enum: ORDER_ACTIONS })
  @IsIn(ORDER_ACTIONS)
  action!: OrderAction;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  note?: string | null;

  @ApiPropertyOptional({
    description: "confirm: set the goods aside in this branch's stock",
  })
  @IsOptionalNotNull()
  @IsUUID()
  branchId?: string;
}

export class ReserveOrderDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null: set nothing aside',
  })
  @IsOptional()
  @IsUUID()
  branchId!: string | null;
}

export class ApprovedUnitDto {
  @ApiProperty({ description: 'The branch it leaves from' })
  @IsUUID()
  branchId!: string;

  @ApiPropertyOptional({ description: 'Products with serial numbers' })
  @IsOptionalNotNull()
  @IsString()
  @MaxLength(100)
  serial?: string;

  @ApiPropertyOptional({ default: 1, description: 'Other products' })
  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity?: number;
}

export class ApprovedItemDto {
  @ApiProperty({ description: 'A line of the order' })
  @IsUUID()
  itemId!: string;

  @ApiProperty({
    type: [ApprovedUnitDto],
    description: "Together the line's quantity",
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_QUANTITY)
  @ValidateNested({ each: true })
  @Type(() => ApprovedUnitDto)
  units!: ApprovedUnitDto[];

  @ApiPropertyOptional({
    type: [ApprovedUnitDto],
    description:
      'The gift units handed out, at most the quantity; none when left out',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(MAX_QUANTITY)
  @ValidateNested({ each: true })
  @Type(() => ApprovedUnitDto)
  gifts?: ApprovedUnitDto[];
}

export class ApproveOrderDto {
  @ApiPropertyOptional({
    type: [ApprovedItemDto],
    description:
      "Every line. Leave out to take the oldest units, gifts included, from the branch the order's goods are set aside in (else the selected branch)",
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ApprovedItemDto)
  items?: ApprovedItemDto[];

  @ApiPropertyOptional({
    description:
      'Where money already received is booked, when the payment or its gateway has no method of its own',
  })
  @IsOptionalNotNull()
  @IsUUID()
  paymentMethodId?: string;

  @ApiPropertyOptional({ description: 'Default: you' })
  @IsOptionalNotNull()
  @IsUUID()
  sellerId?: string;
}

export class ReceiveOrderPaymentDto {
  @ApiProperty({ example: '500.00', description: 'At most what is due' })
  @IsMoney()
  amount!: string;

  @ApiProperty()
  @IsUUID()
  paymentMethodId!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class BookOrderPaymentDto {
  @ApiPropertyOptional({
    description: 'Default: the first sale of the order that owes as much',
  })
  @IsOptionalNotNull()
  @IsUUID()
  saleId?: string;

  @ApiPropertyOptional({
    description: 'When the payment or its gateway has no method of its own',
  })
  @IsOptionalNotNull()
  @IsUUID()
  paymentMethodId?: string;
}

// ----------------------------------------------------------------- responses

export class OrderItemDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: StockVariantDto }) variant!: StockVariantDto;
  @ApiProperty() quantity!: number;
  @ApiProperty({ description: 'The regular price' }) unitPrice!: string;
  @ApiProperty({ description: 'Off each unit' }) unitDiscount!: string;
  @ApiProperty({ description: 'Without the care plan' }) lineTotal!: string;
  @ApiProperty({ description: 'Its share of the coupon; not in lineTotal' })
  couponDiscount!: string;
  @ApiProperty({ type: String, nullable: true, description: 'A used device' })
  preOwnedId!: string | null;
  @ApiProperty({ type: String, nullable: true }) carePlanId!: string | null;
  @ApiProperty({ type: String, nullable: true }) carePlanName!: string | null;
  @ApiProperty() careCharge!: string;
  @ApiProperty() purchasePoint!: number;
  @ApiProperty({
    type: StockVariantDto,
    nullable: true,
    description: 'Free with each unit',
  })
  gift!: StockVariantDto | null;
}

export class OrderPaymentDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    enum: OrderPaymentMethod,
    enumName: 'OrderPaymentMethod',
    description: 'COD: received by staff',
  })
  gateway!: OrderPaymentMethod;
  @ApiProperty({ enum: OrderPaymentState, enumName: 'OrderPaymentState' })
  status!: OrderPaymentState;
  @ApiProperty() amount!: string;
  @ApiProperty() tranId!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The gateway's transaction id",
  })
  transactionId!: string | null;
  @ApiProperty({ type: PaymentMethodRefDto, nullable: true })
  paymentMethod!: PaymentMethodRefDto | null;
  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'When it was booked on a sale',
  })
  bookedAt!: Date | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
}

export class OrderHistoryDto {
  @ApiProperty({ enum: OrderStatus, enumName: 'OrderStatus', nullable: true })
  from!: OrderStatus | null;
  @ApiProperty({ enum: OrderStatus, enumName: 'OrderStatus' })
  to!: OrderStatus;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({
    type: UserRefDto,
    nullable: true,
    description: 'Null: the customer or the system',
  })
  by!: UserRefDto | null;
  @ApiProperty() at!: Date;
}

export class OrderSaleDto extends EntryRefDto {
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
  @ApiProperty() grandTotal!: string;
  @ApiProperty() paidAmount!: string;
}

class PlaceDto {
  @ApiProperty() id!: number;
  @ApiProperty() name!: string;
}

export class OrderDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'ORD-20261209-000012' }) number!: string;
  @ApiProperty({ enum: OrderSource, enumName: 'OrderSource' })
  source!: OrderSource;
  @ApiProperty({ enum: OrderStatus, enumName: 'OrderStatus' })
  status!: OrderStatus;
  @ApiProperty({ type: ContactRefDto }) customer!: ContactRefDto;
  @ApiProperty({ enum: OrderPaymentMethod, enumName: 'OrderPaymentMethod' })
  paymentMethod!: OrderPaymentMethod;
  @ApiProperty({
    enum: DocPaymentStatus,
    enumName: 'DocPaymentStatus',
    description: "The sales' own payments count once it is approved",
  })
  paymentStatus!: DocPaymentStatus;
  @ApiProperty({
    description: 'The deposit the customer chose to pay online; 0: the total',
  })
  bookingTotal!: string;
  @ApiProperty() goodsTotal!: string;
  @ApiProperty() careTotal!: string;
  @ApiProperty({ type: String, nullable: true }) couponCode!: string | null;
  @ApiProperty() couponDiscount!: string;
  @ApiProperty() shippingCharge!: string;
  @ApiProperty() grandTotal!: string;
  @ApiProperty() paidAmount!: string;
  @ApiProperty() dueAmount!: string;
  @ApiProperty() recipientName!: string;
  @ApiProperty() recipientPhone!: string;
  @ApiProperty({ description: 'In one line' }) address!: string;
  @ApiProperty({
    type: BranchRefDto,
    nullable: true,
    description: 'The goods are set aside there',
  })
  branch!: BranchRefDto | null;
  @ApiProperty({ type: [OrderItemDto] }) items!: OrderItemDto[];
  @ApiProperty({ type: [OrderSaleDto], description: 'What it became' })
  sales!: OrderSaleDto[];
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class OrderDetailDto extends OrderDto {
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty() street!: string;
  @ApiProperty({ type: PlaceDto, nullable: true }) district!: PlaceDto | null;
  @ApiProperty({ type: PlaceDto, nullable: true }) area!: PlaceDto | null;
  @ApiProperty({ type: String, nullable: true }) customerNote!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: [OrderPaymentDto] }) payments!: OrderPaymentDto[];
  @ApiProperty({ type: [OrderHistoryDto] }) history!: OrderHistoryDto[];
  @ApiProperty({ type: String, nullable: true })
  confirmationId!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
}

export class OrderListDto implements PaginatedResult<OrderDto> {
  @ApiProperty({ type: [OrderDto] }) items!: OrderDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
  @ApiProperty(
    enumCountsProperty(
      OrderStatus,
      'Orders in each status, with the other filters applied',
    ),
  )
  counts!: Record<OrderStatus, number>;
}

export class CartLineDto extends OmitType(OrderItemDto, [
  'purchasePoint',
  'couponDiscount',
] as const) {
  @ApiProperty() isSelected!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why it cannot be ordered now',
  })
  problem!: string | null;
}

export class CartDto {
  @ApiProperty({ type: [CartLineDto] }) items!: CartLineDto[];
}

export class WishlistLineDto {
  @ApiProperty({ type: StockVariantDto }) variant!: StockVariantDto;
  @ApiProperty() price!: string;
  @ApiProperty() regularPrice!: string;
  @ApiProperty({ type: String, nullable: true }) problem!: string | null;
  @ApiProperty() addedAt!: Date;
}

export class WishlistDto {
  @ApiProperty({ type: [WishlistLineDto] }) items!: WishlistLineDto[];
}
