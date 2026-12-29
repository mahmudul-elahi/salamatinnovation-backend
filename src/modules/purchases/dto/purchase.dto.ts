import {
  ListLimit,
  MAX_LIMIT,
} from '../../../common/pagination/pagination.dto.js';
import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import {
  DiscountType,
  DocPaymentStatus,
  PaymentStatus,
  PurchaseKind,
  SerialStatus,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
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
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { IsMoney } from '../../../common/validation/money.js';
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

/** Most units and quantity lines on one document. */
export const MAX_LINES = 500;

const toText = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return text === '' ? null : text;
};

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// ------------------------------------------------------------------ requests

/** Date, note and invoice-level amounts of purchases and returns. */
export class ChargesDto {
  @ApiPropertyOptional({
    example: '2026-12-08',
    description:
      'YYYY-MM-DD, default today (company time zone); not in the future',
  })
  @IsOptionalNotNull()
  @IsDay('date')
  date?: string;

  @ApiPropertyOptional({
    enum: DiscountType,
    enumName: 'DiscountType',
    nullable: true,
    description: 'Left out: no discount, whatever discountValue says',
  })
  @IsOptional()
  @IsEnum(DiscountType)
  discountType?: DiscountType | null;

  @ApiPropertyOptional({
    example: '5',
    description: 'An amount (FIXED) or a percentage (PERCENT)',
  })
  @IsOptionalNotNull()
  @IsMoney()
  discountValue?: string;

  @ApiPropertyOptional({ example: '150.00', description: 'An amount' })
  @IsOptionalNotNull()
  @IsMoney()
  taxAmount?: string;

  @ApiPropertyOptional({ example: '300.00' })
  @IsOptionalNotNull()
  @IsMoney()
  shippingCost?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class PurchaseLineInputDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Serial products: the serial numbers or IMEIs, one per unit (new, printed ahead, or returned to the supplier before)',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LINES)
  @IsString({ each: true })
  serials?: string[];

