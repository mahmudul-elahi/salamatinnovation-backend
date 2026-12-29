import {
  ListLimit,
  MAX_LIMIT,
} from '../../../common/pagination/pagination.dto.js';
import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PickType,
} from '@nestjs/swagger';
import {
  CourierProvider,
  DiscountType,
  DocPaymentStatus,
  PaymentStatus,
  SaleItemKind,
  ShipmentState,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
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
  ValidateNested,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { IsMoney, IsPercent } from '../../../common/validation/money.js';
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';
import {
  BranchRefDto,
  ContactRefDto,
  EntryRefDto,
  IsDay,
  PaymentMethodRefDto,
  PeriodQueryDto,
  UserRefDto,
} from '../../accounting/dto/common.dto.js';
import { StockVariantDto } from '../../inventory/dto/common.dto.js';
import { toCouponCode } from '../../promotions/dto/coupon.dto.js';
import {
  PayPurchaseDto,
  PurchasePaymentInputDto,
  PurchaseTransactionDto,
  PurchaseTransactionQueryDto,
  SerialRefDto,
} from '../../purchases/dto/purchase.dto.js';

const toText = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return text === '' ? null : text;
};

// ------------------------------------------------------------------ requests

export class SaleLineInputDto {
  @ApiPropertyOptional({
    enum: SaleItemKind,
    enumName: 'SaleItemKind',
    default: SaleItemKind.STOCK,
    description:
      'STOCK: from this branch. BACKORDER: a serial not bought yet (becomes STOCK if it is in stock here). GIFT: from stock, free. TRADE_IN: taken from the customer for unitPrice.',
  })
  @IsOptionalNotNull()
  @IsEnum(SaleItemKind)
  kind?: SaleItemKind;

  @ApiPropertyOptional({
    description: 'May be left out when serial is a known unit',
  })
  @IsOptionalNotNull()
  @IsUUID()
  variantId?: string;

  @ApiPropertyOptional({
    description: 'Serial products: one unit per line',
  })
  @IsOptionalNotNull()
  @IsString()
  serial?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(100_000)
  quantity?: number;

  @ApiPropertyOptional({
    example: '12999.00',
    description:
      "Default: the customer's price (retail, dealer or B2B). Required for trade-ins; gifts are 0.",
  })
  @IsOptionalNotNull()
  @IsMoney()
  unitPrice?: string;

  @ApiPropertyOptional({
    enum: DiscountType,
    enumName: 'DiscountType',
    nullable: true,
  })
  @IsOptional()
  @IsEnum(DiscountType)
  discountType?: DiscountType | null;

  @ApiPropertyOptional({
    description: 'A percentage, or an amount off the whole line',
  })
  @IsOptionalNotNull()
  @IsMoney()
  discountValue?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'A care plan offered with the product; costs its percentage of the discounted price',
  })
  @IsOptional()
  @IsUUID()
  carePlanId?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(500)
  note?: string | null;

  /**
   * Set by online orders: the care plan as it was agreed when ordering. No
   * decorators, so a request that sends it is refused; `declare`, or every
   * request would have it.
   */
  declare agreedCare?: { id: string | null; name: string; charge: string };
}

export class CreateSaleDto {
  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiPropertyOptional({ description: 'Default: you' })
  @IsOptionalNotNull()
  @IsUUID()
  sellerId?: string;

  @ApiPropertyOptional({
    example: '2026-12-09',
    description: 'Default today (company time zone); not in the future',
  })
  @IsOptionalNotNull()
  @IsDay('date')
  date?: string;

  @ApiProperty({ type: [SaleLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => SaleLineInputDto)
  items!: SaleLineInputDto[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'EID10',
    description:
      'One that works at the counter. Comes off the lines, after their own discounts. A change without it takes it off.',
  })
  @IsOptional()
  @Transform(toCouponCode)
  @IsString()
  @MaxLength(50)
  couponCode?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Of the subtotal; wins over taxAmount',
  })
  @IsOptional()
  @IsPercent()
  taxPercent?: string | null;

  @ApiPropertyOptional()
  @IsOptionalNotNull()
  @IsMoney()
  taxAmount?: string;

  @ApiPropertyOptional()
  @IsOptionalNotNull()
  @IsMoney()
  shippingCost?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 191 })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(191)
  extraChargeName?: string | null;

  @ApiPropertyOptional()
  @IsOptionalNotNull()
  @IsMoney()
  extraCharge?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 191 })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(191)
  recipientName?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 30 })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(30)
  recipientPhone?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(1000)
  address?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(1000)
  note?: string | null;

  @ApiPropertyOptional({
    type: [PurchasePaymentInputDto],
    description:
      'Taken at the counter (payments:receive), at most the total. When the trade-in is worth more: paid to the customer (payments:send).',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PurchasePaymentInputDto)
  payments?: PurchasePaymentInputDto[];
}

