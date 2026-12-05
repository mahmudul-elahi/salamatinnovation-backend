import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ApprovalStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { UserRefDto } from './common.dto.js';

/** Lines on one transfer or adjustment. */
export const MAX_DOCUMENT_ITEMS = 500;
/** Units on one line given by quantity. */
export const MAX_LINE_QUANTITY = 100_000;

export const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Trimmed text; blank becomes null. */
export const toNote = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return text === '' ? null : text;
};

/** Fields every stock document's create body has. */
export class StockDocumentInputDto {
  @ApiPropertyOptional({
    example: '2026-12-05',
    description:
      'YYYY-MM-DD, default today (company time zone); not in the future',
  })
  @IsOptional()
  @Matches(DAY, { message: 'date must be YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'date must be a real date' })
  date?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 1000 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

/** Filters every stock document list has. */
export class StockDocumentListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: ApprovalStatus, enumName: 'ApprovalStatus' })
  @IsOptional()
  @IsEnum(ApprovalStatus)
  status?: ApprovalStatus;

  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'Dated on or after (YYYY-MM-DD)',
  })
  @IsOptional()
  @Matches(DAY, { message: 'dateFrom must be YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'dateFrom must be a real date' })
  dateFrom?: string;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Dated on or before (YYYY-MM-DD)',
  })
  @IsOptional()
  @Matches(DAY, { message: 'dateTo must be YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'dateTo must be a real date' })
  dateTo?: string;

  @ApiPropertyOptional({ description: 'Documents with this variant' })
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @ApiPropertyOptional({ description: 'Documents with this unit' })
  @IsOptional()
  @IsUUID()
  serialUnitId?: string;
}

/** Who did what to a stock document, and when. */
export class StockDocumentDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'ST-000012' })
  number!: string;

  @ApiProperty({ example: '2026-12-05' })
  date!: string;

  @ApiProperty({ enum: ApprovalStatus, enumName: 'ApprovalStatus' })
  status!: ApprovalStatus;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ description: 'Lines on it' })
  itemCount!: number;

  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;

  @ApiProperty({ type: UserRefDto, nullable: true })
  approvedBy!: UserRefDto | null;

  @ApiProperty({ type: Date, nullable: true })
  approvedAt!: Date | null;

  @ApiProperty({ type: UserRefDto, nullable: true })
  cancelledBy!: UserRefDto | null;

  @ApiProperty({ type: Date, nullable: true })
  cancelledAt!: Date | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}
