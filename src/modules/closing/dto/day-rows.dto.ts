import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';

export const DAY_REPORTS = [
  'profit-loss',
  'balance-sheet',
  'stock',
  'closing-balance',
] as const;
export type DayReport = (typeof DAY_REPORTS)[number];

const SORT_FIELDS = [
  'number',
  'party',
  'createdBy',
  'paymentMethod',
  'total',
  'status',
] as const;

export class DayRowsQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    description:
      'Default the selected branch (X-Branch-Id), else every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ enum: SORT_FIELDS })
  @IsOptional()
  @IsIn(SORT_FIELDS)
  declare sortBy?: (typeof SORT_FIELDS)[number];
}

const amount = (description: string) =>
  ({ type: String, nullable: true, example: '1500.00', description }) as const;
const only = (report: DayReport, description: string) =>
  ({
    type: String,
    nullable: true,
    description: `${report} only: ${description}`,
  }) as const;

/** null wherever a column means nothing for the report. */
export class DayRowDto {
  @ApiProperty({
    description:
      'The invoice, account, stock movement or payment method the row is about',
  })
  id!: string;
  @ApiProperty({ example: '2026-12-08' }) date!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Invoice, document or account number',
  })
  number!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'profit-loss: the customer. balance-sheet: the account. stock: the product. closing-balance: the payment method',
  })
  party!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The seller, else who made it',
  })
  createdBy!: string | null;
  @ApiProperty({ type: String, nullable: true })
  paymentMethod!: string | null;
  @ApiProperty(
    amount(
      'profit-loss: the profit. balance-sheet: the balance. stock: the cost of the goods, below 0 when they left (null without inventory:costs). closing-balance: the closing balance',
    ),
  )
  total!: string | null;
  @ApiProperty(amount('Always null: these rows are not paid'))
  paidAmount!: string | null;
  @ApiProperty(amount('Always null')) dueAmount!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'profit-loss: the payment status. balance-sheet: ASSET, LIABILITY or EQUITY. stock: why it moved (StockReason). closing-balance: the kind of payment method',
  })
  status!: string | null;
  @ApiProperty(only('profit-loss', 'what the goods were sold for'))
  sale!: string | null;
  @ApiProperty(only('profit-loss', 'what they cost')) cost!: string | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'profit-loss and stock: units, below 0 when they left',
  })
  quantity!: number | null;
  @ApiProperty(only('closing-balance', 'the balance before the day'))
  opening!: string | null;
  @ApiProperty(only('closing-balance', 'money in')) moneyIn!: string | null;
  @ApiProperty(only('closing-balance', 'money out')) moneyOut!: string | null;
}

export class DayRowTotalsDto {
  @ApiProperty(
    amount(
      'The totals added up. balance-sheet: assets less liabilities and equity, 0.00 when the books balance',
    ),
  )
  total!: string | null;
  @ApiProperty(only('balance-sheet', 'the assets')) assets!: string | null;
  @ApiProperty(only('balance-sheet', 'the liabilities')) liabilities!:
    string | null;
  @ApiProperty(only('balance-sheet', 'the equity, profit to date included'))
  equity!: string | null;
}

export class DayRowsDto {
  @ApiProperty({ type: [DayRowDto] }) items!: DayRowDto[];
  @ApiProperty({
    type: DayRowTotalsDto,
    description: 'Over every matching row, not only this page',
  })
  totals!: DayRowTotalsDto;
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
