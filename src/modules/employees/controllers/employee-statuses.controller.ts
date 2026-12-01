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
  CreateEmployeeStatusDto,
  EmployeeStatusDto,
  EmployeeStatusListDto,
  EmployeeStatusListQueryDto,
  UpdateEmployeeStatusDto,
} from '../dto/employee-status.dto.js';
import { EmployeeStatusesService } from '../services/employee-statuses.service.js';

@ApiTags('Employee Statuses')
@ApiBearerAuth()
@Controller('employee-statuses')
export class EmployeeStatusesController {
  constructor(private readonly statuses: EmployeeStatusesService) {}

  @Get()
  @RequirePermissions('employee_statuses:read')
  @ApiOperation({ summary: 'List employee statuses' })
  @ApiOkResponse({ type: EmployeeStatusListDto })
  list(@Query() query: EmployeeStatusListQueryDto) {
    return this.statuses.list(query);
  }

  @Get(':id')
  @RequirePermissions('employee_statuses:read')
  @ApiOperation({ summary: 'Get one employee status' })
  @ApiParam({ name: 'id', description: 'Employee status ID' })
  @ApiOkResponse({ type: EmployeeStatusDto })
  @ApiNotFoundResponse({ description: 'No employee status with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.statuses.findById(id);
  }

  @Post()
  @RequirePermissions('employee_statuses:write')
  @ApiOperation({ summary: 'Create an employee status' })
  @ApiCreatedResponse({ type: EmployeeStatusDto })
  @ApiConflictResponse({ description: 'The label or code is already in use.' })
  create(@Body() dto: CreateEmployeeStatusDto) {
    return this.statuses.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('employee_statuses:write')
  @ApiOperation({ summary: 'Change the label or code of an employee status' })
  @ApiParam({ name: 'id', description: 'Employee status ID' })
  @ApiOkResponse({ type: EmployeeStatusDto })
  @ApiNotFoundResponse({ description: 'No employee status with this ID.' })
  @ApiConflictResponse({ description: 'The label or code is already in use.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeeStatusDto,
  ) {
    return this.statuses.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('employee_statuses:write')
  @ApiOperation({ summary: 'Delete an employee status no employee has' })
  @ApiParam({ name: 'id', description: 'Employee status ID' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No employee status with this ID.' })
  @ApiConflictResponse({ description: 'Employees still use it.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.statuses.remove(id);
  }
}
