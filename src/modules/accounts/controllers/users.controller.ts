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
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import {
  BRANCH_HEADER,
  type BranchScope,
} from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import {
  CreateUserAccountDto,
  UpdateUserAccountDto,
  UserAccountDto,
  UserAccountListDto,
  UserListQueryDto,
} from '../dto/user-account.dto.js';
import { AccountsService } from '../services/accounts.service.js';

const SCOPE_NOTE =
  'You only see and manage accounts in your branches, and only those whose permissions you also have. The super admin is never listed.';

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  @RequirePermissions('users:read')
  @ApiOperation({
    summary: 'List sign-in accounts',
    description: `Every account: staff with an employee profile (employeeCode set), directors, and accounts without a profile. Send ${BRANCH_HEADER} to list one branch only. Search matches name, email and phone. ${SCOPE_NOTE}`,
  })
  @ApiHeader({ name: BRANCH_HEADER, required: false })
  @ApiOkResponse({ type: UserAccountListDto })
  list(@CurrentBranch() scope: BranchScope, @Query() query: UserListQueryDto) {
    return this.accounts.list(scope, query);
  }

  @Get(':id')
  @RequirePermissions('users:read')
  @ApiOperation({ summary: 'Get one account' })
  @ApiParam({ name: 'id', description: 'Account (user) ID' })
  @ApiOkResponse({ type: UserAccountDto })
  @ApiNotFoundResponse({
    description: 'No account with this ID in your branches.',
  })
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accounts.findById(scope, id);
  }

  @Post()
  @RequirePermissions('users:write')
  @IdempotentRoute()
  @ApiOperation({
    summary: 'Add an account without an employee profile',
    description: `For directors and others who sign in but are not on the HR list (staff are added with POST /employees). Emails them a link to set their password (valid 7 days). ${SCOPE_NOTE}`,
  })
  @ApiCreatedResponse({ type: UserAccountDto })
  @ApiBadRequestResponse({ description: 'Unknown role or branch.' })
  @ApiForbiddenResponse({
    description: 'A role or branch beyond your own access.',
  })
  @ApiConflictResponse({ description: 'The email is already used.' })
  create(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateUserAccountDto,
  ) {
    return this.accounts.create(actor, scope, dto);
  }

  @Patch(':id')
  @RequirePermissions('users:write')
  @ApiOperation({
    summary: 'Edit an account',
    description: `Send only the fields to change. On an account with an employee profile only title and kind change here (the rest through PATCH /employees/:id). On your own account only name, email, phone and title. Deactivating signs them out everywhere at once. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Account (user) ID' })
  @ApiOkResponse({ type: UserAccountDto })
  @ApiBadRequestResponse({
    description: 'Employee fields sent for an employee account.',
  })
  update(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserAccountDto,
  ) {
    return this.accounts.update(actor, scope, id, dto);
  }

  @Post(':id/invite')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('users:write')
  @ApiOperation({
    summary: 'Email a new set-password link',
    description: `For when the first link expired or the account was created inactive. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Account (user) ID' })
  @ApiAcceptedResponse({ description: 'The email is queued.' })
  @ApiBadRequestResponse({ description: 'The account is inactive.' })
  async resendInvite(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.accounts.resendInvite(actor, scope, id);
  }

  @Post(':id/mfa/reset')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('users:write')
  @ApiOperation({
    summary: "Reset someone's two-step sign-in",
    description: `For a lost phone and lost recovery codes: removes their authenticator app and signs them out everywhere; they are emailed, and set it up again after signing in. Works for employees too. Not for your own account. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Account (user) ID' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({
    description: 'Your own account, or one without two-step sign-in.',
  })
  async resetMfa(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.accounts.resetMfa(actor, scope, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('users:delete')
  @ApiOperation({
    summary: 'Delete an account without an employee profile',
    description: `Signs them out everywhere and blocks sign-in at once; it can be restored. Employees are deleted with DELETE /employees/:id. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Account (user) ID' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'Yourself, or an employee account.' })
  async remove(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.accounts.remove(actor, scope, id);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('users:delete')
  @ApiOperation({
    summary: 'Restore a deleted account',
    description: `It becomes active again with its old password. Find deleted accounts with GET /users?deleted=true. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Account (user) ID' })
  @ApiOkResponse({ type: UserAccountDto })
  restore(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.accounts.restore(actor, scope, id);
  }
}
