import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ApprovalStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { IsMoney } from '../../../common/validation/money.js';
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';
import {
  BranchRefDto,
  EntryRefDto,
  IsDay,
  PaymentMethodRefDto,
  PeriodQueryDto,
  UserRefDto,
} from '../../accounting/dto/common.dto.js';
import { toNote } from './money-entry.dto.js';

const METHOD_TEXT = "default the branch's cash method, when it has one only";

export class CreateCashTransferDto {
  @ApiPropertyOptional({
    description: 'Default the selected branch (X-Branch-Id)',
  })
  @IsOptionalNotNull()
  @IsUUID()
  fromBranchId?: string;

  @ApiProperty({ description: 'Any other active branch' })
  @IsUUID()
  toBranchId!: string;

  @ApiPropertyOptional({ description: `Taken from; ${METHOD_TEXT}` })
  @IsOptionalNotNull()
  @IsUUID()
  fromPaymentMethodId?: string;

  @ApiPropertyOptional({ description: `Put into; ${METHOD_TEXT}` })
  @IsOptionalNotNull()
  @IsUUID()
  toPaymentMethodId?: string;

  @ApiProperty({ example: '14500.00', description: 'Above 0' })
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

export class CashTransferQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ enum: ApprovalStatus, enumName: 'ApprovalStatus' })
  @IsOptional()
  @IsEnum(ApprovalStatus)
  status?: ApprovalStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  fromBranchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  toBranchId?: string;
}

export class CashTransferDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'CT-000056' }) number!: string;
  @ApiProperty({ example: '2026-12-07' }) date!: string;
  @ApiProperty({ enum: ApprovalStatus, enumName: 'ApprovalStatus' })
  status!: ApprovalStatus;
  @ApiProperty({ type: BranchRefDto }) fromBranch!: BranchRefDto;
  @ApiProperty({ type: BranchRefDto }) toBranch!: BranchRefDto;
  @ApiProperty({ type: PaymentMethodRefDto })
  fromPaymentMethod!: PaymentMethodRefDto;
  @ApiProperty({ type: PaymentMethodRefDto })
  toPaymentMethod!: PaymentMethodRefDto;
  @ApiProperty({ example: '14500.00' }) amount!: string;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({
    type: EntryRefDto,
    nullable: true,
    description: "The sending branch's entry, once approved",
  })
  fromEntry!: EntryRefDto | null;
  @ApiProperty({
    type: EntryRefDto,
    nullable: true,
    description: "The receiving branch's entry, once approved",
  })
  toEntry!: EntryRefDto | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  approvedBy!: UserRefDto | null;
  @ApiProperty({ type: Date, nullable: true }) approvedAt!: Date | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  cancelledBy!: UserRefDto | null;
  @ApiProperty({ type: Date, nullable: true }) cancelledAt!: Date | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class CashTransferListDto implements PaginatedResult<CashTransferDto> {
  @ApiProperty({ type: [CashTransferDto] }) items!: CashTransferDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
