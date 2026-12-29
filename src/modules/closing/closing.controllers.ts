import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseFilePipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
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
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { BypassTransform } from '../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { DocumentJobsService } from '../documents/document-jobs.service.js';
import { BankRecordsService } from './bank-records.service.js';
import { DayClosingsService } from './day-closings.service.js';
import {
  BankRecordDto,
  BankRecordListDto,
  BankRecordQueryDto,
  BankStatementDto,
  BankStatementUploadDto,
  CreateBankRecordDto,
  ReconcileDto,
  ReconciledDto,
  UpdateBankRecordDto,
} from './dto/bank-record.dto.js';
import {
  DayBranchQueryDto,
  DayClosingListDto,
  DayClosingQueryDto,
  DayDto,
  SubmitDayDto,
} from './dto/day-closing.dto.js';
import {
  DAY_REPORTS,
  type DayReport,
  DayRowsDto,
  DayRowsQueryDto,
} from './dto/day-rows.dto.js';
import { DayRowsService } from './day-rows.service.js';

const MAX_STATEMENT_BYTES = 5 * 1024 * 1024;

const DATE = { name: 'date', example: '2026-12-08' };

@ApiTags('Closing: days')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'A branch you do not work in.' })
@Controller('day-closings')
export class DayClosingsController {
  constructor(
    private readonly closings: DayClosingsService,
    private readonly documents: DocumentJobsService,
    private readonly rows: DayRowsService,
  ) {}

  @Get()
  @RequirePermissions('closing:read')
  @ApiOperation({ summary: 'Days that were counted, newest first' })
  @ApiOkResponse({ type: DayClosingListDto })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: DayClosingQueryDto,
  ) {
    return this.closings.list(scope, query);
  }

  @Get(':date')
  @RequirePermissions('closing:read')
  @ApiParam(DATE)
  @ApiOperation({
    summary: "A branch's day: balances, money in and out, documents, count",
    description:
      'Without a branch (no branchId and no X-Branch-Id), the branches you work in added up, to read only.',
  })
  @ApiOkResponse({ type: DayDto })
  async get(
    @CurrentBranch() scope: BranchScope,
    @Param('date') day: string,
    @Query() query: DayBranchQueryDto,
  ) {
    const { branchIds, date } = await this.closings.readTarget(
      scope,
      query.branchId,
      day,
    );
    return this.closings.read(branchIds, date);
  }

  @Get(':date/rows/:report')
  @RequirePermissions('closing:read')
  @ApiParam(DATE)
  @ApiParam({ name: 'report', enum: DAY_REPORTS, enumName: 'DayReport' })
  @ApiOperation({
    summary: 'A report tab of the day, in the row shape of the other tabs',
    description:
      'profit-loss (needs profit:read): the invoices of the day with their profit. balance-sheet (accounting:read): what each account holds at the end of the day. stock (inventory:read): the stock movements of the day. closing-balance: what each payment method held before, took in, paid out and holds. A column that means nothing for a report is null. Search matches number, party and createdBy.',
  })
  @ApiOkResponse({ type: DayRowsDto })
  dayRows(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('date') day: string,
    @Param('report', new ParseEnumPipe(DAY_REPORTS))
    report: DayReport,
    @Query() query: DayRowsQueryDto,
  ): Promise<DayRowsDto> {
    return this.rows.page(user, scope, day, report, query);
  }

  @Get(':date/z-report')
  @BypassTransform()
  @RequirePermissions('closing:export')
  @ApiParam(DATE)
  @ApiProduces('application/pdf')
  @ApiOperation({ summary: 'Print the closing report' })
  @ApiOkResponse({ description: 'The PDF, as an attachment.' })
  zReport(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('date') date: string,
    @Query() query: DayBranchQueryDto,
  ) {
    return this.documents.renderNow(
      user,
      scope,
      'day-closings.z-report',
      'pdf',
      { date, branchId: query.branchId },
    );
  }

  @Put(':date')
  @RequirePermissions('closing:write')
  @ApiParam(DATE)
  @ApiOperation({
    summary: 'Submit the count',
    description: 'Can be sent again until the day is locked.',
  })
  @ApiOkResponse({ type: DayDto })
  @ApiBadRequestResponse({
    description:
      'A cash method is not counted, or the notes do not add up to the cash.',
  })
  @ApiConflictResponse({ description: 'The day is locked.' })
  async submit(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('date') day: string,
    @Query() query: DayBranchQueryDto,
    @Body() dto: SubmitDayDto,
  ) {
    const { branchId, date } = await this.closings.target(
      scope,
      query.branchId,
      day,
    );
    return this.closings.submit(user, branchId, date, dto);
  }

  @Post(':date/lock')
  @HttpCode(200)
  @RequirePermissions('closing:approve')
  @ApiParam(DATE)
  @ApiOperation({
    summary: 'Approve and lock the day',
    description:
      'Nothing dated on or before it can be posted, changed or deleted in the branch after that.',
  })
  @ApiOkResponse({ type: DayDto })
  @ApiConflictResponse({
    description: 'Not submitted, already locked, or money moved since.',
  })
  async lock(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('date') day: string,
    @Query() query: DayBranchQueryDto,
  ) {
    const { branchId, date } = await this.closings.target(
      scope,
      query.branchId,
      day,
    );
    return this.closings.lock(user, branchId, date);
  }

  @Post(':date/reopen')
  @HttpCode(200)
  @RequirePermissions('closing:reopen')
  @ApiParam(DATE)
  @ApiOperation({ summary: 'Reopen the last locked day' })
  @ApiOkResponse({ type: DayDto })
  @ApiConflictResponse({ description: 'Not locked, or a later day is.' })
  async reopen(
    @CurrentBranch() scope: BranchScope,
    @Param('date') day: string,
    @Query() query: DayBranchQueryDto,
  ) {
    const { branchId, date } = await this.closings.target(
      scope,
      query.branchId,
      day,
    );
    return this.closings.reopen(branchId, date);
  }
}

