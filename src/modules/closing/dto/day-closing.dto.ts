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

export class CountDto {
  @ApiProperty()
  @IsUUID()
  paymentMethodId!: string;

  @ApiProperty({ example: '48250.00' })
  @IsMoney()
  counted!: string;
}

export class SubmitDayDto {
  @ApiProperty({
    type: [CountDto],
    description:
      'What each payment method really holds. Every cash method listed for the day is needed; the others may be left out.',
  })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CountDto)
  counts!: CountDto[];

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'integer' },
    example: { '1000': 48, '200': 1, '50': 1 },
    description:
      'Notes and coins (1000, 500, 200, 100, 50, 20, 10, 5, 2, 1); must add up to the cash counted',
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
    description: 'Default the selected branch (X-Branch-Id)',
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
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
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

export class DayDto extends DayClosingDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The last locked day of the branch',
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
    type: 'object',
    nullable: true,
    additionalProperties: { type: 'integer' },
  })
  cashNotes!: CashNotes | null;
  @ApiProperty({
    type: [DayFlowDto],
    description: "Where the day's money came from and went",
  })
  flows!: DayFlowDto[];
  @ApiProperty({ type: DayDocumentsDto }) documents!: DayDocumentsDto;
}
