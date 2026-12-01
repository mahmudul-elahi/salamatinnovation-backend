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
import { DesignationsService } from '../services/designations.service.js';

@ApiTags('Designations')
@ApiBearerAuth()
@Controller('designations')
export class DesignationsController {
  constructor(private readonly designations: DesignationsService) {}

  @Get()
  @RequirePermissions('designations:read')
  @ApiOperation({ summary: 'List designations' })
  @ApiOkResponse({ type: OrgUnitListDto })
  list(@Query() query: OrgUnitListQueryDto) {
    return this.designations.list(query);
  }

  @Get(':id')
  @RequirePermissions('designations:read')
  @ApiOperation({ summary: 'Get one designation' })
  @ApiParam({ name: 'id', description: 'Designation ID' })
  @ApiOkResponse({ type: OrgUnitDto })
  @ApiNotFoundResponse({ description: 'No designation with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.designations.findById(id);
  }

  @Post()
  @RequirePermissions('designations:write')
  @ApiOperation({ summary: 'Create a designation' })
  @ApiCreatedResponse({ type: OrgUnitDto })
  @ApiConflictResponse({ description: 'The name is already in use.' })
  create(@Body() dto: CreateOrgUnitDto) {
    return this.designations.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('designations:write')
  @ApiOperation({ summary: 'Rename a designation or change its description' })
  @ApiParam({ name: 'id', description: 'Designation ID' })
  @ApiOkResponse({ type: OrgUnitDto })
  @ApiNotFoundResponse({ description: 'No designation with this ID.' })
  @ApiConflictResponse({ description: 'The name is already in use.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateOrgUnitDto,
  ) {
    return this.designations.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('designations:write')
  @ApiOperation({ summary: 'Delete a designation no employee uses' })
  @ApiParam({ name: 'id', description: 'Designation ID' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No designation with this ID.' })
  @ApiConflictResponse({ description: 'Employees still use it.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.designations.remove(id);
  }
}
