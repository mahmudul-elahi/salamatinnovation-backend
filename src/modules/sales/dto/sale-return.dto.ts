import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { DocPaymentStatus, ReturnCondition } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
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
import { IsMoney } from '../../../common/validation/money.js';
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';
import {
  ContactRefDto,
  EntryRefDto,
  PaymentMethodRefDto,
  PeriodQueryDto,
} from '../../accounting/dto/common.dto.js';
import { trimToNull } from '../../catalog/dto/catalog-fields.js';
import {
  ChargesDto,
  DocumentDto,
  LineDto,
  PurchasePaymentDto,
  PurchasePaymentInputDto,
  PurchaseTotalsDto,
} from '../../purchases/dto/purchase.dto.js';

// ------------------------------------------------------------------ requests

export class SaleReturnLineInputDto {
  @ApiProperty({
    description: 'The sale line coming back (lookups/sale-return-items)',
  })
  @IsUUID()
  saleItemId!: string;

  @ApiPropertyOptional({ example: 2, description: 'Default 1' })
  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(100_000)
  quantity?: number;

  @ApiPropertyOptional({
    example: '1250.00',
    description:
      'Given back for each; default what was paid without the care plan, at most what was paid with it',
  })
  @IsOptionalNotNull()
  @IsMoney()
  unitPrice?: string;

  @ApiPropertyOptional({
    enum: ReturnCondition,
    enumName: 'ReturnCondition',
    default: ReturnCondition.RESELLABLE,
    description: 'FAULTY goods stay out of stock; a serial becomes damaged',
  })
  @IsOptionalNotNull()
  @IsEnum(ReturnCondition)
  condition?: ReturnCondition;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class UpdateSaleReturnDto extends ChargesDto {
  @ApiProperty({
    type: [SaleReturnLineInputDto],
    description: 'All sold to one customer by this branch',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => SaleReturnLineInputDto)
  items!: SaleReturnLineInputDto[];
}

export class CreateSaleReturnDto extends UpdateSaleReturnDto {
  @ApiPropertyOptional({
    type: PurchasePaymentInputDto,
    description: 'Money given back at once (needs payments:send)',
  })
  @IsOptionalNotNull()
  @ValidateNested()
  @Type(() => PurchasePaymentInputDto)
  refund?: PurchasePaymentInputDto;

  @ApiPropertyOptional({
    default: false,
    description:
      'Take what is not refunded off what the customer owes in this branch: the returned sales first, then the oldest',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  deduct?: boolean;
}

export class DeductSaleReturnDto {
  @ApiPropertyOptional({ description: 'Default: as much as both sides allow' })
  @IsOptionalNotNull()
  @IsMoney()
  amount?: string;

  @ApiPropertyOptional({
    description:
      'Take it off this sale; default the returned sales first, then the oldest',
  })
  @IsOptionalNotNull()
  @IsUUID()
  saleId?: string;
}

export class SaleReturnQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ enum: DocPaymentStatus, enumName: 'DocPaymentStatus' })
  @IsOptional()
  @IsEnum(DocPaymentStatus)
  paymentStatus?: DocPaymentStatus;

  @ApiPropertyOptional({ description: 'With a product of this brand' })
  @IsOptional()
  @IsUUID()
  brandId?: string;
}

// ----------------------------------------------------------------- responses

export class SaleReturnDto extends DocumentDto {
  @ApiProperty({ type: ContactRefDto }) customer!: ContactRefDto;
}

export class SaleReturnLineDto extends LineDto {
  @ApiProperty({ type: String, nullable: true }) saleItemId!: string | null;
  @ApiProperty({ type: EntryRefDto, nullable: true }) sale!: EntryRefDto | null;
  @ApiProperty({ enum: ReturnCondition, enumName: 'ReturnCondition' })
  condition!: ReturnCondition;
}

export class SaleReturnPaymentDto extends OmitType(PurchasePaymentDto, [
  'type',
] as const) {
  @ApiProperty({
    enum: ['REFUND', 'DEDUCTION'],
    description:
      'REFUND: money given back (SRT-). DEDUCTION: taken off a due sale. POST /:id/payments/:paymentId/void undoes either.',
  })
  type!: 'REFUND' | 'DEDUCTION';
}

export class SaleReturnDetailDto extends SaleReturnDto {
  @ApiProperty({ type: [SaleReturnLineDto] }) items!: SaleReturnLineDto[];
  @ApiProperty({ type: [SaleReturnPaymentDto] })
  payments!: SaleReturnPaymentDto[];
  @ApiProperty({ type: EntryRefDto, nullable: true })
  journalEntry!: EntryRefDto | null;
}

export class SaleReturnRowDto extends SaleReturnDto {
  @ApiProperty({
    type: PaymentMethodRefDto,
    nullable: true,
    description:
      'The method of its refunds (the largest share when several); null while nothing is refunded',
  })
  paymentMethod!: PaymentMethodRefDto | null;
}

export class SaleReturnListDto implements PaginatedResult<SaleReturnRowDto> {
  @ApiProperty({ type: [SaleReturnRowDto] }) items!: SaleReturnRowDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
  @ApiProperty({ type: PurchaseTotalsDto, description: 'Over every page' })
  totals!: PurchaseTotalsDto;
}
