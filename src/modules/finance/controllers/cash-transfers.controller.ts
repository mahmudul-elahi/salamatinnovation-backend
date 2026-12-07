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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import {
  CashTransferDto,
  CashTransferListDto,
  CashTransferQueryDto,
  CreateCashTransferDto,
} from '../dto/cash-transfer.dto.js';
import { CashTransfersService } from '../services/cash-transfers.service.js';

const NOT_FOUND = {
  description: 'Not found, or not from or to your branches.',
};
const NOT_DRAFT = { description: 'The transfer is not a draft any more.' };

@ApiTags('Finance: cash transfers')
@ApiBearerAuth()
@Controller('cash-transfers')
export class CashTransfersController {
  constructor(private readonly transfers: CashTransfersService) {}

  @Get()
  @RequirePermissions('cash_transfers:read')
  @ApiOperation({
    summary: 'List cash transfers',
    description:
      'From or to the selected branch (else every branch you work in), newest first. Search matches number and note.',
  })
  @ApiOkResponse({ type: CashTransferListDto })
  @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: CashTransferQueryDto,
  ) {
    return this.transfers.list(scope, query);
  }

  @Get(':id')
  @RequirePermissions('cash_transfers:read')
  @ApiOperation({ summary: 'One cash transfer' })
  @ApiOkResponse({ type: CashTransferDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.transfers.findById(scope, id);
  }

  @Post()
  @RequirePermissions('cash_transfers:write')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Draft a cash transfer',
    description: 'Nothing is posted until it is approved. Numbered CT-000001…',
  })
  @ApiCreatedResponse({ type: CashTransferDto })
  @ApiBadRequestResponse({
    description:
      'The same branch at both ends, an inactive branch, or a payment method not used there (or none given and no single cash method).',
  })
  @ApiForbiddenResponse({
    description: 'You do not work in the sending branch.',
  })
  create(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateCashTransferDto,
  ) {
    return this.transfers.create(user, scope, dto);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions('cash_transfers:approve')
  @ApiOperation({
    summary: 'Approve: move the money',
    description: 'Posts one entry in each branch, on the transfer’s date.',
  })
  @ApiOkResponse({ type: CashTransferDto })
  @ApiBadRequestResponse(NOT_DRAFT)
  @ApiNotFoundResponse(NOT_FOUND)
  approve(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.transfers.approve(user, scope, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('cash_transfers:cancel')
  @ApiOperation({ summary: 'Cancel a draft' })
  @ApiOkResponse({ type: CashTransferDto })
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
  @RequirePermissions('cash_transfers:delete')
  @ApiOperation({ summary: 'Delete a draft' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiBadRequestResponse(NOT_DRAFT)
  @ApiNotFoundResponse(NOT_FOUND)
  remove(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.transfers.remove(scope, id);
  }
}
