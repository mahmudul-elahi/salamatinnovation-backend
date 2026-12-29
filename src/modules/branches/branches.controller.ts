import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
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
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../infrastructure/images/image-upload.decorator.js';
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
  @ApiOperation({
    summary: 'List shops, warehouses and online stores',
    description:
      'Active and inactive, by code. Filter with `type` (STORE, WAREHOUSE, ONLINE) and `isActive`; search matches name, code and slug.',
  })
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
  @ApiOperation({
    summary: 'Create a shop, warehouse or online store',
    description:
      '`type` defaults to STORE; `slug` defaults to the code in lower case.',
  })
  @ApiCreatedResponse({ type: BranchDto })
  @ApiConflictResponse({ description: 'The code or slug is already in use.' })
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

  @Put(':id/logo')
  @RequirePermissions('branches:write')
  @PublicImageUpload('The logo')
  @ApiOperation({
    summary: "Set a branch's logo",
    description: 'Replaces the previous one. Shrunk to fit 480px.',
  })
  @ApiParam({ name: 'id', description: 'Branch ID' })
  @ApiOkResponse({ type: BranchDto })
  @ApiNotFoundResponse({ description: 'No branch with this ID.' })
  setLogo(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.branches.setLogo(id, file.buffer);
  }

  @Delete(':id/logo')
  @RequirePermissions('branches:write')
  @ApiOperation({ summary: "Remove a branch's logo" })
  @ApiParam({ name: 'id', description: 'Branch ID' })
  @ApiOkResponse({ type: BranchDto })
  @ApiNotFoundResponse({ description: 'No branch with this ID.' })
  removeLogo(@Param('id', ParseUUIDPipe) id: string) {
    return this.branches.setLogo(id, null);
  }
}
