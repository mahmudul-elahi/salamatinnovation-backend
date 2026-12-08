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
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { documentFile } from '../documents/document-jobs.service.js';
import { PayComponentsService } from './pay-components.service.js';
import {
  CreatePayComponentDto,
  CreatePayrunDto,
  OwnPayslipQueryDto,
  PayComponentDto,
  PayComponentListDto,
  PayPayslipsDto,
  PayrunDefaultsDto,
  PayrunDto,
  PayrunListDto,
  PayslipDto,
  PayslipListDto,
  PayslipQueryDto,
  PickPayslipsDto,
  SalaryPaymentListDto,
  SendResultDto,
  SetComponentValuesDto,
  SetPayslipLinesDto,
  UpdatePayComponentDto,
} from './payroll.dto.js';
import { PayrunsService } from './payruns.service.js';
import { PayslipsService } from './payslips.service.js';

const PAYRUN_NOT_FOUND = {
  description: 'No such payrun, or it has payslips outside your branches.',
};

@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('pay-components')
export class PayComponentsController {
  constructor(private readonly components: PayComponentsService) {}

  @Get()
  @RequirePermissions('payroll:read')
  @ApiOperation({ summary: 'Allowances and deductions, with their values' })
  @ApiOkResponse({ type: PayComponentListDto })
  async list() {
    return { items: await this.components.list() };
  }

  @Post()
  @RequirePermissions('payroll:settings')
  @ApiOperation({ summary: 'Add an allowance or deduction' })
  @ApiCreatedResponse({ type: PayComponentDto })
  @ApiConflictResponse({ description: 'The name is already used.' })
  create(@Body() dto: CreatePayComponentDto) {
    return this.components.create(dto);
  }

  @Put('values')
  @RequirePermissions('payroll:settings')
  @ApiOperation({ summary: 'Set the values payruns use' })
  @ApiOkResponse({ type: PayComponentListDto })
  async setValues(@Body() dto: SetComponentValuesDto) {
    return { items: await this.components.setValues(dto.values) };
  }

  @Patch(':id')
  @RequirePermissions('payroll:settings')
  @ApiOperation({ summary: 'Change or disable an allowance or deduction' })
  @ApiOkResponse({ type: PayComponentDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePayComponentDto,
  ) {
    return this.components.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('payroll:settings')
  @ApiOperation({ summary: 'Delete one; payslips keep their lines' })
  @ApiNoContentResponse()
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.components.remove(id);
  }
}

@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('payruns')
export class PayrunsController {
  constructor(private readonly payruns: PayrunsService) {}

  @Get()
  @RequirePermissions('payroll:read')
  @ApiOperation({
    summary: 'Payruns, newest first',
    description: 'Those whose payslips are all in branches you work in.',
  })
  @ApiOkResponse({ type: PayrunListDto })
  list(@CurrentBranch() scope: BranchScope, @Query() query: PaginationDto) {
    return this.payruns.list(scope, query);
  }

