import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  type Type,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { MoneyEntryKind } from '@prisma/client';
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
  DirectorMovementListDto,
  DirectorMovementQueryDto,
} from '../dto/director.dto.js';
import {
  AttachmentDto,
  CategoryEntryQueryDto,
  CreateCategoryEntryDto,
  CreateDirectorEntryDto,
  ExpenseTransactionListDto,
  ExpenseTransactionQueryDto,
  MoneyEntryDetailDto,
  MoneyEntryListDto,
  PayMoneyEntryDto,
  UpdateCategoryEntryDto,
  UpdateDirectorEntryDto,
} from '../dto/money-entry.dto.js';
import type { CategoryKind, DirectorKind } from '../money-entry-rules.js';
import { DirectorsService } from '../services/directors.service.js';
import { MoneyEntriesService } from '../services/money-entries.service.js';

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

const NOT_FOUND = { description: 'Not found, or not in your branches.' };
const BAD_INPUT = {
  description:
    'Amount not above 0, a date in the future, a closed category, a payment method not used in the branch, a director not linked to it, or a due entry nobody can settle.',
};
const EDIT_TEXT =
  'Send only the fields to change. A change of money (amount, date, category or director, contact, payment method) reverses its journal entry and posts a new one, both on its date.';
const HAS_PAYMENTS = {
  description:
    'It was left due and has payments (void them first), or someone else just changed it.',
};

type Resource = 'expenses' | 'incomes' | 'deposits' | 'withdrawals';

/** What all four kinds share: one entry, deleting it, its attachments. */
function entryController(
  kind: MoneyEntryKind,
  resource: Resource,
  noun: string,
) {
  abstract class EntryController {
    @Inject(MoneyEntriesService) readonly entries!: MoneyEntriesService;

    @Get(':id')
    @RequirePermissions(`${resource}:read`)
    @ApiOperation({
      summary: `One ${noun} with its payments and attachments`,
    })
    @ApiOkResponse({ type: MoneyEntryDetailDto })
    @ApiNotFoundResponse(NOT_FOUND)
    get(
      @CurrentBranch() scope: BranchScope,
      @Param('id', ParseUUIDPipe) id: string,
    ) {
      return this.entries.findById(scope, kind, id);
    }

    @Delete(':id')
    @HttpCode(204)
    @RequirePermissions(`${resource}:delete`)
    @ApiOperation({
      summary: `Delete the ${noun}`,
      description:
        'Its journal entry is reversed on its own date and lists leave it out.',
    })
    @ApiNoContentResponse({ description: 'Deleted.' })
    @ApiNotFoundResponse(NOT_FOUND)
    @ApiConflictResponse(HAS_PAYMENTS)
    remove(
      @CurrentUser() user: RequestUser,
      @CurrentBranch() scope: BranchScope,
      @Param('id', ParseUUIDPipe) id: string,
    ): Promise<void> {
      return this.entries.remove(user, scope, kind, id);
    }

    @Post(':id/attachments')
    @RequirePermissions(`${resource}:write`)
    @IdempotentRoute()
    @UseInterceptors(
      FileInterceptor('file', {
        limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 },
      }),
    )
    @ApiConsumes('multipart/form-data')
    @ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        properties: {
          file: {
            type: 'string',
            format: 'binary',
            description:
              'An image, PDF, Word or Excel file, at most 20 MB; the type is read from its content.',
          },
        },
      },
    })
    @ApiOperation({ summary: 'Attach a bill, receipt or slip' })
    @ApiCreatedResponse({ type: AttachmentDto })
    @ApiBadRequestResponse({ description: 'A file type that is not accepted.' })
    @ApiPayloadTooLargeResponse({ description: 'Larger than 20 MB.' })
    addAttachment(
      @CurrentUser() user: RequestUser,
      @CurrentBranch() scope: BranchScope,
      @Param('id', ParseUUIDPipe) id: string,
      @UploadedFile(
        new ParseFilePipe({
          validators: [
            new MaxFileSizeValidator({ maxSize: MAX_ATTACHMENT_BYTES }),
          ],
        }),
      )
      file: FileToUpload,
    ) {
      return this.entries.addAttachment(user, scope, kind, id, file);
    }

    @Delete(':id/attachments/:attachmentId')
    @HttpCode(204)
    @RequirePermissions(`${resource}:write`)
    @ApiOperation({ summary: 'Remove an attachment' })
    @ApiNoContentResponse({ description: 'Removed.' })
    @ApiNotFoundResponse(NOT_FOUND)
    removeAttachment(
      @CurrentBranch() scope: BranchScope,
      @Param('id', ParseUUIDPipe) id: string,
      @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    ): Promise<void> {
      return this.entries.removeAttachment(scope, kind, id, attachmentId);
    }
  }
  return EntryController;
}

