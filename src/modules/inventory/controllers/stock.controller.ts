import { Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import {
  MovementListDto,
  MovementListQueryDto,
  StockCalculationListDto,
  StockCalculationQueryDto,
  StockCheckDto,
  StockListDto,
  StockListQueryDto,
  StockSummaryDto,
  StockSummaryQueryDto,
} from '../dto/stock.dto.js';
import { StockService } from '../services/stock.service.js';

const NOT_YOUR_BRANCH = {
  description: 'branchId is a branch you do not work in.',
};

@ApiTags('Inventory: stock')
@ApiBearerAuth()
@Controller('stock')
export class StockController {
  constructor(private readonly stock: StockService) {}

  @Get()
  @RequirePermissions('inventory:read')
  @ApiOperation({
    summary: 'Stock counts per branch and variant',
    description:
      'Laravel purchase-stocks. By product name unless sortBy says otherwise; costs need inventory:costs.',
  })
  @ApiOkResponse({ type: StockListDto })
  @ApiForbiddenResponse(NOT_YOUR_BRANCH)
  list(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Query() query: StockListQueryDto,
  ) {
    return this.stock.list(user, scope, query);
  }

  @Get('summary')
  @RequirePermissions('inventory:read')
  @ApiOperation({
    summary: 'Stock totals per branch',
    description:
      'Variants and units in stock, their cost (inventory:costs) and MRP value.',
  })
  @ApiOkResponse({ type: [StockSummaryDto] })
  @ApiForbiddenResponse(NOT_YOUR_BRANCH)
  summary(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Query() query: StockSummaryQueryDto,
  ) {
    return this.stock.summary(user, scope, query.branchId);
  }

  @Get('calculation')
  @RequirePermissions('inventory:read')
  @ApiOperation({
    summary: 'How each count came about in a period',
    description:
      'Laravel product-stock-calculations: per variant, the count before `from`, units moved by each reason, and the count at `to`. Search matches product name and SKU.',
  })
  @ApiOkResponse({ type: StockCalculationListDto })
  @ApiForbiddenResponse(NOT_YOUR_BRANCH)
  calculation(
    @CurrentBranch() scope: BranchScope,
    @Query() query: StockCalculationQueryDto,
  ) {
    return this.stock.calculation(scope, query);
  }

  @Get('movements')
  @RequirePermissions('inventory:read')
  @ApiOperation({
    summary: 'Stock movements',
    description:
      'Every change of a count, newest first (sortOrder=asc for oldest first), with its document.',
  })
  @ApiOkResponse({ type: MovementListDto })
  @ApiForbiddenResponse(NOT_YOUR_BRANCH)
  movements(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Query() query: MovementListQueryDto,
  ) {
    return this.stock.movements(user, scope, query);
  }

  @Post('verify')
  @HttpCode(200)
  @RequirePermissions('inventory:admin')
  @ApiOperation({
    summary: 'Check the counts against their history',
    description:
      'Laravel stock:recalculate, as a check: every count and value is the sum of its movements, and every serial product counts its units in stock. ok is true when nothing differs; nothing is changed.',
  })
  @ApiOkResponse({ type: StockCheckDto })
  verify() {
    return this.stock.verify();
  }
}
