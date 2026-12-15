import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentDirection, PaymentKind, PaymentStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { IsMoney } from '../../../common/validation/money.js';
import {
  BranchRefDto,
  ContactRefDto,
  EntryRefDto,
  IsDay,
  PaymentMethodRefDto,
  PeriodQueryDto,
  UserRefDto,
} from './common.dto.js';

/** Documents one payment may name. */
export const MAX_ALLOCATIONS = 200;

/** Trimmed text; blank becomes null. */
const toNote = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return text === '' ? null : text;
};

export class AllocationInputDto {
  @ApiProperty({ example: 'SALE', description: 'SALE, PURCHASE…' })
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,39}$/, {
    message: 'documentType must be a document kind such as SALE',
  })
  documentType!: string;

  @ApiProperty()
  @IsUUID()
  documentId!: string;

  @ApiProperty({ example: '1000.00' })
  @IsMoney()
  amount!: string;
}

/** What a payment and an advance both take. */
class MoneyInputDto {
  @ApiProperty({ description: 'The customer or supplier' })
  @IsUUID()
  contactId!: string;

  @ApiProperty({ example: '1500.00', description: 'Above 0' })
  @IsMoney()
  amount!: string;

  @ApiPropertyOptional({
    example: '2026-12-06',
    description:
      'YYYY-MM-DD, default today (company time zone); not in the future',
  })
  @IsOptional()
  @IsDay('date')
  date?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class CreatePaymentDto extends MoneyInputDto {
  @ApiProperty({
    enum: PaymentDirection,
    enumName: 'PaymentDirection',
    description:
      'IN: collected from a customer (payments:receive); OUT: paid to a supplier (payments:send)',
  })
  @IsEnum(PaymentDirection)
  direction!: PaymentDirection;

  @ApiProperty({
    description: 'Usable in the branch (lookups/payment-methods)',
  })
  @IsUUID()
  paymentMethodId!: string;

  @ApiPropertyOptional({
    type: [AllocationInputDto],
    description:
      "Pay these documents, with these amounts. Left out: the contact's due documents in the branch are paid oldest first. Either way the contact's advance is used first, and what is left becomes an advance.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ALLOCATIONS)
  @ValidateNested({ each: true })
  @Type(() => AllocationInputDto)
  allocations?: AllocationInputDto[];
}

export const ADVANCE_TYPES = ['RECEIVABLE', 'PAYABLE'] as const;
export type AdvanceType = (typeof ADVANCE_TYPES)[number];

export class CreateAdvanceDto extends MoneyInputDto {
  @ApiProperty({
    enum: ADVANCE_TYPES,
    description:
      'RECEIVABLE: from a customer (payments:receive); PAYABLE: to a supplier (payments:send)',
  })
  @IsIn(ADVANCE_TYPES)
  type!: AdvanceType;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Where the money went or came from. Leave out for an advance brought in from before, when no money moves now (it is posted against Opening balances).',
  })
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string | null;
}

export class VoidPaymentDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}

export class PaymentListQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ enum: PaymentDirection, enumName: 'PaymentDirection' })
  @IsOptional()
  @IsEnum(PaymentDirection)
  direction?: PaymentDirection;

  @ApiPropertyOptional({ enum: PaymentKind, enumName: 'PaymentKind' })
  @IsOptional()
  @IsEnum(PaymentKind)
  kind?: PaymentKind;

  @ApiPropertyOptional({ enum: PaymentStatus, enumName: 'PaymentStatus' })
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;

  @ApiPropertyOptional({
    description: 'Payments that paid this document (with documentType)',
  })
  @IsOptional()
  @IsUUID()
  documentId?: string;

  @ApiPropertyOptional({ example: 'SALE' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  documentType?: string;
}

export class AllocationDto {
  @ApiProperty({ example: 'SALE' })
  documentType!: string;

  @ApiProperty()
  documentId!: string;

  @ApiProperty({ example: 'PS-000123' })
  documentNumber!: string;

  @ApiProperty({ example: '1000.00' })
  amount!: string;
}

export class PaymentDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'CLT-000045' })
  number!: string;

  @ApiProperty({ enum: PaymentKind, enumName: 'PaymentKind' })
  kind!: PaymentKind;

  @ApiProperty({ enum: PaymentDirection, enumName: 'PaymentDirection' })
  direction!: PaymentDirection;

  @ApiProperty({ enum: PaymentStatus, enumName: 'PaymentStatus' })
  status!: PaymentStatus;

  @ApiProperty({ example: '2026-12-06' })
  date!: string;

  @ApiProperty({ type: BranchRefDto })
  branch!: BranchRefDto;

  @ApiProperty({ type: ContactRefDto })
  contact!: ContactRefDto;

  @ApiProperty({
    type: PaymentMethodRefDto,
    nullable: true,
    description: 'Null for an advance brought in from before',
  })
  paymentMethod!: PaymentMethodRefDto | null;

  @ApiProperty({ example: '1500.00', description: 'The new money' })
  amount!: string;

  @ApiProperty({ example: '0.00', description: 'Earlier advance used' })
  advanceUsed!: string;

  @ApiProperty({ example: '1500.00', description: 'Put towards documents' })
  settled!: string;

  @ApiProperty({ example: '0.00', description: 'Kept as an advance' })
  advanceCreated!: string;

  @ApiProperty({
    type: [AllocationDto],
    description:
      'The documents this payment settled, in order. Empty when it all went to an advance ("On account").',
  })
  allocations!: AllocationDto[];

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty({ type: UserRefDto, nullable: true })
  voidedBy!: UserRefDto | null;

  @ApiProperty({ type: Date, nullable: true })
  voidedAt!: Date | null;

  @ApiProperty({ type: String, nullable: true })
  voidReason!: string | null;
}

export class PaymentDetailDto extends PaymentDto {
  @ApiProperty({ type: EntryRefDto })
  journalEntry!: EntryRefDto;

  @ApiProperty({ type: EntryRefDto, nullable: true })
  voidEntry!: EntryRefDto | null;
}

export class PaymentListDto implements PaginatedResult<PaymentDto> {
  @ApiProperty({ type: [PaymentDto] })
  items!: PaymentDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
