import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import {
  AdjustmentDetailDto,
  AdjustmentListDto,
  AdjustmentListQueryDto,
  CreateAdjustmentDto,
} from '../dto/adjustment.dto.js';
import { AdjustmentsService } from '../services/adjustments.service.js';

const ID_PARAM = { name: 'id', description: 'Stock adjustment ID' };
const NOT_FOUND = { description: 'Not found, or not in your branches.' };
const NOT_DRAFT = { description: 'The adjustment is not a draft any more.' };

@ApiTags('Inventory: stock adjustments')
@ApiBearerAuth()
@Controller('stock-adjustments')
export class AdjustmentsController {
  constructor(private readonly adjustments: AdjustmentsService) {}

  @Get()
  @RequirePermissions('stock_adjustments:read')
  @ApiOperation({
    summary: 'List stock adjustments',
    description:
      'Damage (type=DAMAGE, Laravel damage-products), loss, found goods, count corrections and opening stock of the selected branch (else every branch you work in), newest first. Search matches the number, the note and serial numbers.',
  })
  @ApiOkResponse({ type: AdjustmentListDto })
  @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: AdjustmentListQueryDto,
  ) {
    return this.adjustments.list(scope, query);
  }

  @Get(':id')
  @RequirePermissions('stock_adjustments:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'One stock adjustment with its lines',
    description: 'Unit costs need inventory:costs.',
  })
  @ApiOkResponse({ type: AdjustmentDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.adjustments.findById(user, scope, id);
  }

  @Post()
  @RequirePermissions('stock_adjustments:write')
  @IdempotentRoute()
  @ApiOperation({
    summary: 'Draft a stock adjustment',
    description:
      'At the selected branch (or branchId). Units going out are picked from stock (serialUnitId or serial); units coming in are named by serial number with their variant, or given by quantity. Checked against the stock now, and again on approval. Numbered DMG-000001… for damage, ADJ-000001… for the rest.',
  })
  @ApiCreatedResponse({ type: AdjustmentDetailDto })
  @ApiBadRequestResponse({
    description:
      'A unit not in stock (or already in stock, coming in), more than the branch holds, a line listed twice, or a line that does not fit the type.',
  })
  @ApiForbiddenResponse({ description: 'You do not work in the branch.' })
  create(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateAdjustmentDto,
  ) {
    return this.adjustments.create(user, scope, dto);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions('stock_adjustments:approve')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Approve: change the stock',
    description:
      'Takes the units out or brings them in at once. Damaged units become DAMAGED, lost ones LOST; units coming in are IN_STOCK at the branch.',
  })
  @ApiOkResponse({ type: AdjustmentDetailDto })
  @ApiBadRequestResponse(NOT_DRAFT)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    description:
      'A unit is no longer where the adjustment expects it, or the branch holds fewer than it takes out; the message names the serial number or SKU.',
  })
  approve(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.adjustments.approve(user, scope, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('stock_adjustments:cancel')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Cancel a draft' })
  @ApiOkResponse({ type: AdjustmentDetailDto })
  @ApiBadRequestResponse(NOT_DRAFT)
  @ApiNotFoundResponse(NOT_FOUND)
  cancel(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.adjustments.cancel(user, scope, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('stock_adjustments:delete')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Delete a draft' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiBadRequestResponse(NOT_DRAFT)
  @ApiNotFoundResponse(NOT_FOUND)
  async remove(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.adjustments.remove(scope, id);
  }
}