export class UpdateSaleDto extends OmitType(CreateSaleDto, [
  'payments',
] as const) {}

export class PaySaleDto extends PayPurchaseDto {}

/** The delivery details alone: a field left out is kept, null clears it. */
export class UpdateSaleDeliveryDto extends PickType(CreateSaleDto, [
  'recipientName',
  'recipientPhone',
  'address',
] as const) {}

export class ChangeSellerDto {
  @ApiProperty({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  sellerId!: string | null;
}

export class SaleQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sellerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdById?: string;

  @ApiPropertyOptional({ enum: DocPaymentStatus, enumName: 'DocPaymentStatus' })
  @IsOptional()
  @IsEnum(DocPaymentStatus)
  paymentStatus?: DocPaymentStatus;

  @ApiPropertyOptional({ description: 'With a product of this brand' })
  @IsOptional()
  @IsUUID()
  brandId?: string;

  @ApiPropertyOptional({ description: 'Paid with this method, in part or all' })
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;
}

@ListLimit(MAX_LIMIT)
export class SaleTransactionQueryDto extends OmitType(
  PurchaseTransactionQueryDto,
  ['supplierId'] as const,
) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;
}

export const INVOICE_SIZES = ['A4', 'RECEIPT_80'] as const;

export class SaleInvoiceQueryDto {
  @ApiPropertyOptional({
    enum: INVOICE_SIZES,
    default: 'A4',
    description: 'RECEIPT_80: an 80 mm till receipt',
  })
  @IsOptional()
  @IsEnum(Object.fromEntries(INVOICE_SIZES.map((s) => [s, s])))
  size: (typeof INVOICE_SIZES)[number] = 'A4';
}

// ----------------------------------------------------------------- responses

class SaleAmountsDto {
  @ApiProperty({ description: 'After line discounts' }) subTotal!: string;
  @ApiProperty() discountTotal!: string;
  @ApiProperty({ type: String, nullable: true }) couponCode!: string | null;
  @ApiProperty({ description: 'Part of discountTotal' })
  couponDiscount!: string;
  @ApiProperty() careTotal!: string;
  @ApiProperty({ type: String, nullable: true }) taxPercent!: string | null;
  @ApiProperty() taxAmount!: string;
  @ApiProperty() shippingCost!: string;
  @ApiProperty({ type: String, nullable: true })
  extraChargeName!: string | null;
  @ApiProperty() extraCharge!: string;
  @ApiProperty() tradeInTotal!: string;
  @ApiProperty({
    description: 'Below 0 when the trade-in is worth more: we pay the customer',
  })
  grandTotal!: string;
}

export class SaleQuoteLineDto {
  @ApiProperty({ enum: SaleItemKind, enumName: 'SaleItemKind' })
  kind!: SaleItemKind;
  @ApiProperty() variantId!: string;
  @ApiProperty({ type: String, nullable: true }) serialNumber!: string | null;
  @ApiProperty() quantity!: number;
  @ApiProperty({ type: String, nullable: true }) mrp!: string | null;
  @ApiProperty() unitPrice!: string;
  @ApiProperty({ description: 'With its share of the coupon' })
  discountAmount!: string;
  @ApiProperty() couponDiscount!: string;
  @ApiProperty() lineTotal!: string;
  @ApiProperty({ type: String, nullable: true }) carePlanName!: string | null;
  @ApiProperty() careCharge!: string;
}

export class SaleQuoteDto extends SaleAmountsDto {
  @ApiProperty({ type: [SaleQuoteLineDto] }) items!: SaleQuoteLineDto[];
}

export class OrderRefDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'ORD-20261209-000012' }) number!: string;
}

export class SaleDto extends SaleAmountsDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'PS-003268' }) number!: string;
  @ApiProperty({ example: '2026-12-09' }) date!: string;
  @ApiProperty({
    type: OrderRefDto,
    nullable: true,
    description: 'The online order it fulfils',
  })
  order!: OrderRefDto | null;
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
  @ApiProperty({ type: ContactRefDto }) customer!: ContactRefDto;
  @ApiProperty({ type: UserRefDto, nullable: true }) seller!: UserRefDto | null;
  @ApiProperty({ description: 'Units sold, without trade-ins' })
  totalQuantity!: number;
  @ApiProperty({
    description: 'Received; paid to the customer when the total is below 0',
  })
  paidAmount!: string;
  @ApiProperty() dueAmount!: string;
  @ApiProperty({ enum: DocPaymentStatus, enumName: 'DocPaymentStatus' })
  paymentStatus!: DocPaymentStatus;
  @ApiProperty({ type: String, nullable: true }) recipientName!: string | null;
  @ApiProperty({ type: String, nullable: true }) recipientPhone!: string | null;
  @ApiProperty({ type: String, nullable: true }) address!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class SaleShipmentDto {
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
  @ApiProperty({ enum: ShipmentState, enumName: 'ShipmentState' })
  state!: ShipmentState;
  @ApiProperty({ description: "The courier's words" }) status!: string;
  @ApiProperty() bookedAt!: Date;
}

