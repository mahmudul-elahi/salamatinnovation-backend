import {
  Body,
  Controller,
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
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import {
  PermissionsByInput,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import {
  CorrectPaymentDto,
  PaymentCorrectionDto,
  PaymentCorrectionListDto,
  PaymentCorrectionQueryDto,
  ReviewPaymentCorrectionDto,
} from './payment-corrections.dto.js';
import { PaymentCorrectionsService } from './payment-corrections.service.js';

const ID_PARAM = { name: 'id', description: 'Payment correction ID' };
const NOT_FOUND = { description: 'Not found, or not in your branches.' };
const NOT_YOURS = {
  description:
    'Missing payments:approve_corrections, or you asked for it yourself.',
};

@ApiTags('Accounting: payment corrections')
@ApiBearerAuth()
@Controller()
export class PaymentCorrectionsController {
  constructor(private readonly corrections: PaymentCorrectionsService) {}

  @Post('payments/:id/correct')
  @HttpCode(200)
  @IdempotentRoute()
  @PermissionsByInput('payments:receive', 'payments:send')
  @ApiParam({
    name: 'id',
    description:
      'A sale, purchase, sale return, purchase return or expense, as the daily closing lists them; or one payment or refund, for a document with several',
  })
  @ApiOperation({
    summary: 'Correct how, or how much, was paid',
    description:
      'The old payment is voided and the right one recorded; due and status follow. When the day of the payment is open, both are booked on that day at once (status APPROVED, needsApproval false). When it is locked, a reason is required and it waits (PENDING) for payments:approve_corrections; the locked day never changes. Needs payments:receive for money in (sales, purchase returns) or payments:send for money out (purchases, sale returns, expenses), and payments:void on an open day.',
  })
  @ApiOkResponse({ type: PaymentCorrectionDto })
  @ApiBadRequestResponse({
    description:
      'Nothing changes, more than what is due, a payment method not used in the branch, no reason on a locked day, or a part payment of an unrecorded purchase.',
  })
  @ApiForbiddenResponse({
    description:
      'Missing payments:receive or payments:send; or payments:void on an open day.',
  })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    description:
      'The document has several payments, or one that paid others too (use its own id); already voided; the advance it left is used; or a correction is waiting already.',
  })
  correct(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CorrectPaymentDto,
  ) {
    return this.corrections.correct(user, scope, id, dto);
  }

  @Get('payment-corrections')
  @RequirePermissions('payments:read')
  @ApiOperation({
    summary: 'Corrections of payments on locked days',
    description:
      'Newest first. Search matches the document number, the reason and who asked.',
  })
  @ApiOkResponse({ type: PaymentCorrectionListDto })
  @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: PaymentCorrectionQueryDto,
  ) {
    return this.corrections.list(scope, query);
  }

  @Get('payment-corrections/:id')
  @RequirePermissions('payments:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'One correction' })
  @ApiOkResponse({ type: PaymentCorrectionDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.corrections.findById(scope, id);
  }

  @Post('payment-corrections/:id/approve')
  @HttpCode(200)
  @IdempotentRoute()
  @RequirePermissions('payments:approve_corrections')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Approve a correction: it is booked today',
    description:
      'The locked day, its totals and its Z report stay as they are. Not possible while today itself is locked. Who asked and who approved are both notified.',
  })
  @ApiOkResponse({ type: PaymentCorrectionDto })
  @ApiForbiddenResponse(NOT_YOURS)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    description:
      'Decided already, the payment changed since it was asked for, or today is locked.',
  })
  approve(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewPaymentCorrectionDto,
  ) {
    return this.corrections.approve(user, scope, id, dto.comment ?? null);
  }

  @Post('payment-corrections/:id/reject')
  @HttpCode(200)
  @RequirePermissions('payments:approve_corrections')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Reject a correction: nothing is booked' })
  @ApiOkResponse({ type: PaymentCorrectionDto })
  @ApiForbiddenResponse(NOT_YOURS)
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Decided already.' })
  reject(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewPaymentCorrectionDto,
  ) {
    return this.corrections.reject(user, scope, id, dto.comment ?? null);
  }
}
