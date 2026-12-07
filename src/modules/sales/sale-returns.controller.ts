import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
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
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { BypassTransform } from '../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { DocumentJobsService } from '../documents/document-jobs.service.js';
import {
  PaySaleDto,
  SaleTransactionListDto,
  SaleTransactionQueryDto,
} from './dto/sale.dto.js';
import {
  CreateSaleReturnDto,
  DeductSaleReturnDto,
  SaleReturnDetailDto,
  SaleReturnListDto,
  SaleReturnQueryDto,
  UpdateSaleReturnDto,
} from './dto/sale-return.dto.js';
import { SaleReturnsService } from './services/sale-returns.service.js';

const NOT_FOUND = { description: 'Not found, or not in your branches.' };
const BAD_INPUT = {
  description:
    'A sale line not in this branch, goods of two customers, more money than was paid, or a date in the future or before the sale.',
};
const GONE = {
  description:
    'Goods already returned or sold again, a total below what is settled, or someone else just changed it.',
};

@ApiTags('Sale returns')
@ApiBearerAuth()
@Controller('sale-returns')
export class SaleReturnsController {
  constructor(
    private readonly returns: SaleReturnsService,
    private readonly documents: DocumentJobsService,
  ) {}

  @Get()
  @RequirePermissions('sale_returns:read')
  @ApiOperation({
    summary: 'List sale returns',
    description:
      'The selected branch (else every branch you work in), newest first, with totals. Search matches return and sale number, customer, note and serial number.',
  })
  @ApiOkResponse({ type: SaleReturnListDto })
  @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: SaleReturnQueryDto,
  ) {
    return this.returns.list(scope, query);
  }

  @Get('transactions')
  @RequirePermissions('sale_returns:read')
  @ApiOperation({
    summary: 'Refunds and deductions',
    description: 'Laravel sale-return-transactions.',
  })
  @ApiOkResponse({ type: SaleTransactionListDto })
  transactions(
    @CurrentBranch() scope: BranchScope,
    @Query() query: SaleTransactionQueryDto,
  ) {
    return this.returns.transactions(scope, query);
  }

  @Get(':id')
  @RequirePermissions('sale_returns:read')
  @ApiOperation({
    summary: 'One return with its items, refunds and deductions',
  })
  @ApiOkResponse({ type: SaleReturnDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.returns.findById(scope, id);
  }

  @Post()
  @RequirePermissions('sale_returns:write')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Take goods back from a customer',
    description:
      'Sold by the selected branch, all to one customer. Good units go back into stock, faulty ones do not. The customer is credited the total until it is refunded or deducted, which can be done here too.',
  })
  @ApiCreatedResponse({ type: SaleReturnDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiConflictResponse(GONE)
  create(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateSaleReturnDto,
  ) {
    return this.returns.create(user, scope, dto);
  }

  @Put(':id')
  @RequirePermissions('sale_returns:write')
  @ApiOperation({
    summary: 'Edit the return',
    description:
      'Send all of it; what is left out is cleared (the date stays). The customer stays the same.',
  })
  @ApiOkResponse({ type: SaleReturnDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(GONE)
  update(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSaleReturnDto,
  ) {
    return this.returns.update(user, scope, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('sale_returns:delete')
  @ApiOperation({
    summary: 'Delete the return',
    description:
      "The goods are the customer's again and its journal entry is reversed on its own date.",
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    description:
      'It has refunds or deductions (void them first), or goods that are no longer in stock here.',
  })
  remove(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.returns.remove(user, scope, id);
  }

  @Post(':id/payments')
  @RequirePermissions('sale_returns:read', 'payments:send')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Refund the customer',
    description: 'Up to what is due, not dated before the return.',
  })
  @ApiCreatedResponse({ type: SaleReturnDetailDto })
  @ApiBadRequestResponse({ description: 'More than is due, or a bad date.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Already settled.' })
  refund(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PaySaleDto,
  ) {
    return this.returns.refund(user, scope, id, dto);
  }

  @Post(':id/deductions')
  @RequirePermissions('sale_returns:write')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Take it off what the customer owes',
    description:
      "Settles the return against the customer's due sales in the same branch (the returned sales first, then the oldest), or one of them. No money moves.",
  })
  @ApiCreatedResponse({ type: SaleReturnDetailDto })
  @ApiBadRequestResponse({ description: 'More than is due or owed.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Already settled, or nothing is owed.' })
  deduct(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeductSaleReturnDto,
  ) {
    return this.returns.deduct(user, scope, id, dto);
  }

  @Post(':id/payments/:paymentId/void')
  @HttpCode(200)
  @RequirePermissions('sale_returns:read', 'payments:void')
  @ApiOperation({
    summary: 'Void a refund or deduction',
    description: 'The return is due again, and so is a deducted sale.',
  })
  @ApiOkResponse({ type: SaleReturnDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Already voided.' })
  voidPayment(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.returns.voidSettlement(user, scope, id, paymentId);
  }

  @Get(':id/invoice')
  @BypassTransform()
  @RequirePermissions('sale_returns:export')
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'Print the return invoice' })
  @ApiOkResponse({ description: 'The PDF, as an attachment.' })
  @ApiNotFoundResponse(NOT_FOUND)
  invoice(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.documents.renderNow(
      user,
      scope,
      'sale-returns.invoice',
      'pdf',
      { returnId: id },
    );
  }
}
