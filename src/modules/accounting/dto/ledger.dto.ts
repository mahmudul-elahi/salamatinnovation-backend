import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentDirection } from '@prisma/client';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import {
  LargeLimit,
  MAX_LARGE_LIMIT,
  MAX_LIMIT,
  PaginationDto,
} from '../../../common/pagination/pagination.dto.js';
import {
  BranchRefDto,
  ContactRefDto,
  IsDay,
  PaymentMethodRefDto,
  PeriodQueryDto,
} from './common.dto.js';

/** One row of a customer's or supplier's ledger: one entry, netted. */
export class LedgerRowDto {
  @ApiProperty()
  entryId!: string;

  @ApiProperty({ example: 'JV-000123' })
  entryNumber!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'CLT-000045',
    description: 'The document number, e.g. the payment',
  })
  reference!: string | null;

  @ApiProperty({ example: '2026-12-06' })
  date!: string;

  @ApiProperty({ example: 'PAYMENT_RECEIVED' })
  type!: string;

  @ApiProperty({ example: 'Payment received' })
  typeLabel!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The payment (or other document) id',
  })
  sourceId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  memo!: string | null;

  @ApiProperty({ example: 'GUL-01' })
  branchCode!: string;

  @ApiProperty({ example: '0.00', description: 'They owe more' })
  debit!: string;

  @ApiProperty({ example: '1500.00', description: 'They owe less' })
  credit!: string;

  @ApiProperty({
    example: '500.00',
    description: 'Running balance: above 0 they owe us, below 0 we owe them',
  })
  balance!: string;
}

export class LedgerTotalsDto {
  @ApiProperty({ example: '2000.00' })
  debit!: string;

  @ApiProperty({ example: '1500.00' })
  credit!: string;
}

/** Where a contact's balance sits, account by account. */
export class ContactBalancesDto {
  @ApiProperty({ example: '500.00', description: 'They owe us (sales…)' })
  receivable!: string;

  @ApiProperty({ example: '0.00', description: 'They paid us ahead' })
  customerAdvance!: string;

  @ApiProperty({ example: '0.00', description: 'We owe them (purchases…)' })
  payable!: string;

  @ApiProperty({ example: '0.00', description: 'We paid them ahead' })
  supplierAdvance!: string;

  @ApiProperty({
    example: '500.00',
    description: 'All together: above 0 they owe us, below 0 we owe them',
  })
  balance!: string;
}

export class ContactLedgerDto {
  @ApiProperty({ type: ContactRefDto })
  contact!: ContactRefDto;

  @ApiProperty({ type: String, nullable: true, example: '2026-12-01' })
  from!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '2026-12-31' })
  to!: string | null;

  @ApiProperty({ example: '0.00', description: 'Balance before `from`' })
  opening!: string;

  @ApiProperty({ type: LedgerTotalsDto, description: 'Over the whole period' })
  totals!: LedgerTotalsDto;

  @ApiProperty({ example: '500.00', description: 'Balance at the end of `to`' })
  closing!: string;

  @ApiProperty({ type: ContactBalancesDto, description: 'At the end of `to`' })
  balances!: ContactBalancesDto;

  @ApiProperty({ type: [LedgerRowDto] })
  items!: LedgerRowDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export const LEDGER_FORMATS = ['pdf', 'xlsx'] as const;

export class ContactLedgerDownloadQueryDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDay('from')
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDay('to')
  to?: string;

  @ApiPropertyOptional({ description: 'One branch (else as the ledger)' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ enum: LEDGER_FORMATS, default: 'pdf' })
  @IsOptional()
  @IsIn(LEDGER_FORMATS)
  format: (typeof LEDGER_FORMATS)[number] = 'pdf';
}

export const CONTACT_ROLES = ['customer', 'supplier'] as const;
export const BALANCE_SIDES = ['debit', 'credit'] as const;

export class LedgerListQueryDto extends PaginationDto {
  @LargeLimit()
  override limit: number = 20;

  override maxLimit(): number {
    return MAX_LARGE_LIMIT;
  }

  @ApiPropertyOptional({ description: 'One branch (else as usual)' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({
    enum: BALANCE_SIDES,
    description: 'debit: they owe us; credit: we owe them',
  })
  @IsOptional()
  @IsIn(BALANCE_SIDES)
  balanceSide?: (typeof BALANCE_SIDES)[number];

  @ApiPropertyOptional({ enum: CONTACT_ROLES })
  @IsOptional()
  @IsIn(CONTACT_ROLES)
  role?: (typeof CONTACT_ROLES)[number];
}

export class LedgerRolesDto {
  @ApiProperty() customer!: boolean;
  @ApiProperty() supplier!: boolean;
  @ApiProperty() usedSeller!: boolean;
}

export class LedgerContactDto extends ContactRefDto {
  @ApiProperty({ type: String, nullable: true }) email!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '50000.00',
    description: 'null: no limit set',
  })
  creditLimit!: string | null;