  @ApiPropertyOptional({
    example: 10,
    description: 'Needed for products without serial numbers',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity?: number;

  @ApiProperty({ example: '1250.00', description: '0 for free goods' })
  @IsMoney()
  unitPrice!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class PurchasePaymentInputDto {
  @ApiProperty({ description: 'Usable in the branch' })
  @IsUUID()
  paymentMethodId!: string;

  @ApiProperty({ example: '5000.00' })
  @IsMoney()
  amount!: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class PayPurchaseDto extends PurchasePaymentInputDto {
  @ApiPropertyOptional({
    example: '2026-12-08',
    description: 'Default today; not before the document',
  })
  @IsOptionalNotNull()
  @IsDay('date')
  date?: string;
}

export class CreatePurchaseDto extends ChargesDto {
  @ApiProperty()
  @IsUUID()
  supplierId!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 100,
    description: "The supplier's own invoice number",
  })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(100)
  supplierRef?: string | null;

  @ApiProperty({ type: [PurchaseLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => PurchaseLineInputDto)
  items!: PurchaseLineInputDto[];

  @ApiPropertyOptional({
    type: [PurchasePaymentInputDto],
    description:
      'Paid at once, on the purchase’s date (needs payments:send). Together at most the total.',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PurchasePaymentInputDto)
  payments?: PurchasePaymentInputDto[];
}

export class UpdatePurchaseDto extends OmitType(CreatePurchaseDto, [
  'payments',
] as const) {}

export class CreateUnrecordedPurchaseDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 191,
    description: 'Shop, market seller or person, as text',
  })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(191)
  boughtFrom?: string | null;

  @ApiPropertyOptional({ example: '2026-12-08' })
  @IsOptionalNotNull()
  @IsDay('date')
  date?: string;

  @ApiProperty({ description: 'How it was paid; usable in the branch' })
  @IsUUID()
  paymentMethodId!: string;

  @ApiProperty({
    maxLength: 1000,
    description: 'Why it was bought without an invoice',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  note!: string;

  @ApiProperty({ type: [PurchaseLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => PurchaseLineInputDto)
  items!: PurchaseLineInputDto[];
}

export class UpdateUnrecordedPurchaseDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 191 })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(191)
  boughtFrom?: string | null;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptionalNotNull()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  note?: string;
}

export class ReturnLineInputDto {
  @ApiProperty({
    description:
      'The purchase line going back (lookups/purchase-return-items). A serial line is one unit, in stock at this branch; a quantity line must be from this branch.',
  })
  @IsUUID()
  purchaseItemId!: string;

  @ApiPropertyOptional({ example: 2, description: 'Default 1' })
  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity?: number;

  @ApiPropertyOptional({
    example: '1250.00',
    description: 'What the supplier gives for each; default the price paid',
  })
  @IsOptionalNotNull()
  @IsMoney()
  unitPrice?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(toText)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class UpdatePurchaseReturnDto extends ChargesDto {
  @ApiProperty({
    type: [ReturnLineInputDto],
    description: 'All from one supplier',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => ReturnLineInputDto)
  items!: ReturnLineInputDto[];
}

export class CreatePurchaseReturnDto extends UpdatePurchaseReturnDto {}

export class DeductReturnDto {
  @ApiPropertyOptional({
    description: 'Default: as much as both sides allow',
  })
  @IsOptionalNotNull()
  @IsMoney()
  amount?: string;

  @ApiPropertyOptional({
    description:
      "Take it off this purchase; default the supplier's due purchases in the branch, oldest first",
  })
  @IsOptionalNotNull()
  @IsUUID()
  purchaseId?: string;
}

export class PurchaseQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional({ enum: DocPaymentStatus, enumName: 'DocPaymentStatus' })
  @IsOptional()
  @IsEnum(DocPaymentStatus)
  paymentStatus?: DocPaymentStatus;

  @ApiPropertyOptional({ description: 'With a product of this brand' })
  @IsOptional()
  @IsUUID()
  brandId?: string;
}

/** No supplier, and always paid in full: those filters would not apply. */
@ListLimit(MAX_LIMIT)
export class UnrecordedPurchaseQueryDto extends OmitType(PurchaseQueryDto, [
  'supplierId',
  'paymentStatus',
  'skip',
] as const) {
  /** OmitType copies fields, not getters. */
  get skip(): number {
    return (this.page - 1) * this.limit;
  }
}

export class PurchaseTransactionQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplierId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;
}

// ----------------------------------------------------------------- responses

/** What purchases and returns both show. */
export class DocumentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'PP-000123' }) number!: string;
  @ApiProperty({ example: '2026-12-08' }) date!: string;
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
  @ApiProperty({ description: 'Units on it' }) totalQuantity!: number;
  @ApiProperty() subTotal!: string;
  @ApiProperty({
    enum: DiscountType,
    enumName: 'DiscountType',
    nullable: true,
  })
  discountType!: DiscountType | null;
  @ApiProperty() discountValue!: string;
  @ApiProperty() discountAmount!: string;
  @ApiProperty() taxAmount!: string;
  @ApiProperty() shippingCost!: string;
  @ApiProperty() grandTotal!: string;
  @ApiProperty({
    description: 'Paid (a purchase), or refunded or deducted (a return)',
  })
  paidAmount!: string;
  @ApiProperty() dueAmount!: string;
  @ApiProperty({ enum: DocPaymentStatus, enumName: 'DocPaymentStatus' })
  paymentStatus!: DocPaymentStatus;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class PurchaseDto extends DocumentDto {
  @ApiProperty({ enum: PurchaseKind, enumName: 'PurchaseKind' })
  kind!: PurchaseKind;
  @ApiProperty({ type: ContactRefDto, nullable: true })
  supplier!: ContactRefDto | null;
  @ApiProperty({ type: String, nullable: true }) supplierRef!: string | null;
  @ApiProperty({ type: String, nullable: true }) boughtFrom!: string | null;
  @ApiProperty({
    type: PaymentMethodRefDto,
    nullable: true,
    description: 'Unrecorded purchases only',
  })
  paymentMethod!: PaymentMethodRefDto | null;
}

export class PurchaseReturnDto extends DocumentDto {
  @ApiProperty({ type: ContactRefDto }) supplier!: ContactRefDto;
}

export class SerialRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() serial!: string;
  @ApiProperty({
    enum: SerialStatus,
    enumName: 'SerialStatus',
    description: 'Where it stands now',
  })
  status!: SerialStatus;
}

export class LineDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: StockVariantDto }) variant!: StockVariantDto;
  @ApiProperty({ type: SerialRefDto, nullable: true })
  serial!: SerialRefDto | null;
  @ApiProperty() quantity!: number;
  @ApiProperty() unitPrice!: string;
  @ApiProperty() lineTotal!: string;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
}

