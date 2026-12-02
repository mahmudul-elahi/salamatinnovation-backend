import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import { EmployeeDto, MakeEmployeeDto } from '../dto/employee.dto.js';
import { EmployeesService } from '../services/employees.service.js';

/** Turns an existing account into an employee (Laravel make-employee). */
@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
export class UserEmployeeController {
  constructor(private readonly employees: EmployeesService) {}

  @Post(':id/employee')
  @RequirePermissions('employees:write')
  @ApiOperation({
    summary: 'Make an account an employee',
    description:
      'Gives an account without an employee profile (a director who works in the business, or an account added through POST /users) its HR profile. The account keeps its name, email, role and branches; its job history starts on the joining date. Salary needs salaries:write. Not for your own account.',
  })
  @ApiParam({ name: 'id', description: 'Account (user) ID' })
  @ApiCreatedResponse({ type: EmployeeDto })
  @ApiNotFoundResponse({ description: 'No such account in your branches.' })
  @ApiConflictResponse({ description: 'The account is already an employee.' })
  @ApiForbiddenResponse({
    description:
      'Your own account, an account above you, or a salary without salaries:write.',
  })
  makeEmployee(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MakeEmployeeDto,
  ) {
    return this.employees.makeEmployee(actor, scope, id, dto);
  }
}
