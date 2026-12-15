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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { BypassTransform } from '../../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';
import {
  PermissionsByInput,
  RequirePermissions,
} from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import { DocumentJobsService } from '../../documents/document-jobs.service.js';
import {
  CreateAdvanceDto,
  CreatePaymentDto,
  PaymentDetailDto,
  PaymentListDto,
  PaymentListQueryDto,
  VoidPaymentDto,
} from '../dto/payment.dto.js';
import { PaymentsService } from '../services/payments.service.js';

const ID_PARAM = { name: 'id', description: 'Payment ID' };
const NOT_FOUND = { description: 'Not found, or not in your branches.' };
const BAD_INPUT = {
  description:
    'Amount not above 0, a date in the future, a contact that is not a customer (IN) or supplier (OUT), a payment method not used in the branch, or allocations that do not fit the due documents.',
};

@ApiTags('Accounting: payments')
@ApiBearerAuth()
@Controller()
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly documents: DocumentJobsService,
  ) {}

  @Get('payments')
  @RequirePermissions('payments:read')
  @ApiOperation({
    summary: 'List payments and advances',
    description:
      'Laravel payments and payment-history: the selected branch (else every branch you work in), newest first. Search matches the number, the note, the contact and the number of a document it settled. Each row lists its allocations.',
  })
  @ApiOkResponse({ type: PaymentListDto })
  @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: PaymentListQueryDto,
  ) {
    return this.payments.list(scope, query);
  }

  @Get('payments/:id')
  @RequirePermissions('payments:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'One payment with the documents it paid' })
  @ApiOkResponse({ type: PaymentDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.payments.findById(scope, id);
  }

  @Post('payments')
  @IdempotentRoute({ required: true })
  @PermissionsByInput('payments:receive', 'payments:send')
  @ApiOperation({
    summary: 'Collect from a customer or pay a supplier',
    description:
      "In the selected branch. The contact's unused advance and the new money pay their due documents oldest first (or the allocations sent), the advance first; what is left becomes an advance. Numbered CLT- (IN) or SLT- (OUT), or ADV- / SADV- when none of the new money paid a document. Needs payments:receive for IN, payments:send for OUT.",
  })
  @ApiCreatedResponse({ type: PaymentDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiForbiddenResponse({
    description: 'Missing payments:receive (IN) or payments:send (OUT).',
  })
  @ApiNotFoundResponse({ description: 'Contact not found.' })
  create(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreatePaymentDto,
  ) {
    return this.payments.create(user, scope, dto);
  }

  @Post('advances')
  @IdempotentRoute({ required: true })
  @PermissionsByInput('payments:receive', 'payments:send')
  @ApiOperation({
    summary: 'Record an advance',
    description:
      'Laravel advance-credit/store: money from a customer (RECEIVABLE) or to a supplier (PAYABLE) kept as their advance in the selected branch; their next payment uses it first. Without a payment method no money moves now (an advance brought in from before). Needs payments:receive or payments:send.',
  })
  @ApiCreatedResponse({ type: PaymentDetailDto })
  @ApiBadRequestResponse(BAD_INPUT)
  @ApiForbiddenResponse({
    description:
      'Missing payments:receive (RECEIVABLE) or payments:send (PAYABLE).',
  })
  @ApiNotFoundResponse({ description: 'Contact not found.' })
  createAdvance(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateAdvanceDto,
  ) {
    return this.payments.createAdvance(user, scope, dto);
  }

  @Post('payments/:id/void')
  @HttpCode(200)
  @RequirePermissions('payments:void')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Void a payment',
    description:
      'Laravel payment-history delete, without deleting: a reversing entry takes the money back out, the advance it used is given back, and what it paid is due again.',
  })
  @ApiOkResponse({ type: PaymentDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    description:
      'Already voided, or the advance it left was used by later payments (void those first).',
  })
  void(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VoidPaymentDto,
  ) {
    return this.payments.void(user, scope, id, dto);
  }

  @Get('payments/:id/voucher')
  @BypassTransform()
  @RequirePermissions('payments:read')
  @ApiParam(ID_PARAM)
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary: 'Print the voucher',
    description:
      'Credit voucher for money received, debit voucher for money paid (Laravel credit-vouchers, debit-vouchers), as a PDF.',
  })
  @ApiOkResponse({ description: 'The PDF, as an attachment.' })
  @ApiNotFoundResponse(NOT_FOUND)
  voucher(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.documents.renderNow(user, scope, 'payments.voucher', 'pdf', {
      paymentId: id,
    });
  }
}