/** Expenses and other income: booked to a category, paid now or left due. */
function categoryEntryController(
  kind: CategoryKind,
  resource: 'expenses' | 'incomes',
  noun: string,
  payPermission: 'payments:send' | 'payments:receive',
) {
  abstract class CategoryEntryController extends entryController(
    kind,
    resource,
    noun,
  ) {
    @Get()
    @RequirePermissions(`${resource}:read`)
    @ApiOperation({
      summary: `List ${resource}`,
      description:
        'The selected branch (else every branch you work in), newest first, with totals. Search matches number, title, note, contact name and exact amount.',
    })
    @ApiOkResponse({ type: MoneyEntryListDto })
    @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
    list(
      @CurrentBranch() scope: BranchScope,
      @Query() query: CategoryEntryQueryDto,
    ) {
      return this.entries.list(scope, kind, query);
    }

    @Post()
    @RequirePermissions(`${resource}:write`)
    @IdempotentRoute({ required: true })
    @ApiOperation({
      summary: `Record an ${noun}`,
      description:
        'In the selected branch. With paymentMethodId it is paid now; without, it is due.',
    })
    @ApiCreatedResponse({ type: MoneyEntryDetailDto })
    @ApiBadRequestResponse(BAD_INPUT)
    create(
      @CurrentUser() user: RequestUser,
      @CurrentBranch() scope: BranchScope,
      @Body() dto: CreateCategoryEntryDto,
    ) {
      return this.entries.create(user, scope, kind, dto);
    }

    @Patch(':id')
    @RequirePermissions(`${resource}:write`)
    @ApiOperation({ summary: `Edit the ${noun}`, description: EDIT_TEXT })
    @ApiOkResponse({ type: MoneyEntryDetailDto })
    @ApiBadRequestResponse(BAD_INPUT)
    @ApiNotFoundResponse(NOT_FOUND)
    @ApiConflictResponse(HAS_PAYMENTS)
    update(
      @CurrentUser() user: RequestUser,
      @CurrentBranch() scope: BranchScope,
      @Param('id', ParseUUIDPipe) id: string,
      @Body() dto: UpdateCategoryEntryDto,
    ) {
      return this.entries.update(user, scope, kind, id, dto);
    }

    @Post(':id/payments')
    @RequirePermissions(`${resource}:read`, payPermission)
    @IdempotentRoute({ required: true })
    @ApiOperation({
      summary: `Settle a due ${noun}`,
      description:
        'Up to what is due, not dated before it. With a contact it is a payment of theirs put towards this entry (their unused advance is used first, as in POST /payments).',
    })
    @ApiCreatedResponse({ type: MoneyEntryDetailDto })
    @ApiBadRequestResponse({ description: 'More than is due, or a bad date.' })
    @ApiNotFoundResponse(NOT_FOUND)
    @ApiConflictResponse({ description: 'Already paid.' })
    pay(
      @CurrentUser() user: RequestUser,
      @CurrentBranch() scope: BranchScope,
      @Param('id', ParseUUIDPipe) id: string,
      @Body() dto: PayMoneyEntryDto,
    ) {
      return this.entries.pay(user, scope, kind, id, dto);
    }
  }
  return CategoryEntryController;
}