const NOT_FOUND = { description: 'Not found, or not in your branches.' };
const CLOSED = { description: 'The record is reconciled, or its day locked.' };

@ApiTags('Closing: bank records')
@ApiBearerAuth()
@Controller('bank-records')
export class BankRecordsController {
  constructor(private readonly records: BankRecordsService) {}

  @Get()
  @RequirePermissions('bank_records:read')
  @ApiOperation({
    summary: 'List bank deposits, withdrawals and transfers',
    description: 'Search matches reference and note.',
  })
  @ApiOkResponse({ type: BankRecordListDto })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: BankRecordQueryDto,
  ) {
    return this.records.list(scope, query);
  }

  @Get(':id')
  @RequirePermissions('bank_records:read')
  @ApiOperation({ summary: 'One bank record' })
  @ApiOkResponse({ type: BankRecordDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.records.findById(scope, id);
  }

  @Post()
  @RequirePermissions('bank_records:write')
  @IdempotentRoute({ required: true })
  @ApiOperation({
    summary: 'Record money taken to the bank, out of it or between accounts',
    description: 'Moves the money in the books at once.',
  })
  @ApiCreatedResponse({ type: BankRecordDto })
  @ApiBadRequestResponse({
    description: 'A payment method is not a bank account or not used here.',
  })
  create(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateBankRecordDto,
  ) {
    return this.records.create(user, scope, dto);
  }

  @Post('reconcile')
  @HttpCode(200)
  @RequirePermissions('bank_records:reconcile')
  @ApiOperation({
    summary: 'Mark records as found on the bank statement, or undo it',
  })
  @ApiOkResponse({ type: ReconciledDto })
  @ApiNotFoundResponse(NOT_FOUND)
  reconcile(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: ReconcileDto,
  ) {
    return this.records.reconcile(user, scope, dto);
  }

  @Post('statement')
  @HttpCode(200)
  @RequirePermissions('bank_records:read')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_STATEMENT_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'bankMethodId'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description: 'CSV or XLSX, up to 5 MB',
        },
        bankMethodId: {
          type: 'string',
          format: 'uuid',
          description: 'The bank account: a BANK payment method',
        },
      },
    },
  })
  @ApiOperation({
    summary: "Compare a bank's statement file with the books",
    description:
      'Reads the first sheet: a heading row with a date column, and an amount or a debit and a credit column, anywhere near the top; dates are day first. Each line is MATCHED (the same amount within 3 days), MISMATCH (another amount, but the same number or the only move of that day in that direction) or MISSING (not in the books). Changes nothing: mark the matched records with POST /bank-records/reconcile.',
  })
  @ApiOkResponse({ type: BankStatementDto })
  @ApiBadRequestResponse({
    description: 'Not a CSV or XLSX, or not a bank account.',
  })
  @ApiNotFoundResponse({ description: 'No such bank account here.' })
  @ApiPayloadTooLargeResponse({ description: 'The file is over 5 MB.' })
  @ApiUnprocessableEntityResponse({
    description: 'MISSING_COLUMNS or NO_LINES.',
  })
  statement(
    @CurrentBranch() scope: BranchScope,
    @UploadedFile(new ParseFilePipe()) file: FileToUpload,
    @Body() dto: BankStatementUploadDto,
  ): Promise<BankStatementDto> {
    return this.records.statement(scope, dto.bankMethodId, file.buffer);
  }

  @Patch(':id')
  @RequirePermissions('bank_records:write')
  @ApiOperation({ summary: 'Change a pending record' })
  @ApiOkResponse({ type: BankRecordDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CLOSED)
  update(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBankRecordDto,
  ) {
    return this.records.update(user, scope, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('bank_records:delete')
  @ApiOperation({ summary: 'Delete a pending record' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(CLOSED)
  remove(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.records.remove(user, scope, id);
  }
}
