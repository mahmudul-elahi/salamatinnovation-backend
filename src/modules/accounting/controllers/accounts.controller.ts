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
  AccountListDto,
  AccountListQueryDto,
  AccountStatementDto,
  CreateJournalDto,
  JournalEntryDetailDto,
  JournalListDto,
  JournalListQueryDto,
  ReverseJournalDto,
  StatementQueryDto,
} from '../dto/account.dto.js';
import { AccountsService } from '../services/accounts.service.js';
import { JournalService } from '../services/journal.service.js';

const ENTRY_PARAM = { name: 'id', description: 'Journal entry ID' };

@ApiTags('Accounting: accounts and journal')
@ApiBearerAuth()
@Controller()
export class AccountsController {
  constructor(
    private readonly accounts: AccountsService,
    private readonly journal: JournalService,
  ) {}

  @Get('accounts')
  @RequirePermissions('accounting:read')
  @ApiOperation({
    summary: 'Chart of accounts with balances (trial balance)',
    description:
      'Every account by code with its debits, credits and balance (groups include their accounts) in the selected branch (else every branch you work in), up to asOf. totals.debit always equals totals.credit.',
  })
  @ApiOkResponse({ type: AccountListDto })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: AccountListQueryDto,
  ) {
    return this.accounts.list(scope, query);
  }

  @Get('accounts/:id/statement')
  @RequirePermissions('accounting:read')
  @ApiParam({ name: 'id', description: 'Account ID' })
  @ApiOperation({
    summary: 'Statement of one account',
    description:
      'Its lines (and its accounts’ for a group), oldest first, with opening, running and closing balance on its normal side.',
  })
  @ApiOkResponse({ type: AccountStatementDto })
  @ApiNotFoundResponse({ description: 'Account not found.' })
  statement(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: StatementQueryDto,
  ) {
    return this.accounts.statement(scope, id, query);
  }

  @Get('journal')
  @RequirePermissions('accounting:read')
  @ApiOperation({
    summary: 'Journal entries',
    description:
      'Every entry (payments, voids, manual entries…), newest first. Search matches the number, reference and memo.',
  })
  @ApiOkResponse({ type: JournalListDto })
  listJournal(
    @CurrentBranch() scope: BranchScope,
    @Query() query: JournalListQueryDto,
  ) {
    return this.journal.list(scope, query);
  }

  @Get('journal/:id')
  @RequirePermissions('accounting:read')
  @ApiParam(ENTRY_PARAM)
  @ApiOperation({ summary: 'One journal entry with its lines' })
  @ApiOkResponse({ type: JournalEntryDetailDto })
  @ApiNotFoundResponse({ description: 'Not found, or not in your branches.' })
  getEntry(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.journal.findById(scope, id);
  }

  @Post('journal')
  @IdempotentRoute()
  @RequirePermissions('accounting:write')
  @ApiOperation({
    summary: 'Post a manual journal entry',
    description:
      'In the selected branch: opening dues or balances, corrections, bank charges. Debits must equal credits; receivables, payables and the advance accounts need the contact. Numbered JV-000123.',
  })
  @ApiCreatedResponse({ type: JournalEntryDetailDto })
  @ApiBadRequestResponse({
    description:
      'Unbalanced, a line with both or neither side, a group or closed account, a contact missing or not allowed, or a date in the future.',
  })
  createEntry(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateJournalDto,
  ) {
    return this.journal.create(user, scope, dto);
  }

  @Post('journal/:id/reverse')
  @HttpCode(200)
  @RequirePermissions('accounting:write')
  @ApiParam(ENTRY_PARAM)
  @ApiOperation({
    summary: 'Reverse a manual entry',
    description:
      'Posts the entry that swaps its debits and credits; returns that reversal. Entries from payments are undone by voiding the payment.',
  })
  @ApiOkResponse({ type: JournalEntryDetailDto })
  @ApiBadRequestResponse({ description: 'Not a manual entry.' })
  @ApiConflictResponse({ description: 'Already reversed, or a reversal.' })
  @ApiNotFoundResponse({ description: 'Not found, or not in your branches.' })
  reverse(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReverseJournalDto,
  ) {
    return this.journal.reverse(user, scope, id, dto);
  }
}
