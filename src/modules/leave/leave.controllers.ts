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
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import { MonthQueryDto } from '../attendance/dto/attendance-report.dto.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { EmployeesService } from '../employees/services/employees.service.js';
import { billPipe, BillUpload } from '../purchases/controllers/bill-upload.js';
import { AllowancesService } from './allowances.service.js';
import {
  AdjustAllowanceDto,
  CreateLeaveRequestDto,
  CreateLeaveTypeDto,
  GrantResultDto,
  LeaveAllowancesDto,
  LeaveQueryDto,
  LeaveRequestDto,
  LeaveRequestListDto,
  LeaveSummaryDto,
  LeaveTypeDto,
  LeaveTypeListDto,
  OwnLeaveQueryDto,
  ReviewLeaveDto,
  UpdateLeaveRequestDto,
  UpdateLeaveTypeDto,
} from './dto/leave.dto.js';
import { LeaveRequestsService } from './leave-requests.service.js';
import { LeaveTypesService } from './leave-types.service.js';

const NOT_FOUND = { description: 'Not yours, nor in your branches.' };
const DECIDED = { description: 'Decided already.' };

@ApiTags('Leave')
@ApiBearerAuth()
@Controller('leave-types')
export class LeaveTypesController {
  constructor(private readonly types: LeaveTypesService) {}

  @Get()
  @ApiOperation({ summary: 'Leave types (any signed-in user)' })
  @ApiOkResponse({ type: LeaveTypeListDto })
  async list() {
    return { items: await this.types.list() };
  }

