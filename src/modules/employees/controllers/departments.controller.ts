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
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import {
  CreateOrgUnitDto,
  OrgUnitDto,
  OrgUnitListDto,
  OrgUnitListQueryDto,
  UpdateOrgUnitDto,
} from '../dto/org-unit.dto.js';
import { DepartmentsService } from '../services/departments.service.js';

@ApiTags('Departments')
@ApiBearerAuth()
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly departments: DepartmentsService) {}

  @Get()
  @RequirePermissions('departments:read')
  @ApiOperation({ summary: 'List departments' })
  @ApiOkResponse({ type: OrgUnitListDto })
  list(@Query() query: OrgUnitListQueryDto) {
    return this.departments.list(query);
  }

  @Get(':id')
  @RequirePermissions('departments:read')
  @ApiOperation({ summary: 'Get one department' })
  @ApiParam({ name: 'id', description: 'Department ID' })
  @ApiOkResponse({ type: OrgUnitDto })
  @ApiNotFoundResponse({ description: 'No department with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.departments.findById(id);
  }

  @Post()
  @RequirePermissions('departments:write')
  @ApiOperation({ summary: 'Create a department' })
  @ApiCreatedResponse({ type: OrgUnitDto })
  @ApiConflictResponse({ description: 'The name is already in use.' })
  create(@Body() dto: CreateOrgUnitDto) {
    return this.departments.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('departments:write')
  @ApiOperation({ summary: 'Rename a department or change its description' })
  @ApiParam({ name: 'id', description: 'Department ID' })
  @ApiOkResponse({ type: OrgUnitDto })
  @ApiNotFoundResponse({ description: 'No department with this ID.' })
  @ApiConflictResponse({ description: 'The name is already in use.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrgUnitDto,
  ) {
    return this.departments.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('departments:write')
  @ApiOperation({ summary: 'Delete a department no employee uses' })
  @ApiParam({ name: 'id', description: 'Department ID' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No department with this ID.' })
  @ApiConflictResponse({ description: 'Employees still use it.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.departments.remove(id);
  }
}
