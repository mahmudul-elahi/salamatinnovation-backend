import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import { BranchesService } from './branches.service.js';
import {
  BranchDto,
  BranchListDto,
  BranchListQueryDto,
  CreateBranchDto,
  UpdateBranchDto,
} from './dto/branch.dto.js';

@ApiTags('Branches')
@ApiBearerAuth()
@Controller('branches')
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Get()
  @RequirePermissions('branches:read')
  @ApiOperation({ summary: 'List branches, active and inactive' })
  @ApiOkResponse({ type: BranchListDto })
  list(@Query() query: BranchListQueryDto) {
    return this.branches.list(query);
  }

  @Get(':id')
  @RequirePermissions('branches:read')
  @ApiOperation({ summary: 'Get one branch' })
  @ApiParam({ name: 'id', description: 'Branch ID' })
  @ApiOkResponse({ type: BranchDto })
  @ApiNotFoundResponse({ description: 'No branch with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.branches.findById(id);
  }

  @Post()
  @RequirePermissions('branches:write')
  @ApiOperation({ summary: 'Create a branch' })
  @ApiCreatedResponse({ type: BranchDto })
  @ApiConflictResponse({ description: 'The code is already in use.' })
  create(@Body() dto: CreateBranchDto) {
    return this.branches.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('branches:write')
  @ApiOperation({
    summary: 'Update or deactivate a branch',
    description:
      'Set isActive to false to deactivate: the branch can no longer be selected or assigned. Branches are never deleted.',
  })
  @ApiParam({ name: 'id', description: 'Branch ID' })
  @ApiOkResponse({ type: BranchDto })
  @ApiNotFoundResponse({ description: 'No branch with this ID.' })
  @ApiConflictResponse({ description: 'The code is already in use.' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBranchDto) {
    return this.branches.update(id, dto);
  }
}
