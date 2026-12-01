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
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { PERMISSIONS } from '../../common/constants/permissions.constants.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import {
  CreateRoleDto,
  PermissionDto,
  RoleDto,
  UpdateRoleDto,
} from './dto/role.dto.js';
import { RolesService } from './roles.service.js';

const ESCALATION =
  'You can only grant permissions you have, and only change roles whose permissions you have. The super admin can do anything.';

@ApiTags('Roles')
@ApiBearerAuth()
@Controller()
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('permissions')
  @RequirePermissions('roles:read')
  @ApiOperation({
    summary: 'Every permission a role can have',
    description:
      'Permissions are defined by the application; roles are combinations of them.',
  })
  @ApiOkResponse({ type: [PermissionDto] })
  listPermissions(): PermissionDto[] {
    return PERMISSIONS.map((p) => ({ ...p }));
  }

  @Get('roles')
  @RequirePermissions('roles:read')
  @ApiOperation({ summary: 'List roles with their permissions' })
  @ApiOkResponse({ type: [RoleDto] })
  list() {
    return this.roles.list();
  }

  @Get('roles/:id')
  @RequirePermissions('roles:read')
  @ApiOperation({ summary: 'Get one role' })
  @ApiParam({ name: 'id', description: 'Role ID' })
  @ApiOkResponse({ type: RoleDto })
  @ApiNotFoundResponse({ description: 'No role with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.roles.findById(id);
  }

  @Post('roles')
  @RequirePermissions('roles:write')
  @ApiOperation({ summary: 'Create a role', description: ESCALATION })
  @ApiCreatedResponse({ type: RoleDto })
  @ApiConflictResponse({ description: 'The name is already in use.' })
  @ApiForbiddenResponse({ description: 'Granting a permission you lack.' })
  create(@CurrentUser() actor: RequestUser, @Body() dto: CreateRoleDto) {
    return this.roles.create(actor, dto);
  }

  @Patch('roles/:id')
  @RequirePermissions('roles:write')
  @ApiOperation({
    summary: 'Rename a role or change its permissions',
    description: `Users with the role get the change on their next request. ${ESCALATION}`,
  })
  @ApiParam({ name: 'id', description: 'Role ID' })
  @ApiOkResponse({ type: RoleDto })
  @ApiNotFoundResponse({ description: 'No role with this ID.' })
  @ApiConflictResponse({ description: 'The name is already in use.' })
  update(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.roles.update(actor, id, dto);
  }

  @Delete('roles/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('roles:write')
  @ApiOperation({
    summary: 'Delete a role nobody has',
    description: ESCALATION,
  })
  @ApiParam({ name: 'id', description: 'Role ID' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No role with this ID.' })
  @ApiConflictResponse({ description: 'Users still have this role.' })
  async remove(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.roles.remove(actor, id);
  }
}
