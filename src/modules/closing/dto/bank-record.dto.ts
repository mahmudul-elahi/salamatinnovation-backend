import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { BankRecordType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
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
  EntryRefDto,
  IsDay,
  PaymentMethodRefDto,
  PeriodQueryDto,
  UserRefDto,
} from '../../accounting/dto/common.dto.js';
import { toNote } from '../../finance/dto/money-entry.dto.js';

const TYPE = { enum: BankRecordType, enumName: 'BankRecordType' } as const;

export enum BankRecordStatus {
  Pending = 'PENDING',
  Reconciled = 'RECONCILED',
}

const STATUS = {
  enum: BankRecordStatus,
  enumName: 'BankRecordStatus',
} as const;

export class CreateBankRecordDto {
  @ApiProperty({
    ...TYPE,
    description:
      'DEPOSIT into the bank account, WITHDRAWAL out of it, TRANSFER from it to another',
  })
  @IsEnum(BankRecordType)
  type!: BankRecordType;

  @ApiProperty({ description: 'The bank account: a BANK payment method' })
  @IsUUID()
  bankMethodId!: string;

  @ApiPropertyOptional({
    description:
      "Where the money came from or went. Default the branch's cash method, when it has one only (a TRANSFER without it goes to that cash method too).",
  })
  @IsOptionalNotNull()
  @IsUUID()
  otherMethodId?: string;

  @ApiProperty({ example: '50000.00', description: 'Above 0' })
  @IsMoney()
  amount!: string;

  @ApiPropertyOptional({
    example: '2026-12-08',
    description: 'YYYY-MM-DD, default today; not in the future',
  })
  @IsOptionalNotNull()
  @IsDay('date')
  date?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 40,
    description: 'Slip or transaction number',
  })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(40)
  reference?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 900 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(900)
  note?: string | null;
}

export class UpdateBankRecordDto extends PartialType(
  CreateBankRecordDto,
  UPDATE_DTO_OPTIONS,
) {}

export class BankRecordQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional(TYPE)
  @IsOptional()
  @IsEnum(BankRecordType)
  type?: BankRecordType;

  @ApiPropertyOptional(STATUS)
  @IsOptional()
  @IsEnum(BankRecordStatus)
  status?: BankRecordStatus;

  @ApiPropertyOptional({ description: 'On either side' })
  @IsOptional()
  @IsUUID()
  paymentMethodId?: string;
}

export class ReconcileDto {
  @ApiProperty({ type: [String], maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  ids!: string[];

  @ApiPropertyOptional({ default: true, description: 'false undoes it' })
  @IsOptionalNotNull()
  @IsBoolean()
  reconciled: boolean = true;
}

const STATEMENT_STATUSES = ['MATCHED', 'MISMATCH', 'MISSING'] as const;

export class BankStatementUploadDto {
  @ApiProperty({ description: 'The bank account: a BANK payment method' })
  @IsUUID()
  bankMethodId!: string;
}

export class BankStatementLineDto {
  @ApiProperty({ example: '2026-12-08' }) date!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ example: '-1500.00', description: 'Below 0: money out' })
  bankAmount!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '-1500.00',
    description: 'What our books say; null when MISSING',
  })
  systemAmount!: string | null;
  @ApiProperty({ enum: STATEMENT_STATUSES })
  status!: (typeof STATEMENT_STATUSES)[number];
  @ApiProperty({
    type: EntryRefDto,
    nullable: true,
    description: 'The journal entry it was matched with',
  })
  journalEntry!: EntryRefDto | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Its bank record, when it has one: POST /bank-records/reconcile takes it',
  })
  bankRecordId!: string | null;
  @ApiProperty({ description: 'The bank record is reconciled already' })
  isReconciled!: boolean;
}

export class BankStatementPeriodDto {
  @ApiProperty({ example: '2026-12-01' }) from!: string;
  @ApiProperty({ example: '2026-12-31' }) to!: string;
}

export class BankStatementDto {
  @ApiProperty({
    type: BankStatementPeriodDto,
    description: 'First and last day of the lines',
  })
  period!: BankStatementPeriodDto;
  @ApiProperty() matched!: number;
  @ApiProperty() mismatched!: number;
  @ApiProperty({ description: 'On the statement, not in our books' })
  missing!: number;
  @ApiProperty({ type: [BankStatementLineDto] }) lines!: BankStatementLineDto[];
}

export class ReconciledDto {
  @ApiProperty({ description: 'How many changed' }) changed!: number;
}

export class BankRecordDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
  @ApiProperty({ example: '2026-12-08' }) date!: string;
  @ApiProperty(TYPE) type!: BankRecordType;
  @ApiProperty({ type: PaymentMethodRefDto }) bankMethod!: PaymentMethodRefDto;
  @ApiProperty({ type: PaymentMethodRefDto }) otherMethod!: PaymentMethodRefDto;
  @ApiProperty() amount!: string;
  @ApiProperty({ type: String, nullable: true }) reference!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty(STATUS) status!: BankRecordStatus;
  @ApiProperty({ type: Date, nullable: true }) reconciledAt!: Date | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  reconciledBy!: UserRefDto | null;
  @ApiProperty({ type: EntryRefDto }) journalEntry!: EntryRefDto;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
}

export class BankRecordListDto implements PaginatedResult<BankRecordDto> {
  @ApiProperty({ type: [BankRecordDto] }) items!: BankRecordDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
