import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import {
  DocPaymentStatus,
  MoneyEntryKind,
  PaymentStatus,
} from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { IsMoney } from '../../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import {
  BranchRefDto,
  ContactRefDto,
  EntryRefDto,
  IsDay,
  PaymentMethodRefDto,
  PeriodQueryDto,
  UserRefDto,
} from '../../accounting/dto/common.dto.js';

export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Trimmed text; blank becomes null. */
export const toNote = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return text === '' ? null : text;
};

/** What every money entry takes (Laravel Expense-, Income-, InvestmentRequest). */
class MoneyEntryInputDto {
  @ApiProperty({ example: 'Shop rent December', maxLength: 191 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  title!: string;

  @ApiProperty({ example: '1500.00', description: 'Above 0' })
  @IsMoney()
  amount!: string;

  @ApiPropertyOptional({
    example: '2026-12-07',
    description:
      'YYYY-MM-DD, default today (company time zone); not in the future',
  })
  @IsOptionalNotNull()
  @IsDay('date')
  date?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class CreateCategoryEntryDto extends MoneyEntryInputDto {
  @ApiProperty({ description: 'An open category (lookups)' })
  @IsUUID()
  categoryId!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'How it was paid, usable in the branch. Leave out (or null) to leave it due and settle it later.',
  })
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Expense: the supplier to pay (optional). Income: the customer (needed when left due). A due entry with a contact shows in their ledger and is settled by their payments.',
  })
  @IsOptional()
  @IsUUID()
  contactId?: string | null;
}

export class UpdateCategoryEntryDto extends PartialType(
  CreateCategoryEntryDto,
  UPDATE_DTO_OPTIONS,
) {
  @ApiPropertyOptional({
    description:
      'Move it to another branch you work in. Its payment method must be usable there.',
  })
  @IsOptionalNotNull()
  @IsUUID()
  branchId?: string;
}

export class CreateDirectorEntryDto extends MoneyEntryInputDto {
  @ApiProperty({ description: 'A director linked to the branch' })
  @IsUUID()
  directorId!: string;

  @ApiPropertyOptional({
    description:
      "Where the money went in or came out, usable in the branch; not the director's own method. Default the branch's cash method (400 when it has none or several).",
  })
  @IsOptionalNotNull()
  @IsUUID()
  paymentMethodId?: string;
}

export class UpdateDirectorEntryDto extends PartialType(
  CreateDirectorEntryDto,
  UPDATE_DTO_OPTIONS,
) {}

export class PayMoneyEntryDto extends OmitType(MoneyEntryInputDto, [
  'title',
] as const) {
  @ApiProperty({ description: 'Usable in the branch' })
  @IsUUID()
  paymentMethodId!: string;
}

export class CategoryEntryQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: 'Paid with this method when recorded' })
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  createdById?: string;

  @ApiPropertyOptional({ enum: DocPaymentStatus, enumName: 'DocPaymentStatus' })
  @IsOptional()
  @IsEnum(DocPaymentStatus)
  paymentStatus?: DocPaymentStatus;
}

export class MoneyCategoryRefDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '5900-0003' }) code!: string;
  @ApiProperty({ example: 'Shop rent' }) name!: string;
}

export class MoneyEntryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'EXP-000042' }) number!: string;
  @ApiProperty({ enum: MoneyEntryKind, enumName: 'MoneyEntryKind' })
  kind!: MoneyEntryKind;
  @ApiProperty({ example: '2026-12-07' }) date!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
  @ApiProperty({
    type: MoneyCategoryRefDto,
    nullable: true,
    description: 'Expenses and income',
  })
  category!: MoneyCategoryRefDto | null;
  @ApiProperty({
    type: UserRefDto,
    nullable: true,
    description: 'Deposits and withdrawals',
  })
  director!: UserRefDto | null;
  @ApiProperty({ type: ContactRefDto, nullable: true })
  contact!: ContactRefDto | null;
  @ApiProperty({ example: '1500.00' }) amount!: string;
  @ApiProperty({ example: '1500.00' }) paidAmount!: string;
  @ApiProperty({ example: '0.00' }) dueAmount!: string;
  @ApiProperty({ enum: DocPaymentStatus, enumName: 'DocPaymentStatus' })
  paymentStatus!: DocPaymentStatus;
  @ApiProperty({
    type: PaymentMethodRefDto,
    nullable: true,
    description: 'How it was paid when recorded; null when it was left due',
  })
  paymentMethod!: PaymentMethodRefDto | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty() attachmentCount!: number;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class AttachmentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'bill.pdf' }) fileName!: string;
  @ApiProperty({ example: 'application/pdf' }) mimeType!: string;
  @ApiProperty() size!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Link valid 1 hour',
  })
  url!: string | null;
  @ApiProperty() createdAt!: Date;
}

export class MoneyEntryPaymentDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    description:
      'true: made by a payment of the contact (see GET /payments/:id; void it there). false: paid here.',
  })
  byContact!: boolean;
  @ApiProperty({
    example: 'SLT-000012',
    description: "The contact's payment, or the journal entry",
  })
  number!: string;
  @ApiProperty({ example: '2026-12-07' }) date!: string;
  @ApiProperty({ example: '500.00', description: 'Paid towards this entry' })
  amount!: string;
  @ApiProperty({ type: PaymentMethodRefDto, nullable: true })
  paymentMethod!: PaymentMethodRefDto | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ enum: PaymentStatus, enumName: 'PaymentStatus' })
  status!: PaymentStatus;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
}

export class MoneyEntryDetailDto extends MoneyEntryDto {
  @ApiProperty({
    type: [MoneyEntryPaymentDto],
    description: 'Payments made after it was recorded',
  })
  payments!: MoneyEntryPaymentDto[];
  @ApiProperty({ type: [AttachmentDto] }) attachments!: AttachmentDto[];
  @ApiProperty({ type: EntryRefDto }) journalEntry!: EntryRefDto;
}

export class MoneyEntryTotalsDto {
  @ApiProperty({ example: '1500.00' }) amount!: string;
  @ApiProperty({ example: '1000.00' }) paid!: string;
  @ApiProperty({ example: '500.00' }) due!: string;
}

export class MoneyEntryListDto implements PaginatedResult<MoneyEntryDto> {
  @ApiProperty({ type: [MoneyEntryDto] }) items!: MoneyEntryDto[];
  @ApiProperty({
    type: MoneyEntryTotalsDto,
    description: 'Over the whole filter',
  })
  totals!: MoneyEntryTotalsDto;
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class ExpenseTransactionQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;
}

export class ExpenseTransactionDto {
  @ApiProperty() expenseId!: string;
  @ApiProperty({ example: 'EXP-000042' }) expenseNumber!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ example: '1500.00', description: "The expense's total" })
  total!: string;
  @ApiProperty({ example: '500.00', description: 'Still due on it now' })
  dueAmount!: string;
  @ApiProperty({ enum: DocPaymentStatus, enumName: 'DocPaymentStatus' })
  paymentStatus!: DocPaymentStatus;
  @ApiProperty({ example: '2026-12-07' }) date!: string;
  @ApiProperty({ example: '1000.00', description: 'Paid this time' })
  amount!: string;
  @ApiProperty({ type: String, nullable: true }) paymentMethodId!:
    string | null;
  @ApiProperty({ type: String, nullable: true, example: 'Cash' })
  paymentMethod!: string | null;
}

export class ExpenseTransactionListDto implements PaginatedResult<ExpenseTransactionDto> {
  @ApiProperty({ type: [ExpenseTransactionDto] })
  items!: ExpenseTransactionDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
