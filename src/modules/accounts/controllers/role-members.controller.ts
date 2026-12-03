import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import {
  AssignRoleMembersDto,
  AssignRoleMembersResultDto,
  UserAccountListDto,
} from '../dto/user-account.dto.js';
import { AccountsService } from '../services/accounts.service.js';

@ApiTags('Roles')
@ApiBearerAuth()
@Controller('roles')
export class RoleMembersController {
  constructor(private readonly accounts: AccountsService) {}

  @Get(':id/member-candidates')
  @RequirePermissions('users:read')
  @ApiOperation({
    summary: 'Accounts that could be given this role',
    description:
      "For the picker of POST /roles/:id/members (Laravel role-without-users): active accounts in your branches that have another role, by name; never yourself or the super admin. Search matches name, email and phone. List a role's current members with GET /users?roleId=.",
  })
  @ApiParam({ name: 'id', description: 'Role ID' })
  @ApiOkResponse({ type: UserAccountListDto })
  @ApiNotFoundResponse({ description: 'Unknown role.' })
  memberCandidates(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationDto,
  ) {
    return this.accounts.memberCandidates(actor, scope, id, query);
  }

  @Post(':id/members')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('users:write')
  @ApiOperation({
    summary: 'Give several accounts this role',
    description:
      "Replaces each account's current role with this one (every account has exactly one role). All or nothing: the accounts must be in your branches, below you, and not yourself, and you must hold every permission of the role.",
  })
  @ApiParam({ name: 'id', description: 'Role ID' })
  @ApiOkResponse({ type: AssignRoleMembersResultDto })
  @ApiNotFoundResponse({
    description: 'Unknown role, or an account not in your branches.',
  })
  @ApiForbiddenResponse({
    description: 'Yourself, an account above you, or a role above you.',
  })
  assign(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignRoleMembersDto,
  ) {
    return this.accounts.assignRole(actor, scope, id, dto.userIds);
  }
}
