import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DayClosingStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { IsMoney } from '../../../common/validation/money.js';
import {
  BranchRefDto,
  PaymentMethodRefDto,
  PeriodQueryDto,
  UserRefDto,
} from '../../accounting/dto/common.dto.js';
import { DocumentTotalDto } from '../../dashboard/dto/dashboard.dto.js';
import { toNote } from '../../finance/dto/money-entry.dto.js';
import type { CashNotes } from '../cash-notes.js';

const STATUS = {
  enum: DayClosingStatus,
  enumName: 'DayClosingStatus',
} as const;

/** How many of each note and coin. */
export class CashNotesDto {
  @ApiPropertyOptional({ type: 'integer', minimum: 0 }) '1000'?: number;
  @ApiPropertyOptional({ type: 'integer', minimum: 0 }) '500'?: number;
  @ApiPropertyOptional({ type: 'integer', minimum: 0 }) '200'?: number;
  @ApiPropertyOptional({ type: 'integer', minimum: 0 }) '100'?: number;
  @ApiPropertyOptional({ type: 'integer', minimum: 0 }) '50'?: number;
  @ApiPropertyOptional({ type: 'integer', minimum: 0 }) '20'?: number;
  @ApiPropertyOptional({ type: 'integer', minimum: 0 }) '10'?: number;
  @ApiPropertyOptional({ type: 'integer', minimum: 0 }) '5'?: number;
  @ApiPropertyOptional({ type: 'integer', minimum: 0 }) '2'?: number;
  @ApiPropertyOptional({ type: 'integer', minimum: 0 }) '1'?: number;
}

/** One count per tender, for screens that count by tender, not by method. */
export class TenderCountsDto {
  @ApiPropertyOptional({
    example: '48250.00',
    description: 'The CASH method',
  })
  @IsOptional()
  @IsMoney()
  cash?: string;

  @ApiPropertyOptional({
    example: '12000.00',
    description: 'The MOBILE_WALLET method (bKash)',
  })
  @IsOptional()
  @IsMoney()
  bkash?: string;

  @ApiPropertyOptional({
    example: '30500.00',
    description: 'The CARD method (POS terminal)',
  })
  @IsOptional()
  @IsMoney()
  pos?: string;
}

export class CountDto {
  @ApiProperty()
  @IsUUID()
  paymentMethodId!: string;

  @ApiProperty({ example: '48250.00' })
  @IsMoney()
  counted!: string;
}