export class SaleRowDto extends SaleDto {
  @ApiProperty({
    type: [PaymentMethodRefDto],
    description: 'How it was paid so far',
  })
  paymentMethods!: PaymentMethodRefDto[];
  @ApiProperty({
    type: PaymentMethodRefDto,
    nullable: true,
    description:
      'Of paymentMethods, the one that took the largest share; null while nothing is paid',
  })
  primaryPaymentMethod!: PaymentMethodRefDto | null;
  @ApiProperty({
    type: SaleShipmentDto,
    nullable: true,
    description:
      'The latest parcel booked for it (POST /sales/{id}/shipments), cancelled or returned ones included; null when none was booked',
  })
  shipment!: SaleShipmentDto | null;
}

export class SaleLineDto extends OmitType(SaleQuoteLineDto, [
  'variantId',
] as const) {
  @ApiProperty() id!: string;
  @ApiProperty({ type: StockVariantDto }) variant!: StockVariantDto;
  @ApiProperty({
    type: SerialRefDto,
    nullable: true,
    description: 'Null while a back-order waits for its purchase',
  })
  serial!: SerialRefDto | null;
  @ApiProperty({ description: 'A back-order waiting for its purchase' })
  isWaiting!: boolean;
  @ApiProperty({
    enum: DiscountType,
    enumName: 'DiscountType',
    nullable: true,
  })
  discountType!: DiscountType | null;
  @ApiProperty() discountValue!: string;
  @ApiProperty({ type: String, nullable: true }) carePlanId!: string | null;
  @ApiProperty() returnedQuantity!: number;
  @ApiProperty({ type: String, nullable: true }) warrantyUntil!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Needs inventory:costs; null while a back-order waits',
  })
  cost!: string | null;
}

export class SalePaymentDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    enum: ['PAYMENT', 'RETURN_DEDUCTION'],
    description:
      'PAYMENT: POST /payments/:id/void takes it back. RETURN_DEDUCTION: returned goods taken off the sale, undone on the return.',
  })
  type!: 'PAYMENT' | 'RETURN_DEDUCTION';
  @ApiProperty({ example: 'CLT-000012' }) number!: string;
  @ApiProperty() date!: string;
  @ApiProperty({ description: 'Put towards this sale' }) amount!: string;
  @ApiProperty({ type: PaymentMethodRefDto, nullable: true })
  paymentMethod!: PaymentMethodRefDto | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ enum: PaymentStatus, enumName: 'PaymentStatus' })
  status!: PaymentStatus;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
}

export class SaleDetailDto extends SaleDto {
  @ApiProperty({ type: [SaleLineDto] }) items!: SaleLineDto[];
  @ApiProperty({ type: [SalePaymentDto] }) payments!: SalePaymentDto[];
  @ApiProperty({ type: [EntryRefDto], description: 'Returns of its goods' })
  returns!: EntryRefDto[];
  @ApiProperty({
    type: EntryRefDto,
    nullable: true,
    description: 'The purchase that holds its trade-ins',
  })
  tradeInPurchase!: EntryRefDto | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Needs inventory:costs',
  })
  costTotal!: string | null;
  @ApiProperty({ type: EntryRefDto, nullable: true })
  journalEntry!: EntryRefDto | null;
}

export class SaleListTotalsDto {
  @ApiProperty() invoices!: number;
  @ApiProperty() quantity!: number;
  @ApiProperty() grandTotal!: string;
  @ApiProperty({ description: 'Paid by customers, or settled with returns' })
  received!: string;
  @ApiProperty({ description: 'Customers still owe' }) due!: string;
}

export class SaleListDto implements PaginatedResult<SaleRowDto> {
  @ApiProperty({ type: [SaleRowDto] }) items!: SaleRowDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
  @ApiProperty({ type: SaleListTotalsDto, description: 'Over every page' })
  totals!: SaleListTotalsDto;
}

export class SaleTransactionDto extends OmitType(PurchaseTransactionDto, [
  'supplier',
  'paymentMethod',
] as const) {
  @ApiProperty() customer!: string;
  @ApiProperty({ type: String, nullable: true }) paymentMethod!: string | null;
}

export class SaleTransactionListDto implements PaginatedResult<SaleTransactionDto> {
  @ApiProperty({ type: [SaleTransactionDto] }) items!: SaleTransactionDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
