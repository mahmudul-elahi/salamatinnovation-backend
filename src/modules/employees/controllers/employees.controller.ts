import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import {
  BRANCH_HEADER,
  type BranchScope,
} from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import {
  CreateEmployeeDto,
  EmployeeDto,
  EmployeeListDto,
  EmployeeListQueryDto,
  UpdateEmployeeDto,
} from '../dto/employee.dto.js';
import { EmployeesService } from '../services/employees.service.js';
import {
  AuditHistoryQueryDto,
  AuditLogListDto,
} from '../../audit/dto/audit-log.dto.js';

const SCOPE_NOTE =
  'You only see and manage employees in your branches, and only those whose permissions you also have.';

@ApiTags('Employees')
@ApiBearerAuth()
@Controller('employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  @RequirePermissions('employees:read')
  @ApiOperation({
    summary: 'List employees',
    description: `${SCOPE_NOTE} Send ${BRANCH_HEADER} to list one branch only. Search matches name, email, phone and employee code. Salaries are null without salaries:read.`,
  })
  @ApiHeader({ name: BRANCH_HEADER, required: false })
  @ApiOkResponse({ type: EmployeeListDto })
  list(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Query() query: EmployeeListQueryDto,
  ) {
    return this.employees.list(actor, scope, query);
  }

  @Get('me')
  @ApiOperation({
    summary: 'Your own employee record',
    description:
      'Needs no permission; includes your own salary. 404 for the super admin, who is not an employee.',
  })
  @ApiOkResponse({ type: EmployeeDto })
  @ApiNotFoundResponse({ description: 'You have no employee profile.' })
  me(@CurrentUser() actor: RequestUser) {
    return this.employees.findOwn(actor);
  }

  @Get(':id')
  @RequirePermissions('employees:read')
  @ApiOperation({ summary: 'Get one employee' })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiOkResponse({ type: EmployeeDto })
  @ApiNotFoundResponse({
    description: 'No employee with this ID in your branches.',
  })
  get(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.employees.findById(actor, scope, id);
  }

  @Get(':id/history')
  @RequirePermissions('employees:read')
  @ApiOperation({
    summary: 'Change history of an employee',
    description:
      'Who created, changed, deleted or restored them and when, with old and new values, newest first. Includes deleted employees. Salary changes need salaries:read.',
  })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiOkResponse({ type: AuditLogListDto })
  @ApiNotFoundResponse({
    description: 'No employee with this ID in your branches.',
  })
  history(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: AuditHistoryQueryDto,
  ) {
    return this.employees.history(actor, scope, id, query.page, query.limit);
  }

  @Post()
  @RequirePermissions('employees:write')
  @ApiOperation({
    summary: 'Add an employee',
    description: `Creates their sign-in account and emails them a link to set their password (valid 7 days). ${SCOPE_NOTE}`,
  })
  @ApiCreatedResponse({ type: EmployeeDto })
  @ApiBadRequestResponse({
    description: 'Unknown role, branch, department or designation.',
  })
  @ApiForbiddenResponse({
    description: 'A role or branch beyond your own access.',
  })
  @ApiConflictResponse({ description: 'The email is already used.' })
  create(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateEmployeeDto,
  ) {
    return this.employees.create(actor, scope, dto);
  }

  @Patch(':id')
  @RequirePermissions('employees:write')
  @ApiOperation({
    summary: 'Edit an employee',
    description: `Send only the fields to change. Role and branch changes apply on their next request. Salary needs salaries:write. On your own record only name, email, phone and gender can change. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiOkResponse({ type: EmployeeDto })
  @ApiNotFoundResponse({
    description: 'No employee with this ID in your branches.',
  })
  update(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeeDto,
  ) {
    return this.employees.update(actor, scope, id, dto);
  }

  @Post(':id/invite')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('employees:write')
  @ApiOperation({
    summary: 'Email a new set-password link',
    description: `For when the first link expired or the account was created inactive. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiAcceptedResponse({ description: 'The email is queued.' })
  @ApiBadRequestResponse({ description: 'The account is inactive.' })
  async resendInvite(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.employees.resendInvite(actor, scope, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('employees:delete')
  @ApiOperation({
    summary: 'Delete an employee',
    description: `Signs them out everywhere and blocks sign-in at once. Their records are kept for history, and they can be restored. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({
    description: 'No employee with this ID in your branches.',
  })
  async remove(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.employees.remove(actor, scope, id);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('employees:delete')
  @ApiOperation({
    summary: 'Restore a deleted employee',
    description: `Their account becomes active again with its old password; send a new link if needed. Find deleted employees with GET /employees?deleted=true. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiOkResponse({ type: EmployeeDto })
  @ApiNotFoundResponse({
    description: 'No deleted employee with this ID in your branches.',
  })
  restore(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.employees.restore(actor, scope, id);
  }
}