  @Get('defaults')
  @RequirePermissions('payroll:read')
  @ApiOperation({ summary: 'What a payrun without options would do' })
  @ApiOkResponse({ type: PayrunDefaultsDto })
  defaults(@CurrentBranch() scope: BranchScope) {
    return this.payruns.defaults(scope);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('payroll:read', 'payroll:write')
  @ApiOperation({
    summary: 'Run payroll: makes a draft',
    description:
      'For the staff of the branch in X-Branch-Id, or of every branch you work in. Employees who get no payslip are in `skipped` with the reason. Days still to come count as not worked.',
  })
  @ApiCreatedResponse({ type: PayrunDto })
  @ApiBadRequestResponse({ description: 'Nobody to pay, or a wrong period.' })
  create(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreatePayrunDto,
  ) {
    return this.payruns.create(actor, scope, dto);
  }

  @Get(':id')
  @RequirePermissions('payroll:read')
  @ApiOperation({ summary: 'One payrun' })
  @ApiOkResponse({ type: PayrunDto })
  @ApiNotFoundResponse(PAYRUN_NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.payruns.findById(scope, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions('payroll:read', 'payroll:approve')
  @ApiOperation({
    summary: 'Approve: posts the cost and shows employees their payslips',
    description:
      'Posted on the last day of the period, or today when that day is closed or still to come.',
  })
  @ApiOkResponse({ type: PayrunDto })
  @ApiNotFoundResponse(PAYRUN_NOT_FOUND)
  @ApiConflictResponse({ description: 'Already approved.' })
  approve(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.payruns.approve(actor, scope, id);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermissions('payroll:read', 'payroll:approve')
  @ApiOperation({ summary: 'Back to a draft; reverses the cost' })
  @ApiOkResponse({ type: PayrunDto })
  @ApiNotFoundResponse(PAYRUN_NOT_FOUND)
  @ApiConflictResponse({ description: 'A draft, or something is paid.' })
  reopen(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.payruns.reopen(actor, scope, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('payroll:read', 'payroll:write')
  @ApiOperation({ summary: 'Delete a draft with its payslips' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(PAYRUN_NOT_FOUND)
  @ApiConflictResponse({ description: 'It is approved.' })
  remove(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.payruns.remove(scope, id);
  }
}

@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('payslips')
export class PayslipsController {
  constructor(private readonly payslips: PayslipsService) {}

  @Get()
  @RequirePermissions('payroll:read')
  @ApiOperation({ summary: 'Payslips, latest period first' })
  @ApiOkResponse({ type: PayslipListDto })
  list(@CurrentBranch() scope: BranchScope, @Query() query: PayslipQueryDto) {
    return this.payslips.list(scope, query);
  }

  @Get('me')
  @ApiOperation({ summary: 'Your approved payslips (any employee)' })
  @ApiOkResponse({ type: PayslipListDto })
  own(@CurrentUser() actor: RequestUser, @Query() query: OwnPayslipQueryDto) {
    return this.payslips.listOwn(actor, query);
  }

  @Post('send')
  @HttpCode(200)
  @RequirePermissions('payroll:read', 'payroll:write')
  @ApiOperation({
    summary: 'Email payslips as PDF',
    description:
      'A payrun: those not sent yet. Named payslips are sent again. `sentAt` is set once the mail server took it.',
  })
  @ApiOkResponse({ type: SendResultDto })
  @ApiConflictResponse({ description: 'A draft, or all were sent.' })
  send(@CurrentBranch() scope: BranchScope, @Body() dto: PickPayslipsDto) {
    return this.payslips.send(scope, dto);
  }

  @Post('pay')
  @HttpCode(200)
  @IdempotentRoute()
  @RequirePermissions('payroll:read', 'payroll:pay')
  @ApiOperation({
    summary: 'Pay approved payslips',
    description:
      'Takes the money from the payment method: one payment per branch.',
  })
  @ApiOkResponse({ type: SalaryPaymentListDto })
  @ApiConflictResponse({ description: 'A draft, already paid, or closed day.' })
  async pay(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: PayPayslipsDto,
  ) {
    return { items: await this.payslips.pay(actor, scope, dto) };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Your own approved payslip, or with payroll:read' })
  @ApiOkResponse({ type: PayslipDto })
  @ApiNotFoundResponse({ description: 'Not yours, nor in your branches.' })
  get(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.payslips.findById(actor, scope, id);
  }

  @Get(':id/download')
  @BypassTransform()
  @ApiOperation({ summary: 'The payslip as PDF; same rules' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'The file, as an attachment.' })
  async download(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return documentFile(await this.payslips.download(actor, scope, id), 'pdf');
  }

  @Put(':id/lines')
  @RequirePermissions('payroll:read', 'payroll:write')
  @ApiOperation({ summary: 'Bonuses and deductions by hand, on a draft' })
  @ApiOkResponse({ type: PayslipDto })
  @ApiForbiddenResponse({ description: 'Your own payslip.' })
  @ApiConflictResponse({ description: 'The payrun is approved.' })
  setLines(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SetPayslipLinesDto,
  ) {
    return this.payslips.setLines(actor, scope, id, dto.lines);
  }
}

@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('salary-payments')
export class SalaryPaymentsController {
  constructor(private readonly payslips: PayslipsService) {}

  @Post(':id/void')
  @HttpCode(204)
  @RequirePermissions('payroll:read', 'payroll:pay')
  @ApiOperation({ summary: 'Take a payment back, with all its payslips' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'Already voided.' })
  voidPayment(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.payslips.voidPayment(actor, scope, id);
  }
}