export class SubmitDayDto {
  @ApiPropertyOptional({
    type: [CountDto],
    description:
      'What each payment method really holds. Optional when tenders are sent. Every cash method listed for the day must be counted, here or through tenders; the others may be left out.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CountDto)
  counts?: CountDto[];

  @ApiPropertyOptional({
    type: TenderCountsDto,
    description:
      "Instead of (or besides) counts: one amount per tender, each given to the branch's only method of that type that day. 400 when the branch has none or several of that type (then send counts per method). A method in both is a 400.",
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => TenderCountsDto)
  tenders?: TenderCountsDto;

  @ApiPropertyOptional({
    type: CashNotesDto,
    nullable: true,
    example: { '1000': 48, '200': 1, '50': 1 },
    description: 'Notes and coins; must add up to the cash counted',
  })
  @IsOptional()
  @IsObject()
  cashNotes?: CashNotes | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class DayBranchQueryDto {
  @ApiPropertyOptional({
    description:
      'Default the selected branch (X-Branch-Id). Reading and the Z report take neither as every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class DayClosingQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional(STATUS)
  @IsOptional()
  @IsEnum(DayClosingStatus)
  status?: DayClosingStatus;
}

export class DayClosingDto {
  @ApiProperty({ example: '2026-12-08' }) date!: string;
  @ApiProperty(STATUS) status!: DayClosingStatus;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  preparedBy!: UserRefDto | null;
  @ApiProperty({ type: Date, nullable: true }) preparedAt!: Date | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  approvedBy!: UserRefDto | null;
  @ApiProperty({ type: Date, nullable: true }) approvedAt!: Date | null;
}

export class DayClosingSummaryDto extends DayClosingDto {
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
  @ApiProperty({ description: 'Counted less expected, of what was counted' })
  difference!: string;
}

export class DayClosingListDto implements PaginatedResult<DayClosingSummaryDto> {
  @ApiProperty({ type: [DayClosingSummaryDto] }) items!: DayClosingSummaryDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class DayMethodDto {
  @ApiProperty({ type: PaymentMethodRefDto })
  paymentMethod!: PaymentMethodRefDto;
  @ApiProperty() opening!: string;
  @ApiProperty() moneyIn!: string;
  @ApiProperty() moneyOut!: string;
  @ApiProperty({ description: 'What the books say it holds now' })
  expected!: string;
  @ApiProperty({ type: String, nullable: true }) counted!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Counted less expected; below 0 is short',
  })
  difference!: string | null;
}

export class DayTenderDto {
  @ApiProperty({ description: 'Methods of this type listed for the day' })
  methodCount!: number;
  @ApiProperty() expected!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null until one of them is counted',
  })
  counted!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Counted less expected, over the counted methods',
  })
  difference!: string | null;
}

export class DayTendersDto {
  @ApiProperty({ type: DayTenderDto, description: 'CASH methods' })
  cash!: DayTenderDto;
  @ApiProperty({ type: DayTenderDto, description: 'MOBILE_WALLET methods' })
  bkash!: DayTenderDto;
  @ApiProperty({ type: DayTenderDto, description: 'CARD methods' })
  pos!: DayTenderDto;
}

export class DayFlowDto {
  @ApiProperty({ example: 'PAYMENT_RECEIVED' }) type!: string;
  @ApiProperty({ example: 'Payment received' }) label!: string;
  @ApiProperty() moneyIn!: string;
  @ApiProperty() moneyOut!: string;
}

export class DayDocumentsDto {
  @ApiProperty({ type: DocumentTotalDto }) sales!: DocumentTotalDto;
  @ApiProperty({ type: DocumentTotalDto }) saleReturns!: DocumentTotalDto;
  @ApiProperty({ type: DocumentTotalDto }) purchases!: DocumentTotalDto;
  @ApiProperty({ type: DocumentTotalDto }) purchaseReturns!: DocumentTotalDto;
  @ApiProperty({ type: DocumentTotalDto }) expenses!: DocumentTotalDto;
  @ApiProperty({ type: DocumentTotalDto }) incomes!: DocumentTotalDto;
  @ApiProperty({ type: DocumentTotalDto }) deposits!: DocumentTotalDto;
  @ApiProperty({ type: DocumentTotalDto }) withdrawals!: DocumentTotalDto;
}

export class DayBranchDto {
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
  @ApiProperty(STATUS) status!: DayClosingStatus;
  @ApiProperty({ type: String, nullable: true, example: '2026-12-08' })
  lockedThrough!: string | null;
}

export class DayDto extends DayClosingDto {
  @ApiProperty({
    type: BranchRefDto,
    nullable: true,
    description:
      'Null when no branch is selected: the branches added up, to read only (submit, lock and reopen need a branch). status is then that of the branch furthest behind.',
  })
  branch!: BranchRefDto | null;
  @ApiProperty({
    type: [DayBranchDto],
    description: 'The branches in it: one, or each of those added up',
  })
  branches!: DayBranchDto[];
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The last locked day of the branch; of several, the earliest (null when one was never locked)',
  })
  lockedThrough!: string | null;
  @ApiProperty({ description: 'On or before the last locked day' })
  isLocked!: boolean;
  @ApiProperty({
    description: 'Money moved after the count: count again before locking',
  })
  changedSinceCount!: boolean;
  @ApiProperty({
    type: [DayMethodDto],
    description: 'Payment methods that hold money or moved some that day',
  })
  methods!: DayMethodDto[];
  @ApiProperty({
    type: DayTendersDto,
    description: 'The methods added up by tender',
  })
  tenders!: DayTendersDto;
  @ApiProperty({ type: CashNotesDto, nullable: true })
  cashNotes!: CashNotes | null;
  @ApiProperty({
    type: [DayFlowDto],
    description: "Where the day's money came from and went",
  })
  flows!: DayFlowDto[];
  @ApiProperty({ type: DayDocumentsDto }) documents!: DayDocumentsDto;
}