export class PurchaseLineDto extends LineDto {
  @ApiProperty({
    example: '1262.5000',
    description: 'Each, with its share of discount, tax and shipping',
  })
  landedUnitCost!: string;
  @ApiProperty() returnedQuantity!: number;
}

export class PurchaseReturnLineDto extends LineDto {
  @ApiProperty({ type: String, nullable: true })
  purchaseItemId!: string | null;
  @ApiProperty({ type: EntryRefDto, nullable: true })
  purchase!: EntryRefDto | null;
}

export class PurchasePaymentDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    enum: ['PAYMENT', 'RETURN_DEDUCTION', 'REFUND'],
    description:
      'PAYMENT: a supplier payment (POST /payments/:id/void undoes it). RETURN_DEDUCTION: returned goods taken off a purchase. REFUND: money back for a return. The last two are undone on the return.',
  })
  type!: 'PAYMENT' | 'RETURN_DEDUCTION' | 'REFUND';
  @ApiProperty({
    example: 'SLT-000012',
    description: 'The payment, return, purchase or journal entry behind it',
  })
  number!: string;
  @ApiProperty() date!: string;
  @ApiProperty() amount!: string;
  @ApiProperty({ type: PaymentMethodRefDto, nullable: true })
  paymentMethod!: PaymentMethodRefDto | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ enum: PaymentStatus, enumName: 'PaymentStatus' })
  status!: PaymentStatus;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
}

export class BillDto {
  @ApiProperty() fileName!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty({ type: String, nullable: true }) url!: string | null;
}

export class PurchaseDetailDto extends PurchaseDto {
  @ApiProperty({ type: [PurchaseLineDto] }) items!: PurchaseLineDto[];
  @ApiProperty({ type: [PurchasePaymentDto] }) payments!: PurchasePaymentDto[];
  @ApiProperty({ type: BillDto, nullable: true }) bill!: BillDto | null;
  @ApiProperty({ type: EntryRefDto, nullable: true })
  journalEntry!: EntryRefDto | null;
}

export class PurchaseReturnDetailDto extends PurchaseReturnDto {
  @ApiProperty({ type: [PurchaseReturnLineDto] })
  items!: PurchaseReturnLineDto[];
  @ApiProperty({ type: [PurchasePaymentDto] }) payments!: PurchasePaymentDto[];
  @ApiProperty({ type: BillDto, nullable: true }) bill!: BillDto | null;
  @ApiProperty({ type: EntryRefDto, nullable: true })
  journalEntry!: EntryRefDto | null;
}

export class PurchaseTotalsDto {
  @ApiProperty() quantity!: number;
  @ApiProperty() grandTotal!: string;
  @ApiProperty() paid!: string;
  @ApiProperty() due!: string;
}

export class PurchaseListDto implements PaginatedResult<PurchaseDto> {
  @ApiProperty({ type: [PurchaseDto] }) items!: PurchaseDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
  @ApiProperty({ type: PurchaseTotalsDto, description: 'Over every page' })
  totals!: PurchaseTotalsDto;
}

export class PurchaseReturnRowDto extends PurchaseReturnDto {
  @ApiProperty({
    type: PaymentMethodRefDto,
    nullable: true,
    description:
      'The method of its refunds (the largest share when several); null while nothing is refunded',
  })
  paymentMethod!: PaymentMethodRefDto | null;
}

export class PurchaseReturnListDto implements PaginatedResult<PurchaseReturnRowDto> {
  @ApiProperty({ type: [PurchaseReturnRowDto] }) items!: PurchaseReturnRowDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
  @ApiProperty({ type: PurchaseTotalsDto, description: 'Over every page' })
  totals!: PurchaseTotalsDto;
}

export class PurchaseTransactionDto {
  @ApiProperty({ description: 'The purchase or return' }) documentId!: string;
  @ApiProperty() documentNumber!: string;
  @ApiProperty({ type: String, nullable: true }) supplier!: string | null;
  @ApiProperty() total!: string;
  @ApiProperty() dueAmount!: string;
  @ApiProperty() date!: string;
  @ApiProperty() amount!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null: returned goods deducted from a purchase',
  })
  paymentMethod!: string | null;
}

export class PurchaseTransactionListDto implements PaginatedResult<PurchaseTransactionDto> {
  @ApiProperty({ type: [PurchaseTransactionDto] })
  items!: PurchaseTransactionDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
