import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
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
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import { DocumentJobsService } from '../../documents/document-jobs.service.js';
import { PeriodQueryDto } from '../dto/common.dto.js';
import {
  ContactLedgerDownloadQueryDto,
  ContactLedgerDto,
  DueListDto,
  DueListQueryDto,
  LedgerContactListDto,
  LedgerListQueryDto,
  TransactionListDto,
  TransactionListQueryDto,
} from '../dto/ledger.dto.js';
import { LedgersService } from '../services/ledgers.service.js';

const CONTACT_PARAM = { name: 'id', description: 'Contact ID' };
const FORBIDDEN = { description: 'A branch you do not work in.' };

@ApiTags('Accounting: ledgers')
@ApiBearerAuth()
@Controller()
export class LedgersController {
  constructor(
    private readonly ledgers: LedgersService,
    private readonly documents: DocumentJobsService,
  ) {}

  @Get('ledgers')
  @RequirePermissions('ledgers:read')
  @ApiOperation({
    summary: 'Contacts with their balance',
    description:
      'Laravel pos/ledgers: every contact (newest first) with the debits, credits and balance of their ledger in the selected branch (else every branch you work in). balanceSide=debit lists those who owe us, credit those we owe.',
  })
  @ApiOkResponse({ type: LedgerContactListDto })
  @ApiForbiddenResponse(FORBIDDEN)
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: LedgerListQueryDto,
  ) {
    return this.ledgers.contacts(scope, query);
  }

  @Get('contacts/:id/ledger')
  @RequirePermissions('ledgers:read')
  @ApiParam(CONTACT_PARAM)
  @ApiOperation({
    summary: "A customer's or supplier's ledger",
    description:
      'Laravel customer- and supplier-ledger-reports: the opening balance before `from`, each entry (oldest first) as a debit (they owe more) or credit (they owe less) with the running balance, totals, the closing balance, and where it sits (receivable, payable, advances).',
  })
  @ApiOkResponse({ type: ContactLedgerDto })
  @ApiNotFoundResponse({ description: 'Contact not found.' })
  @ApiForbiddenResponse(FORBIDDEN)
  ledger(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PeriodQueryDto,
  ) {
    return this.ledgers.contactLedger(scope, id, query);
  }

  @Get('contacts/:id/ledger/download')
  @BypassTransform()
  @RequirePermissions('ledgers:export')
  @ApiParam(CONTACT_PARAM)
  @ApiProduces(
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  )
  @ApiOperation({
    summary: 'Download the ledger',
    description:
      'Laravel customer- and supplier-ledger-reports-download, as PDF or Excel. For very long ledgers, request the ledgers.contact document (POST /documents) instead.',
  })
  @ApiOkResponse({ description: 'The file, as an attachment.' })
  @ApiNotFoundResponse({ description: 'Contact not found.' })
  download(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ContactLedgerDownloadQueryDto,
  ) {
    return this.documents.renderNow(
      user,
      scope,
      'ledgers.contact',
      query.format,
      {
        contactId: id,
        from: query.from,
        to: query.to,
        branchId: query.branchId,
      },
    );
  }

  @Get('receivables')
  @RequirePermissions('ledgers:read')
  @ApiOperation({
    summary: 'Who owes us',
    description:
      'Laravel pos/receivables: customers with something due, largest first, with their unused advance and how old what they owe is (0-30, 31-60, 61-90, over 90 days).',
  })
  @ApiOkResponse({ type: DueListDto })
  @ApiForbiddenResponse(FORBIDDEN)
  receivables(
    @CurrentBranch() scope: BranchScope,
    @Query() query: DueListQueryDto,
  ) {
    return this.ledgers.dues(scope, 'RECEIVABLE', query);
  }

  @Get('payables')
  @RequirePermissions('ledgers:read')
  @ApiOperation({
    summary: 'Whom we owe',
    description:
      'Laravel pos/payables: suppliers we owe, largest first, with what we paid them ahead and the ageing of what we owe.',
  })
  @ApiOkResponse({ type: DueListDto })
  @ApiForbiddenResponse(FORBIDDEN)
  payables(
    @CurrentBranch() scope: BranchScope,
    @Query() query: DueListQueryDto,
  ) {
    return this.ledgers.dues(scope, 'PAYABLE', query);
  }

  @Get('transactions')
  @RequirePermissions('ledgers:read')
  @ApiOperation({
    summary: 'Money in and out by payment method',
    description:
      "Laravel pos/transactions: every movement through the payment methods (a director's own methods included), newest first by default, with totals and, unless filtered by direction, type, contact or search, the opening, running and closing balance.",
  })
  @ApiOkResponse({ type: TransactionListDto })
  @ApiForbiddenResponse(FORBIDDEN)
  transactions(
    @CurrentBranch() scope: BranchScope,
    @Query() query: TransactionListQueryDto,
  ) {
    return this.ledgers.transactions(scope, query);
  }
}
