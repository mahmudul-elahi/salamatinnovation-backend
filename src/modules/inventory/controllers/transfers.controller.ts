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
  ApproveTransferDto,
  CreateTransferDto,
  TransferDetailDto,
  TransferListDto,
  TransferListQueryDto,
} from '../dto/transfer.dto.js';
import { TransfersService } from '../services/transfers.service.js';

const ID_PARAM = { name: 'id', description: 'Stock transfer ID' };
const NOT_FOUND = {
  description: 'Not found, or not from or to your branches.',
};
const NOT_DRAFT = { description: 'The transfer is not a draft any more.' };

@ApiTags('Inventory: stock transfers')
@ApiBearerAuth()
@Controller('stock-transfers')
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Get()
  @RequirePermissions('stock_transfers:read')
  @ApiOperation({
    summary: 'List stock transfers',
    description:
      'Transfers from or to the selected branch (else every branch you work in), newest first. Search matches the number, the note and serial numbers.',
  })
  @ApiOkResponse({ type: TransferListDto })
  @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: TransferListQueryDto,
  ) {
    return this.transfers.list(scope, query);
  }

  @Get(':id')
  @RequirePermissions('stock_transfers:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'One stock transfer with its lines' })
  @ApiOkResponse({ type: TransferDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.transfers.findById(scope, id);
  }

  @Post()
  @RequirePermissions('stock_transfers:write')
  @IdempotentRoute()
  @ApiOperation({
    summary: 'Draft a stock transfer',
    description:
      'From the selected branch (or fromBranchId) to any active branch. Lines are units of serial products or quantities of others; each is checked against the stock now, and again on approval. Numbered ST-000001…',
  })
  @ApiCreatedResponse({ type: TransferDetailDto })
  @ApiBadRequestResponse({
    description:
      'A unit not in stock at the sending branch, more than the branch holds, a line listed twice, or the same branch at both ends.',
  })
  @ApiForbiddenResponse({
    description: 'You do not work in the sending branch.',
  })
  create(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateTransferDto,
  ) {
    return this.transfers.create(user, scope, dto);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions('stock_transfers:approve')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Approve: move the stock',
    description:
      'Moves every unit and count to the receiving branch at once, at their cost, and records who handed the goods over and who received them.',
  })
  @ApiOkResponse({ type: TransferDetailDto })
  @ApiBadRequestResponse(NOT_DRAFT)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    description:
      'A unit is no longer in stock at the sending branch, or the branch holds fewer than the transfer moves; the message names the serial number or SKU.',
  })
  approve(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApproveTransferDto,
  ) {
    return this.transfers.approve(user, scope, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('stock_transfers:cancel')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Cancel a draft' })
  @ApiOkResponse({ type: TransferDetailDto })
  @ApiBadRequestResponse(NOT_DRAFT)
  @ApiNotFoundResponse(NOT_FOUND)
  cancel(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.transfers.cancel(user, scope, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('stock_transfers:delete')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Delete a draft' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiBadRequestResponse(NOT_DRAFT)
  @ApiNotFoundResponse(NOT_FOUND)
  async remove(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.transfers.remove(scope, id);
  }
}
