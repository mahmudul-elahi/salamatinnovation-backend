import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { PurchaseKind } from '@prisma/client';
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
  CreatePurchaseDto,
  CreateUnrecordedPurchaseDto,
  PayPurchaseDto,
  PurchaseDetailDto,
  PurchaseListDto,
  PurchaseQueryDto,
  UnrecordedPurchaseQueryDto,
  PurchaseTransactionListDto,
  PurchaseTransactionQueryDto,
  UpdatePurchaseDto,
  UpdateUnrecordedPurchaseDto,
} from '../dto/purchase.dto.js';
import { PurchasesService } from '../services/purchases.service.js';
import { billPipe, BillUpload } from './bill-upload.js';

const NOT_FOUND = { description: 'Not found, or not in your branches.' };
const BAD_INPUT = {
  description:
    'A serial missing or listed twice, a discount above the subtotal, payments above the total, a date in the future, not a supplier, or a payment method not used in the branch.',
};

/** Trade-ins are listed with purchases; their sale changes them. */
const WITH_TRADE_INS: PurchaseKind[] = [
  PurchaseKind.NORMAL,
  PurchaseKind.EXCHANGE,
];

/** What supplier and unrecorded purchases share. */
function purchaseController(kind: PurchaseKind, noun: string) {
  abstract class BasePurchaseController {
    @Inject(PurchasesService) readonly purchases!: PurchasesService;
    @Inject(DocumentJobsService) readonly documents!: DocumentJobsService;

    @Delete(':id')
    @HttpCode(204)
    @RequirePermissions('purchases:delete')
    @ApiOperation({
      summary: `Delete the ${noun}`,
      description:
        'Its goods leave stock and its journal entry is reversed on its own date.',
    })
    @ApiNoContentResponse({ description: 'Deleted.' })
    @ApiNotFoundResponse(NOT_FOUND)
    @ApiConflictResponse({
      description:
        'It has supplier payments (void them first), or goods that are no longer in stock here.',
    })
    remove(
      @CurrentUser() user: RequestUser,
      @CurrentBranch() scope: BranchScope,
      @Param('id', ParseUUIDPipe) id: string,
    ): Promise<void> {
      return this.purchases.remove(user, scope, kind, id);
    }

    @Get(':id/invoice')
    @BypassTransform()
    @RequirePermissions('purchases:export')
    @ApiProduces('application/pdf')
    @ApiOperation({ summary: 'Print the invoice' })
    @ApiOkResponse({ description: 'The PDF, as an attachment.' })
    @ApiNotFoundResponse(NOT_FOUND)
    invoice(
      @CurrentUser() user: RequestUser,
      @CurrentBranch() scope: BranchScope,
      @Param('id', ParseUUIDPipe) id: string,
    ) {
      return this.documents.renderNow(user, scope, 'purchases.invoice', 'pdf', {
        purchaseId: id,
      });
    }

    @Put(':id/bill')
    @RequirePermissions('purchases:write')
    @BillUpload()
    @ApiOperation({ summary: "Attach the supplier's bill (replaces the old)" })
    @ApiOkResponse({ type: PurchaseDetailDto })
    @ApiNotFoundResponse(NOT_FOUND)
    setBill(
      @CurrentUser() user: RequestUser,
      @CurrentBranch() scope: BranchScope,
      @Param('id', ParseUUIDPipe) id: string,
      @UploadedFile(billPipe()) file: FileToUpload,
    ) {
      return this.purchases.setBill(user, scope, kind, id, file);
    }

    @Delete(':id/bill')
    @RequirePermissions('purchases:write')
    @ApiOperation({ summary: 'Remove the bill' })
    @ApiOkResponse({ type: PurchaseDetailDto })
    @ApiNotFoundResponse(NOT_FOUND)
    removeBill(
      @CurrentUser() user: RequestUser,
      @CurrentBranch() scope: BranchScope,
      @Param('id', ParseUUIDPipe) id: string,
    ) {
      return this.purchases.setBill(user, scope, kind, id, null);
    }
  }
  return BasePurchaseController;
}