  @ApiProperty({
    type: LedgerRolesDto,
    description:
      'Customer = client, supplier or used-device seller = vendor. Ageing of what they owe: GET /receivables (and /payables).',
  })
  roles!: LedgerRolesDto;

  @ApiProperty({ example: '2000.00' })
  debit!: string;

  @ApiProperty({ example: '1500.00' })
  credit!: string;

  @ApiProperty({
    example: '500.00',
    description: 'Above 0 they owe us, below 0 we owe them',
  })
  balance!: string;
}

export class LedgerContactListDto {
  @ApiProperty({ type: [LedgerContactDto] })
  items!: LedgerContactDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;

  @ApiProperty({ type: LedgerTotalsDto, description: 'Every contact listed' })
  totals!: LedgerTotalsDto;
}

export class DueListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'One branch (else as usual)' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({
    example: '2026-12-06',
    description: 'Balances at the end of this day; default today',
  })
  @IsOptional()
  @IsDay('asOf')
  asOf?: string;
}

/** How long what is due has been owed (oldest paid first). */
export class AgeingDto {
  @ApiProperty({ example: '500.00' })
  days0to30!: string;

  @ApiProperty({ example: '0.00' })
  days31to60!: string;

  @ApiProperty({ example: '0.00' })
  days61to90!: string;

  @ApiProperty({ example: '0.00' })
  over90!: string;
}

export class DueRowDto {
  @ApiProperty({ type: ContactRefDto })
  contact!: ContactRefDto;

  @ApiProperty({ example: '1500.00', description: 'Owed' })
  due!: string;

  @ApiProperty({
    example: '0.00',
    description: 'Advance on the other side (paid ahead), not yet used',
  })
  advance!: string;

  @ApiProperty({ example: '1500.00', description: 'due - advance' })
  net!: string;

  @ApiProperty({ type: AgeingDto })
  ageing!: AgeingDto;
}

export class DueTotalsDto {
  @ApiProperty({ example: '15000.00' })
  due!: string;

  @ApiProperty({ example: '0.00' })
  advance!: string;

  @ApiProperty({ example: '15000.00' })
  net!: string;

  @ApiProperty({ type: AgeingDto })
  ageing!: AgeingDto;
}

export class DueListDto {
  @ApiProperty({ example: '2026-12-06' })
  asOf!: string;

  @ApiProperty({ type: [DueRowDto] })
  items!: DueRowDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;

  @ApiProperty({ type: DueTotalsDto, description: 'Every contact listed' })
  totals!: DueTotalsDto;
}

export class TransactionListQueryDto extends PeriodQueryDto {
  @LargeLimit()
  override limit: number = 20;

  override maxLimit(): number {
    return MAX_LARGE_LIMIT;
  }

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;

  @ApiPropertyOptional({
    enum: PaymentDirection,
    enumName: 'PaymentDirection',
    description: 'IN: money came in; OUT: money went out',
  })
  @IsOptional()
  @IsEnum(PaymentDirection)
  direction?: PaymentDirection;

  @ApiPropertyOptional({ example: 'PAYMENT_RECEIVED' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  type?: string;

  @ApiPropertyOptional({ description: 'Money from or to this contact' })
  @IsOptional()
  @IsUUID()
  contactId?: string;
}

export class TransactionRowDto {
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

  @ApiProperty({ type: BranchRefDto })
  branch!: BranchRefDto;

  @ApiProperty({ type: PaymentMethodRefDto })
  paymentMethod!: PaymentMethodRefDto;

  @ApiProperty({ type: ContactRefDto, nullable: true })
  contact!: ContactRefDto | null;

  @ApiProperty({ example: '1500.00' })
  moneyIn!: string;

  @ApiProperty({ example: '0.00' })
  moneyOut!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '25000.00',
    description:
      'Running balance of the methods listed (null when filtered by direction, type or contact)',
  })
  balance!: string | null;
}

export class MoneyTotalsDto {
  @ApiProperty({ example: '1500.00' })
  moneyIn!: string;

  @ApiProperty({ example: '0.00' })
  moneyOut!: string;
}

export class TransactionListDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '23500.00',
    description: 'Balance before `from` (null with direction, type or contact)',
  })
  opening!: string | null;

  @ApiProperty({ type: MoneyTotalsDto, description: 'Over the whole filter' })
  totals!: MoneyTotalsDto;

  @ApiProperty({ type: String, nullable: true, example: '25000.00' })
  closing!: string | null;

  @ApiProperty({ type: [TransactionRowDto] })
  items!: TransactionRowDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
