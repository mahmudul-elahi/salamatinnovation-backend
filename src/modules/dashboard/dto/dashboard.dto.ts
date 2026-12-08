import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { IsDay } from '../../accounting/dto/common.dto.js';
import { RangeName } from '../date-range.js';

export class RangeQueryDto {
  @ApiPropertyOptional({
    enum: RangeName,
    enumName: 'DashboardRange',
    description:
      'A named period, unless from or to is sent. Weeks start on Monday.',
  })
  @IsOptional()
  @IsEnum(RangeName)
  range?: RangeName;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDay('from')
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDay('to')
  to?: string;

  @ApiPropertyOptional({
    description:
      'One branch; default the selected one (X-Branch-Id), else every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class TopQueryDto extends RangeQueryDto {
  @ApiPropertyOptional({ default: 5, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 5;
}

export class PeriodDto {
  @ApiProperty({ type: String, nullable: true, example: '2026-12-01' })
  from!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '2026-12-31' })
  to!: string | null;
}

export class DocumentTotalDto {
  @ApiProperty() count!: number;
  @ApiProperty({ example: '125000.00' }) total!: string;
}

export class StatisticsDto extends PeriodDto {
  @ApiProperty({ type: DocumentTotalDto }) sales!: DocumentTotalDto;
  @ApiProperty({ type: DocumentTotalDto }) purchases!: DocumentTotalDto;
  @ApiProperty({ type: DocumentTotalDto }) saleReturns!: DocumentTotalDto;
  @ApiProperty({ type: DocumentTotalDto }) purchaseReturns!: DocumentTotalDto;
  @ApiProperty({ description: 'Customers who bought' }) customers!: number;
  @ApiProperty({ description: 'Suppliers bought from' }) suppliers!: number;
}

class ChartDto extends PeriodDto {
  @ApiProperty({ enum: ['day', 'month', 'year'] })
  unit!: 'day' | 'month' | 'year';
}

export class TradePointDto {
  @ApiProperty({
    example: '2026-12-08',
    description: 'A day, month (2026-12) or year; none is left out',
  })
  period!: string;
  @ApiProperty() sales!: string;
  @ApiProperty() purchases!: string;
  @ApiProperty() saleReturns!: string;
  @ApiProperty() purchaseReturns!: string;
}

export class TradeChartDto extends ChartDto {
  @ApiProperty({ type: [TradePointDto] }) items!: TradePointDto[];
}

export class PaymentPointDto {
  @ApiProperty({ example: '2026-12-08' }) period!: string;
  @ApiProperty({ description: 'From customers, and refunds from suppliers' })
  received!: string;
  @ApiProperty({ description: 'To suppliers, and refunds to customers' })
  sent!: string;
}

export class PaymentChartDto extends ChartDto {
  @ApiProperty({ type: [PaymentPointDto] }) items!: PaymentPointDto[];
  @ApiProperty() received!: string;
  @ApiProperty() sent!: string;
}

export class TopProductDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() quantity!: number;
  @ApiProperty({ description: 'After line discounts' }) total!: string;
}

export class TopProductsDto extends PeriodDto {
  @ApiProperty({ type: [TopProductDto] }) items!: TopProductDto[];
}

export class TopCustomerDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() phone!: string;
  @ApiProperty() sales!: number;
  @ApiProperty() total!: string;
}

export class TopCustomersDto extends PeriodDto {
  @ApiProperty({ type: [TopCustomerDto] }) items!: TopCustomerDto[];
}

export class TradingResultDto extends PeriodDto {
  @ApiProperty() sales!: string;
  @ApiProperty() purchaseReturns!: string;
  @ApiProperty() purchases!: string;
  @ApiProperty() saleReturns!: string;
  @ApiProperty() expenses!: string;
  @ApiProperty({
    description:
      '(sales + purchaseReturns) - (purchases + saleReturns + expenses)',
  })
  result!: string;
  @ApiProperty({ enum: ['profit', 'loss'] }) status!: 'profit' | 'loss';
}

export class AccountTotalDto {
  @ApiProperty() accountId!: string;
  @ApiProperty({ example: '5900-0001' }) code!: string;
  @ApiProperty({ example: 'Shop rent' }) name!: string;
  @ApiProperty() total!: string;
}

export class IncomeStatementDto extends PeriodDto {
  @ApiProperty() sales!: string;
  @ApiProperty() saleReturns!: string;
  @ApiProperty() netSales!: string;
  @ApiProperty() costOfGoods!: string;
  @ApiProperty() grossProfit!: string;
  @ApiProperty({ type: [AccountTotalDto] }) otherIncome!: AccountTotalDto[];
  @ApiProperty() totalOtherIncome!: string;
  @ApiProperty({ type: [AccountTotalDto] }) expenses!: AccountTotalDto[];
  @ApiProperty() totalExpenses!: string;
  @ApiProperty() netProfit!: string;
}