@ApiTags('Purchases')
@ApiBearerAuth()
@Controller('purchases')
export class PurchasesController extends purchaseController(
  PurchaseKind.NORMAL,
  'purchase',
) {
  @Get()
  @RequirePermissions('purchases:read')
  @ApiOperation({
    summary: 'List purchases',
    description:
      'The selected branch (else every branch you work in), newest first, with totals. Search matches number, supplier, supplier invoice number, note and serial number.',
  })
  @ApiOkResponse({ type: PurchaseListDto })
  @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
  list(@CurrentBranch() scope: BranchScope, @Query() query: PurchaseQueryDto) {
    return this.purchases.list(scope, WITH_TRADE_INS, query);
  }

  @Get('transactions')
  @RequirePermissions('purchases:read')
  @ApiOperation({
    summary: 'Money paid for purchases',
    description:
      'Every payment put towards a purchase, unrecorded ones included, and returned goods deducted from one (Laravel purchase-transactions).',
  })
  @ApiOkResponse({ type: PurchaseTransactionListDto })
  transactions(
    @CurrentBranch() scope: BranchScope,
    @Query() query: PurchaseTransactionQueryDto,
  ) {
    return this.purchases.transactions(scope, query);
  }

  @Get(':id')
  @RequirePermissions('purchases:read')
  @ApiOperation({ summary: 'One purchase with its items and payments' })
  @ApiOkResponse({ type: PurchaseDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.purchases.findById(scope, WITH_TRADE_INS, id);
  }

  @Post()
  @RequirePermissions('purchases:write')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Buy goods from a supplier',
    description:
      'Into the selected branch. The goods go into stock at once, each at its price plus its share of discount, tax and shipping. What is not paid here is due.',
  })
  @ApiCreatedResponse({ type: PurchaseDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiForbiddenResponse({ description: 'Payments without payments:send.' })
  @ApiConflictResponse({
    description: 'A serial that is in stock somewhere, sold, or another item.',
  })
  create(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreatePurchaseDto,
  ) {
    return this.purchases.create(user, scope, dto);
  }

  @Put(':id')
  @RequirePermissions('purchases:write')
  @ApiOperation({
    summary: 'Edit the purchase',
    description:
      'Send all of it; what is left out is cleared (the date stays). Lines that change, or whose cost changes through discount, tax or shipping, are taken out of stock and put in again.',
  })
  @ApiOkResponse({ type: PurchaseDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    description:
      'Goods on a changed line were sold, moved or returned; the total falls below what is paid; the supplier changes while it has payments; or someone else just changed it.',
  })
  update(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePurchaseDto,
  ) {
    return this.purchases.update(user, scope, id, dto);
  }

  @Post(':id/payments')
  @RequirePermissions('purchases:read', 'payments:send')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Pay the purchase',
    description:
      'Up to what is due, not dated before it. POST /payments pays several at once, oldest first; POST /payments/:id/void takes one back.',
  })
  @ApiCreatedResponse({ type: PurchaseDetailDto })
  @ApiBadRequestResponse({ description: 'More than is due, or a bad date.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Already paid.' })
  pay(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: PayPurchaseDto,
  ) {
    return this.purchases.pay(user, scope, id, dto);
  }
}

@ApiTags('Purchases: unrecorded')
@ApiBearerAuth()
@Controller('unrecorded-purchases')
export class UnrecordedPurchasesController extends purchaseController(
  PurchaseKind.UNRECORDED,
  'unrecorded purchase',
) {
  @Get()
  @RequirePermissions('purchases:read')
  @ApiOperation({
    summary: 'List unrecorded purchases',
    description:
      'The selected branch (else every branch you work in), newest first, with totals. Search matches number, where it was bought, note and serial number.',
  })
  @ApiOkResponse({ type: PurchaseListDto })
  @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: UnrecordedPurchaseQueryDto,
  ) {
    return this.purchases.list(scope, [PurchaseKind.UNRECORDED], query);
  }

  @Get(':id')
  @RequirePermissions('purchases:read')
  @ApiOperation({ summary: 'One unrecorded purchase with its items' })
  @ApiOkResponse({ type: PurchaseDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.purchases.findById(scope, PurchaseKind.UNRECORDED, id);
  }

  @Post()
  @RequirePermissions('purchases:write', 'payments:send')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Record goods bought without an invoice',
    description:
      'Into the selected branch, paid in full at once, with no supplier account.',
  })
  @ApiCreatedResponse({ type: PurchaseDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiConflictResponse({
    description: 'A serial that is in stock somewhere, sold, or another item.',
  })
  create(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateUnrecordedPurchaseDto,
  ) {
    return this.purchases.createUnrecorded(user, scope, dto);
  }

  @Patch(':id')
  @RequirePermissions('purchases:write')
  @ApiOperation({
    summary: 'Edit the note and where it was bought',
    description: 'Goods and money stay; delete it and record it again instead.',
  })
  @ApiOkResponse({ type: PurchaseDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  update(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUnrecordedPurchaseDto,
  ) {
    return this.purchases.updateUnrecorded(scope, id, dto);
  }
}
