import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AccountType, SystemAccount } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';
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

/** Lines on one manual entry. */
export const MAX_JOURNAL_LINES = 100;

const toNote = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return text === '' ? null : text;
};

export class AccountListQueryDto {
  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Balances at the end of this day; default all to date',
  })
  @IsOptional()
  @IsDay('asOf')
  asOf?: string;

  @ApiPropertyOptional({ description: 'One branch (else as usual)' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ enum: AccountType, enumName: 'AccountType' })
  @IsOptional()
  @IsEnum(AccountType)
  type?: AccountType;
}

export class AccountDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: '1200' })
  code!: string;

  @ApiProperty({ example: 'Accounts receivable' })
  name!: string;

  @ApiProperty({ enum: AccountType, enumName: 'AccountType' })
  type!: AccountType;

  @ApiProperty({
    enum: SystemAccount,
    enumName: 'SystemAccount',
    nullable: true,
  })
  systemKey!: SystemAccount | null;

  @ApiProperty({ description: 'Holds other accounts; takes no postings' })
  isGroup!: boolean;

  @ApiProperty({ type: String, nullable: true })
  parentId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  paymentMethodId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  directorId!: string | null;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({
    description: 'Takes customer or supplier lines (needs a contact)',
  })
  needsContact!: boolean;

  @ApiProperty({
    example: '25000.00',
    description: 'Debits (with its accounts)',
  })
  debit!: string;

  @ApiProperty({
    example: '1500.00',
    description: 'Credits (with its accounts)',
  })
  credit!: string;

  @ApiProperty({
    example: '23500.00',
    description:
      'On its normal side: debits - credits for assets and expenses, credits - debits for the rest',
  })
  balance!: string;
}

export class TrialBalanceTotalsDto {
  @ApiProperty({
    example: '25000.00',
    description: 'Accounts whose balance is on the debit side',
  })
  debit!: string;

  @ApiProperty({ example: '25000.00', description: 'Always equal to debit' })
  credit!: string;
}

export class AccountListDto {
  @ApiProperty({ type: String, nullable: true })
  asOf!: string | null;

  @ApiProperty({ type: [AccountDto], description: 'By code' })
  items!: AccountDto[];

  @ApiProperty({ type: TrialBalanceTotalsDto })
  totals!: TrialBalanceTotalsDto;
}

export class StatementRowDto {
  @ApiProperty()
  lineId!: string;

  @ApiProperty()
  entryId!: string;

  @ApiProperty({ example: 'JV-000123' })
  entryNumber!: string;

  @ApiProperty({ type: String, nullable: true, example: 'CLT-000045' })
  reference!: string | null;

  @ApiProperty({ example: '2026-12-06' })
  date!: string;

  @ApiProperty({ example: 'PAYMENT_RECEIVED' })
  type!: string;

  @ApiProperty({ example: 'Payment received' })
  typeLabel!: string;

  @ApiProperty({ type: String, nullable: true })
  sourceId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  memo!: string | null;

  @ApiProperty({ example: 'GUL-01' })
  branchCode!: string;

  @ApiProperty({ type: ContactRefDto, nullable: true })
  contact!: ContactRefDto | null;

  @ApiProperty({ example: '1500.00' })
  debit!: string;

  @ApiProperty({ example: '0.00' })
  credit!: string;

  @ApiProperty({ example: '1500.00', description: 'On the normal side' })
  balance!: string;
}

export class AccountStatementDto {
  @ApiProperty({ type: AccountDto })
  account!: AccountDto;

  @ApiProperty({ type: String, nullable: true })
  from!: string | null;

  @ApiProperty({ type: String, nullable: true })
  to!: string | null;

  @ApiProperty({ example: '0.00' })
  opening!: string;

  @ApiProperty({ example: '1500.00' })
  debit!: string;

  @ApiProperty({ example: '0.00' })
  credit!: string;

  @ApiProperty({ example: '1500.00' })
  closing!: string;

  @ApiProperty({ type: [StatementRowDto] })
  items!: StatementRowDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class StatementQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ description: 'Lines of this contact only' })
  @IsOptional()
  @IsUUID()
  contactId?: string;
}

export class JournalLineInputDto {
  @ApiProperty({ description: 'An active account that is not a group' })
  @IsUUID()
  accountId!: string;