/** Deposits and withdrawals: between a director and the business. */
function directorEntryController(
  kind: DirectorKind,
  resource: 'deposits' | 'withdrawals',
  noun: string,
) {
  abstract class DirectorEntryController extends entryController(
    kind,
    resource,
    noun,
  ) {
    @Inject(DirectorsService) readonly directors!: DirectorsService;

    @Get()
    @RequirePermissions(`${resource}:read`)
    @ApiOperation({
      summary: `List ${resource}`,
      description: `Every ${noun} of the selected branch (else every branch you work in), newest first, automatic ones included (documentId null).`,
    })
    @ApiOkResponse({ type: DirectorMovementListDto })
    @ApiForbiddenResponse({ description: 'A branch you do not work in.' })
    list(
      @CurrentBranch() scope: BranchScope,
      @Query() query: DirectorMovementQueryDto,
    ) {
      return this.directors.movements(scope, kind, query);
    }

    @Post()
    @RequirePermissions(`${resource}:write`)
    @IdempotentRoute({ required: true })
    @ApiOperation({
      summary: `Record a ${noun}`,
      description: 'In the selected branch, of a director linked to it.',
    })
    @ApiCreatedResponse({ type: MoneyEntryDetailDto })
    @ApiBadRequestResponse(BAD_INPUT)
    create(
      @CurrentUser() user: RequestUser,
      @CurrentBranch() scope: BranchScope,
      @Body() dto: CreateDirectorEntryDto,
    ) {
      return this.entries.create(user, scope, kind, dto);
    }

    @Patch(':id')
    @RequirePermissions(`${resource}:write`)
    @ApiOperation({ summary: `Edit the ${noun}`, description: EDIT_TEXT })
    @ApiOkResponse({ type: MoneyEntryDetailDto })
    @ApiBadRequestResponse(BAD_INPUT)
    @ApiNotFoundResponse(NOT_FOUND)
    update(
      @CurrentUser() user: RequestUser,
      @CurrentBranch() scope: BranchScope,
      @Param('id', ParseUUIDPipe) id: string,
      @Body() dto: UpdateDirectorEntryDto,
    ) {
      return this.entries.update(user, scope, kind, id, dto);
    }
  }
  return DirectorEntryController;
}

@ApiTags('Finance: expenses')
@ApiBearerAuth()
@Controller('expenses')
export class ExpensesController extends categoryEntryController(
  MoneyEntryKind.EXPENSE,
  'expenses',
  'expense',
  'payments:send',
) {
  constructor(private readonly documents: DocumentJobsService) {
    super();
  }

  @Get('transactions')
  @RequirePermissions('expenses:read')
  @ApiOperation({
    summary: 'Money paid for expenses',
    description:
      'Each time an expense was paid: when recorded, later, or by a supplier payment (Laravel expense-transactions).',
  })
  @ApiOkResponse({ type: ExpenseTransactionListDto })
  transactions(
    @CurrentBranch() scope: BranchScope,
    @Query() query: ExpenseTransactionQueryDto,
  ) {
    return this.entries.expenseTransactions(scope, query);
  }

  @Get(':id/voucher')
  @BypassTransform()
  @RequirePermissions('expenses:read')
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'Print the voucher' })
  @ApiOkResponse({ description: 'The PDF, as an attachment.' })
  @ApiNotFoundResponse(NOT_FOUND)
  voucher(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.documents.renderNow(user, scope, 'expenses.voucher', 'pdf', {
      expenseId: id,
    });
  }

  @Post(':id/payments/:paymentId/void')
  @HttpCode(200)
  @RequirePermissions('expenses:read', 'payments:void')
  @ApiOperation({
    summary: 'Void a payment made here',
    description:
      'For expenses without a supplier (byContact false); the others are voided with POST /payments/:id/void.',
  })
  @ApiOkResponse({ type: MoneyEntryDetailDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Already voided.' })
  voidPayment(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('paymentId', ParseUUIDPipe) paymentId: string,
  ) {
    return this.entries.voidPayment(user, scope, id, paymentId);
  }
}

@ApiTags('Finance: other income')
@ApiBearerAuth()
@Controller('incomes')
export class IncomesController extends categoryEntryController(
  MoneyEntryKind.INCOME,
  'incomes',
  'income',
  'payments:receive',
) {}

@ApiTags('Finance: director deposits')
@ApiBearerAuth()
@Controller('deposits')
export class DepositsController extends directorEntryController(
  MoneyEntryKind.DIRECTOR_DEPOSIT,
  'deposits',
  'deposit',
) {}

@ApiTags('Finance: director withdrawals')
@ApiBearerAuth()
@Controller('withdrawals')
export class WithdrawalsController extends directorEntryController(
  MoneyEntryKind.DIRECTOR_WITHDRAWAL,
  'withdrawals',
  'withdrawal',
) {}

export const MONEY_ENTRY_CONTROLLERS: Type[] = [
  ExpensesController,
  IncomesController,
  DepositsController,
  WithdrawalsController,
];
