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
  UploadedFile,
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
import { BypassTransform } from '../../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import { DocumentJobsService } from '../../documents/document-jobs.service.js';
import {
  CreatePurchaseReturnDto,
  DeductReturnDto,
  PayPurchaseDto,
  PurchaseQueryDto,
  PurchaseReturnDetailDto,
  PurchaseReturnListDto,
  PurchaseTransactionListDto,
  PurchaseTransactionQueryDto,
  UpdatePurchaseReturnDto,
} from '../dto/purchase.dto.js';
import { PurchaseReturnsService } from '../services/purchase-returns.service.js';
import { billPipe, BillUpload } from './bill-upload.js';

const NOT_FOUND = { description: 'Not found, or not in your branches.' };
const BAD_INPUT = {
  description:
    'A purchase line not in this branch, goods of two suppliers, an unrecorded purchase, or a date in the future.',
};
const GONE = {
  description:
    'Goods not in stock here or already returned, a total below what is settled, or someone else just changed it.',
};

@ApiTags('Purchase returns')
@ApiBearerAuth()
@Controller('purchase-returns')
export class PurchaseReturnsController {
  constructor(
    private readonly returns: PurchaseReturnsService,
    private readonly documents: DocumentJobsService,
  ) {}

  @Get()
  @RequirePermissions('purchase_returns:read')
  @ApiOperation({
    summary: 'List purchase returns',
    description:
      'The selected branch (else every branch you work in), newest first, with totals. Search matches number, supplier, note and serial number.',
  })
  @ApiOkResponse({ type: PurchaseReturnListDto })
  @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
  list(@CurrentBranch() scope: BranchScope, @Query() query: PurchaseQueryDto) {
    return this.returns.list(scope, query);
  }

  @Get('transactions')
  @RequirePermissions('purchase_returns:read')
  @ApiOperation({
    summary: 'Refunds and deductions',
    description: 'Laravel purchase-return-transactions.',
  })
  @ApiOkResponse({ type: PurchaseTransactionListDto })
  transactions(
    @CurrentBranch() scope: BranchScope,
    @Query() query: PurchaseTransactionQueryDto,
  ) {
    return this.returns.transactions(scope, query);
  }

  @Get(':id')
  @RequirePermissions('purchase_returns:read')
  @ApiOperation({
    summary: 'One return with its items, refunds and deductions',
  })
  @ApiOkResponse({ type: PurchaseReturnDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.returns.findById(scope, id);
  }

  @Post()
  @RequirePermissions('purchase_returns:write')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Return goods to a supplier',
    description:
      'From the selected branch, all to one supplier. The goods leave stock and the supplier owes the total until it is refunded or deducted.',
  })
  @ApiCreatedResponse({ type: PurchaseReturnDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiConflictResponse(GONE)
  create(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreatePurchaseReturnDto,
  ) {
    return this.returns.create(user, scope, dto);
  }

  @Put(':id')
  @RequirePermissions('purchase_returns:write')
  @ApiOperation({
    summary: 'Edit the return',
    description:
      'Send all of it; what is left out is cleared (the date stays). The supplier stays the same.',
  })
  @ApiOkResponse({ type: PurchaseReturnDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(GONE)
  update(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePurchaseReturnDto,
  ) {
    return this.returns.update(user, scope, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('purchase_returns:delete')
  @ApiOperation({
    summary: 'Delete the return',
    description:
      'Its goods come back into stock and its journal entry is reversed on its own date.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    description:
      'It has refunds or deductions (void them first), or a unit was bought again since.',
  })
  remove(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.returns.remove(user, scope, id);
  }

  @Post(':id/payments')
  @RequirePermissions('purchase_returns:read', 'payments:receive')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Record money the supplier gave back',
    description: 'Up to what is due, not dated before the return.',
  })
  @ApiCreatedResponse({ type: PurchaseReturnDetailDto })
  @ApiBadRequestResponse({ description: 'More than is due, or a bad date.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Already settled.' })
  refund(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PayPurchaseDto,
  ) {
    return this.returns.refund(user, scope, id, dto);
  }

  @Post(':id/deductions')
  @RequirePermissions('purchase_returns:write')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Take it off what we owe the supplier',
    description:
      "Settles the return against the supplier's due purchases in the same branch, oldest first, or one of them. No money moves.",
  })
  @ApiCreatedResponse({ type: PurchaseReturnDetailDto })
  @ApiBadRequestResponse({ description: 'More than is due or owed.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Already settled, or nothing is owed.' })
  deduct(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DeductReturnDto,
  ) {
    return this.returns.deduct(user, scope, id, dto);
  }

  @Post(':id/payments/:paymentId/void')
  @HttpCode(200)
  @RequirePermissions('purchase_returns:read', 'payments:void')
  @ApiOperation({
    summary: 'Void a refund or deduction',
    description: 'The return is due again, and so is a deducted purchase.',
  })
  @ApiOkResponse({ type: PurchaseReturnDetailDto })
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
  @RequirePermissions('purchase_returns:export')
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
      'purchase-returns.invoice',
      'pdf',
      { returnId: id },
    );
  }

  @Put(':id/bill')
  @RequirePermissions('purchase_returns:write')
  @BillUpload()
  @ApiOperation({ summary: "Attach the supplier's paper (replaces the old)" })
  @ApiOkResponse({ type: PurchaseReturnDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  setBill(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(billPipe()) file: FileToUpload,
  ) {
    return this.returns.setBill(user, scope, id, file);
  }

  @Delete(':id/bill')
  @RequirePermissions('purchase_returns:write')
  @ApiOperation({ summary: 'Remove the attached paper' })
  @ApiOkResponse({ type: PurchaseReturnDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  removeBill(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.returns.setBill(user, scope, id, null);
  }
}
