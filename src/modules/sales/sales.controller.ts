import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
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
  ChangeSellerDto,
  CreateSaleDto,
  PaySaleDto,
  SaleDetailDto,
  SaleInvoiceQueryDto,
  SaleListDto,
  SaleQueryDto,
  SaleQuoteDto,
  SaleTransactionListDto,
  SaleTransactionQueryDto,
  UpdateSaleDeliveryDto,
  UpdateSaleDto,
} from './dto/sale.dto.js';
import { SalesService } from './services/sales.service.js';

const NOT_FOUND = { description: 'Not found, or not in your branches.' };
const BAD_INPUT = {
  description:
    'A serial missing or listed twice, no price, a discount above its line, a care plan not offered with the product, payments above the total, a date in the future, or not a customer.',
};

@ApiTags('Sales')
@ApiBearerAuth()
@Controller('sales')
export class SalesController {
  constructor(
    private readonly sales: SalesService,
    private readonly documents: DocumentJobsService,
  ) {}

  @Get()
  @RequirePermissions('sales:read')
  @ApiOperation({
    summary: 'List sales',
    description:
      'The selected branch (else every branch you work in), newest first, with totals. Search matches number, customer name and phone, note and serial number.',
  })
  @ApiOkResponse({ type: SaleListDto })
  @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
  list(@CurrentBranch() scope: BranchScope, @Query() query: SaleQueryDto) {
    return this.sales.list(scope, query);
  }

  @Get('transactions')
  @RequirePermissions('sales:read')
  @ApiOperation({
    summary: 'Money received for sales',
    description:
      'Every payment put towards a sale (Laravel sale-transactions). Money paid out for trade-ins is under purchase transactions.',
  })
  @ApiOkResponse({ type: SaleTransactionListDto })
  transactions(
    @CurrentBranch() scope: BranchScope,
    @Query() query: SaleTransactionQueryDto,
  ) {
    return this.sales.transactions(scope, query);
  }

  @Post('quote')
  @HttpCode(200)
  @RequirePermissions('sales:write')
  @ApiOperation({
    summary: 'Work out a sale without saving it',
    description: 'Prices, care charges and totals as the sale would have them.',
  })
  @ApiOkResponse({ type: SaleQuoteDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiConflictResponse({ description: 'A serial that cannot be sold here.' })
  quote(@CurrentBranch() scope: BranchScope, @Body() dto: UpdateSaleDto) {
    return this.sales.quote(scope, dto);
  }

  @Get(':id')
  @RequirePermissions('sales:read')
  @ApiOperation({ summary: 'One sale with its items and payments' })
  @ApiOkResponse({ type: SaleDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.sales.findById(user, scope, id);
  }

  @Post()
  @RequirePermissions('sales:write')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Sell',
    description:
      "From the selected branch's stock. What is not paid here is due. Trade-ins go into stock and are deducted; when they are worth more, the total is below 0 and payments go to the customer.",
  })
  @ApiCreatedResponse({ type: SaleDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiForbiddenResponse({
    description: 'Payments without payments:receive (or payments:send).',
  })
  @ApiConflictResponse({
    description:
      "Not enough stock, a serial that cannot be sold here, or above the customer's credit limit.",
  })
  create(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateSaleDto,
  ) {
    return this.sales.create(user, scope, dto);
  }

  @Put(':id')
  @RequirePermissions('sales:write')
  @ApiOperation({
    summary: 'Edit the sale',
    description:
      'Send all of it; what is left out is cleared (date and seller stay). Only lines whose goods change move stock.',
  })
  @ApiOkResponse({ type: SaleDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    description:
      'Goods on a changed line were returned; the total no longer covers the payments; the customer changes while it has payments; above the credit limit; or someone else just changed it.',
  })
  update(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSaleDto,
  ) {
    return this.sales.update(user, scope, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('sales:delete')
  @ApiOperation({
    summary: 'Delete the sale',
    description:
      'Its goods come back into stock, trade-ins leave it, and its journal entries are reversed on its own date.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    description:
      'It has payments (void them first), goods were returned, or a trade-in is no longer in stock.',
  })
  remove(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.sales.remove(user, scope, id);
  }

  @Patch(':id')
  @RequirePermissions('sales:write')
  @ApiOperation({
    summary: 'Change the delivery details only',
    description:
      'recipientName, recipientPhone and address. A field left out is kept; null clears it. Lines, totals, payments and the books stay as they are.',
  })
  @ApiOkResponse({ type: SaleDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiNotFoundResponse(NOT_FOUND)
  changeDelivery(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSaleDeliveryDto,
  ) {
    return this.sales.changeDelivery(user, scope, id, dto);
  }

  @Patch(':id/seller')
  @RequirePermissions('sales:write')
  @ApiOperation({ summary: 'Change who sold it' })
  @ApiOkResponse({ type: SaleDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  changeSeller(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ChangeSellerDto,
  ) {
    return this.sales.changeSeller(user, scope, id, dto.sellerId ?? null);
  }

  @Post(':id/payments')
  @RequirePermissions('sales:read')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Take money for the sale',
    description:
      'Up to what is due, not dated before it; needs payments:receive. When the total is below 0 it pays the customer, with payments:send. POST /payments/:id/void takes one back.',
  })
  @ApiCreatedResponse({ type: SaleDetailDto })
  @ApiBadRequestResponse({ description: 'More than is due, or a bad date.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Already paid.' })
  pay(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PaySaleDto,
  ) {
    return this.sales.pay(user, scope, id, dto);
  }

  @Get(':id/invoice')
  @BypassTransform()
  @RequirePermissions('sales:export')
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'Print the invoice, as A4 or a till receipt' })
  @ApiOkResponse({ description: 'The PDF, as an attachment.' })
  @ApiNotFoundResponse(NOT_FOUND)
  invoice(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() { size }: SaleInvoiceQueryDto,
  ) {
    return this.documents.renderNow(user, scope, 'sales.invoice', 'pdf', {
      saleId: id,
      size,
    });
  }
}
