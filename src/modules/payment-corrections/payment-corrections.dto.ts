import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ReviewStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import type { PaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { IsMoney } from '../../common/validation/money.js';
import { IsOptionalNotNull } from '../../common/validation/optional-not-null.js';
import {
  BranchRefDto,
  PaymentMethodRefDto,
  UserRefDto,
} from '../accounting/dto/common.dto.js';
import { toBoolean } from '../catalog/dto/catalog-fields.js';

const trimToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export class CorrectPaymentDto {
  @ApiPropertyOptional({
    description:
      'How it was really paid; default the method it has. Needed when nothing was paid before',
  })
  @IsOptionalNotNull()
  @IsUUID()
  paymentMethodId?: string;

  @ApiProperty({
    example: '1500.00',
    description:
      "What was really paid. With a document's id: its paidAmount as it should be, returned goods and advances put towards it included. With a payment's or refund's id: that payment's amount. 0 takes the money back out",
  })
  @IsMoney()
  paidAmount!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 400,
    description: 'Required when the day is locked',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(400)
  reason?: string | null;
}

export class ReviewPaymentCorrectionDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string | null;
}

export class PaymentCorrectionQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: ReviewStatus, enumName: 'ReviewStatus' })
  @IsOptional()
  @IsEnum(ReviewStatus)
  status?: ReviewStatus;

  @ApiPropertyOptional({
    description:
      'Default the selected branch (X-Branch-Id), else every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ description: 'Of one sale, purchase, return…' })
  @IsOptional()
  @IsUUID()
  documentId?: string;

  @ApiPropertyOptional({
    default: false,
    description:
      'Also those on open days, which were booked at once and needed nobody',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  includeDirect?: boolean;
}

export const CORRECTED_DOCUMENTS = [
  'SALE',
  'PURCHASE',
  'SALE_RETURN',
  'PURCHASE_RETURN',
  'EXPENSE',
  'INCOME',
  'PAYMENT',
] as const;

export class CorrectedDocumentDto {
  @ApiProperty({
    enum: CORRECTED_DOCUMENTS,
    description:
      'PAYMENT: a payment that paid several documents, or an advance; id and number are its own',
  })
  type!: string;
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'PS-000123' }) number!: string;
}

export class CorrectionValuesDto {
  @ApiProperty({ type: PaymentMethodRefDto, nullable: true })
  paymentMethod!: PaymentMethodRefDto | null;
  @ApiProperty({ example: '1500.00' }) paidAmount!: string;
}

export class PaymentCorrectionDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    enum: ReviewStatus,
    enumName: 'ReviewStatus',
    description: 'APPROVED at once when the day was open',
  })
  status!: ReviewStatus;
  @ApiProperty({
    description: 'The day was locked, so someone else decides',
  })
  needsApproval!: boolean;
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
  @ApiProperty({ type: CorrectedDocumentDto }) document!: CorrectedDocumentDto;
  @ApiProperty({
    example: '2026-12-08',
    description: 'The day whose money was wrong',
  })
  date!: string;
  @ApiProperty({ type: CorrectionValuesDto }) old!: CorrectionValuesDto;
  @ApiProperty({ type: CorrectionValuesDto }) new!: CorrectionValuesDto;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  requestedBy!: UserRefDto | null;
  @ApiProperty({ description: 'When it was asked for' }) createdAt!: Date;
  @ApiProperty({ type: UserRefDto, nullable: true })
  reviewedBy!: UserRefDto | null;
  @ApiProperty({ type: Date, nullable: true }) reviewedAt!: Date | null;
  @ApiProperty({ type: String, nullable: true }) comment!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-12-10',
    description:
      'The day its journal entries carry: the same day when that was open, else the day of approval; null until then',
  })
  bookedOn!: string | null;
}

export class PaymentCorrectionListDto implements PaginatedResult<PaymentCorrectionDto> {
  @ApiProperty({ type: [PaymentCorrectionDto] }) items!: PaymentCorrectionDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