  @ApiPropertyOptional({
    description:
      'Required on receivables, payables and the advance accounts; not allowed elsewhere',
  })
  @IsOptional()
  @IsUUID()
  contactId?: string;

  @ApiPropertyOptional({ example: '1500.00' })
  @IsOptional()
  @IsMoney()
  debit?: string;

  @ApiPropertyOptional({ example: '0.00' })
  @IsOptional()
  @IsMoney()
  credit?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 500,
    example: 'Shop rent, December',
  })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(500)
  description?: string | null;
}

export class CreateJournalDto {
  @ApiPropertyOptional({
    example: '2026-12-06',
    description: 'YYYY-MM-DD, default today; not in the future',
  })
  @IsOptional()
  @IsDay('date')
  date?: string;

  @ApiProperty({ maxLength: 1000, example: 'Opening due brought in' })
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  memo!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 40,
    example: 'CHK-99201',
    description: 'Cheque, slip or transaction number; found by search',
  })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(40)
  reference?: string | null;

  @ApiPropertyOptional({
    description:
      'The payment method the money went through. The server then adds the last line: what the other lines leave over, on the account of this method. Without it the lines must balance themselves.',
  })
  @IsOptionalNotNull()
  @IsUUID()
  paymentMethodId?: string;

  @ApiProperty({
    type: [JournalLineInputDto],
    description:
      'Each a debit or a credit; debits must equal credits, unless paymentMethodId is sent (then one line is enough). To split off VAT, add a line on the account with systemKey VAT_PAYABLE.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_JOURNAL_LINES)
  @ValidateNested({ each: true })
  @Type(() => JournalLineInputDto)
  lines!: JournalLineInputDto[];
}

export class ReverseJournalDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(500)
  reason?: string | null;
}

export class JournalListQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ example: 'MANUAL' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  type?: string;

  @ApiPropertyOptional({ description: 'Entries with a line on this account' })
  @IsOptional()
  @IsUUID()
  accountId?: string;

  @ApiPropertyOptional({ description: 'Entries with a line of this contact' })
  @IsOptional()
  @IsUUID()
  contactId?: string;
}

export class AccountRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: '1200' })
  code!: string;

  @ApiProperty({ example: 'Accounts receivable' })
  name!: string;

  @ApiProperty({ enum: AccountType, enumName: 'AccountType' })
  type!: AccountType;
}

export class JournalLineDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: AccountRefDto })
  account!: AccountRefDto;

  @ApiProperty({ type: ContactRefDto, nullable: true })
  contact!: ContactRefDto | null;

  @ApiProperty({ type: PaymentMethodRefDto, nullable: true })
  paymentMethod!: PaymentMethodRefDto | null;

  @ApiProperty({ example: '1500.00' })
  debit!: string;

  @ApiProperty({ example: '0.00' })
  credit!: string;

  @ApiProperty({ type: String, nullable: true })
  description!: string | null;
}

export class JournalEntryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'JV-000123' })
  number!: string;

  @ApiProperty({ example: '2026-12-06' })
  date!: string;

  @ApiProperty({ type: BranchRefDto })
  branch!: BranchRefDto;

  @ApiProperty({ example: 'MANUAL' })
  type!: string;

  @ApiProperty({ example: 'Journal entry' })
  typeLabel!: string;

  @ApiProperty({ type: String, nullable: true })
  sourceId!: string | null;

  @ApiProperty({ type: String, nullable: true, example: 'CLT-000045' })
  reference!: string | null;

  @ApiProperty({ type: String, nullable: true })
  memo!: string | null;

  @ApiProperty({ example: '1500.00', description: 'Sum of the debits' })
  amount!: string;

  @ApiProperty({ type: EntryRefDto, nullable: true })
  reversalOf!: EntryRefDto | null;

  @ApiProperty({ type: EntryRefDto, nullable: true })
  reversedBy!: EntryRefDto | null;

  @ApiProperty({
    description:
      'POST /journal/{id}/reverse would take it: a manual entry (type MANUAL) not reversed yet. Others are undone where they were made (a payment is voided). A closed day can still refuse it.',
  })
  canReverse!: boolean;

  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;

  @ApiProperty()
  createdAt!: Date;
}

export class JournalEntryDetailDto extends JournalEntryDto {
  @ApiProperty({ type: [JournalLineDto] })
  lines!: JournalLineDto[];
}

export class JournalListDto {
  @ApiProperty({ type: [JournalEntryDto] })
  items!: JournalEntryDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
