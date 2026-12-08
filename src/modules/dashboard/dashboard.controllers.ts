import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { DashboardService } from './dashboard.service.js';
import {
  IncomeStatementDto,
  PaymentChartDto,
  RangeQueryDto,
  StatisticsDto,
  TopCustomersDto,
  TopProductsDto,
  TopQueryDto,
  TradeChartDto,
  TradingResultDto,
} from './dto/dashboard.dto.js';

@ApiTags('Dashboard')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'A branch you do not work in.' })
@RequirePermissions('dashboard:read')
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('statistics')
  @ApiOperation({ summary: 'Totals and counts (default all time)' })
  @ApiOkResponse({ type: StatisticsDto })
  statistics(
    @CurrentBranch() scope: BranchScope,
    @Query() query: RangeQueryDto,
  ) {
    return this.dashboard.statistics(scope, query);
  }

  @Get('trade')
  @ApiOperation({
    summary: 'Sales, purchases and returns over time (default this month)',
  })
  @ApiOkResponse({ type: TradeChartDto })
  trade(@CurrentBranch() scope: BranchScope, @Query() query: RangeQueryDto) {
    return this.dashboard.trade(scope, query);
  }

  @Get('payments')
  @ApiOperation({
    summary: 'Money received and sent over time (default this month)',
  })
  @ApiOkResponse({ type: PaymentChartDto })
  payments(@CurrentBranch() scope: BranchScope, @Query() query: RangeQueryDto) {
    return this.dashboard.payments(scope, query);
  }

  @Get('top-products')
  @ApiOperation({ summary: 'Most sold products (default this year)' })
  @ApiOkResponse({ type: TopProductsDto })
  topProducts(
    @CurrentBranch() scope: BranchScope,
    @Query() query: TopQueryDto,
  ) {
    return this.dashboard.topProducts(scope, query);
  }

  @Get('top-customers')
  @ApiOperation({ summary: 'Customers with most sales (default this month)' })
  @ApiOkResponse({ type: TopCustomersDto })
  topCustomers(
    @CurrentBranch() scope: BranchScope,
    @Query() query: TopQueryDto,
  ) {
    return this.dashboard.topCustomers(scope, query);
  }
}

@ApiTags('Profit')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'A branch you do not work in.' })
@RequirePermissions('profit:read')
@Controller('profit')
export class ProfitController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('trading-result')
  @ApiOperation({
    summary: 'Trading result (default this month)',
    description:
      "The old POS's profit figure. It counts everything bought, sold or not; the income statement is the real profit.",
  })
  @ApiOkResponse({ type: TradingResultDto })
  tradingResult(
    @CurrentBranch() scope: BranchScope,
    @Query() query: RangeQueryDto,
  ) {
    return this.dashboard.tradingResult(scope, query);
  }

  @Get('income-statement')
  @ApiOperation({
    summary: 'Income statement from the journal (default this month)',
  })
  @ApiOkResponse({ type: IncomeStatementDto })
  incomeStatement(
    @CurrentBranch() scope: BranchScope,
    @Query() query: RangeQueryDto,
  ) {
    return this.dashboard.incomeStatement(scope, query);
  }
}