  @Post()
  @RequirePermissions('leave:manage')
  @ApiOperation({ summary: 'Add a leave type' })
  @ApiCreatedResponse({ type: LeaveTypeDto })
  @ApiConflictResponse({ description: 'The name is already used.' })
  create(@Body() dto: CreateLeaveTypeDto) {
    return this.types.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('leave:manage')
  @ApiOperation({
    summary: 'Change or disable a leave type',
    description:
      'New days count for the next grant; what was granted stays as it is.',
  })
  @ApiOkResponse({ type: LeaveTypeDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeaveTypeDto,
  ) {
    return this.types.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('leave:manage')
  @ApiOperation({ summary: 'Delete a leave type nobody asked for' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'It has requests; disable it.' })
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.types.remove(id);
  }
}

@ApiTags('Leave')
@ApiBearerAuth()
@Controller('leave')
export class LeaveController {
  constructor(private readonly allowances: AllowancesService) {}

  @Get('me/allowances')
  @ApiOperation({ summary: 'Your leave this leave year (any employee)' })
  @ApiOkResponse({ type: LeaveAllowancesDto })
  own(@CurrentUser() actor: RequestUser) {
    return this.allowances.list(actor.id);
  }

  @Post('grant')
  @HttpCode(200)
  @RequirePermissions('leave:manage')
  @ApiOperation({
    summary: 'Grant leave now',
    description:
      'Runs every night by itself. Adds what is missing for this leave year and changes nothing that was granted.',
  })
  @ApiOkResponse({ type: GrantResultDto })
  grant() {
    return this.allowances.grant();
  }
}

/** The leave tabs of an employee's page. */
@ApiTags('Leave')
@ApiBearerAuth()
@Controller('employees/:id')
@ApiNotFoundResponse(NOT_FOUND)
export class EmployeeLeaveController {
  constructor(
    private readonly allowances: AllowancesService,
    private readonly requests: LeaveRequestsService,
    private readonly employees: EmployeesService,
  ) {}

  @Get('leave-allowances')
  @RequirePermissions('leave:read')
  @ApiOperation({ summary: 'What they earned, took and have left' })
  @ApiOkResponse({ type: LeaveAllowancesDto })
  async list(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.employees.load(scope, id, 'any');
    return this.allowances.list(id);
  }

  @Put('leave-allowances/:leaveTypeId')
  @RequirePermissions('leave:read', 'leave:manage')
  @ApiOperation({
    summary: 'Add or take days by hand, for this leave year',
    description: 'Not for yourself.',
  })
  @ApiOkResponse({ type: LeaveAllowancesDto })
  adjust(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('leaveTypeId', ParseUUIDPipe) leaveTypeId: string,
    @Body() dto: AdjustAllowanceDto,
  ) {
    return this.allowances.adjust(actor, scope, id, leaveTypeId, dto);
  }

  @Get('leave-summary')
  @RequirePermissions('leave:read')
  @ApiOperation({ summary: 'Their requests that start in a month' })
  @ApiOkResponse({ type: LeaveSummaryDto })
  async summary(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: MonthQueryDto,
  ) {
    await this.employees.load(scope, id, 'any');
    return this.requests.summary(id, query.month);
  }
}

@ApiTags('Leave')
@ApiBearerAuth()
@Controller('leave-requests')
export class LeaveRequestsController {
  constructor(private readonly requests: LeaveRequestsService) {}

  @Get()
  @RequirePermissions('leave:read')
  @ApiOperation({ summary: 'Leave requests of employees, newest first' })
  @ApiOkResponse({ type: LeaveRequestListDto })
  list(@CurrentBranch() scope: BranchScope, @Query() query: LeaveQueryDto) {
    return this.requests.list(scope, query);
  }

  @Get('me')
  @ApiOperation({ summary: 'Your own requests (no permission needed)' })
  @ApiOkResponse({ type: LeaveRequestListDto })
  listOwn(@CurrentUser() actor: RequestUser, @Query() query: OwnLeaveQueryDto) {
    return this.requests.listOwn(actor, query);
  }

  @Post()
  @ApiOperation({
    summary: 'Ask for leave',
    description:
      'For yourself; for others with employeeId and leave:write. Days off and holidays in between are not counted.',
  })
  @ApiCreatedResponse({ type: LeaveRequestDto })
  @ApiBadRequestResponse({ description: 'Dates or type do not fit.' })
  @ApiConflictResponse({ description: 'Overlaps, or not enough days left.' })
  create(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateLeaveRequestDto,
  ) {
    return this.requests.create(actor, scope, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One request: your own, or with leave:read' })
  @ApiOkResponse({ type: LeaveRequestDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.requests.findById(actor, scope, id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Change a waiting request',
    description: 'Send it whole: fields left out are cleared.',
  })
  @ApiOkResponse({ type: LeaveRequestDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(DECIDED)
  update(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLeaveRequestDto,
  ) {
    return this.requests.update(actor, scope, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a waiting request' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(DECIDED)
  remove(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.requests.remove(actor, scope, id);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel your own leave, until it begins' })
  @ApiOkResponse({ type: LeaveRequestDto })
  @ApiNotFoundResponse({ description: 'Not yours.' })
  @ApiConflictResponse({ description: 'It has begun, or was decided against.' })
  cancel(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.requests.cancelOwn(actor, id);
  }

  @Patch(':id/status')
  @RequirePermissions('leave:read', 'leave:review')
  @ApiOperation({
    summary: 'Approve, reject or cancel',
    description: 'The employee is notified. Not for your own requests.',
  })
  @ApiOkResponse({ type: LeaveRequestDto })
  @ApiForbiddenResponse({ description: 'Your own, or beyond your access.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Overlaps, or not enough days left.' })
  review(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewLeaveDto,
  ) {
    return this.requests.review(actor, scope, id, dto);
  }

  @Post(':id/attachments')
  @BillUpload()
  @ApiOperation({
    summary: 'Attach an image or PDF to a waiting request (10, 5 MB each)',
  })
  @ApiCreatedResponse({ type: LeaveRequestDto })
  @ApiNotFoundResponse(NOT_FOUND)
  addAttachment(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(billPipe()) file: FileToUpload,
  ) {
    return this.requests.addAttachment(actor, scope, id, file);
  }

  @Delete(':id/attachments/:attachmentId')
  @ApiOperation({ summary: 'Remove an attachment from a waiting request' })
  @ApiOkResponse({ type: LeaveRequestDto })
  @ApiNotFoundResponse(NOT_FOUND)
  removeAttachment(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    return this.requests.removeAttachment(actor, scope, id, attachmentId);
  }
}
