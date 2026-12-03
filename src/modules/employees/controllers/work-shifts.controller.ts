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
  ApiBadRequestResponse,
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
  CreateWorkShiftDto,
  UpdateWorkShiftDto,
  WorkShiftDto,
  WorkShiftListDto,
  WorkShiftListQueryDto,
} from '../dto/work-shift.dto.js';
import { WorkShiftsService } from '../services/work-shifts.service.js';

@ApiTags('Work Shifts')
@ApiBearerAuth()
@Controller('work-shifts')
export class WorkShiftsController {
  constructor(private readonly workShifts: WorkShiftsService) {}

  @Get()
  @RequirePermissions('work_shifts:read')
  @ApiOperation({
    summary: 'List work shifts, earliest start first',
    description:
      'Shifts with hours per weekday (SCHEDULED) come after the rest. Filter with `type` or `departmentId`.',
  })
  @ApiOkResponse({ type: WorkShiftListDto })
  list(@Query() query: WorkShiftListQueryDto) {
    return this.workShifts.list(query);
  }

  @Get(':id')
  @RequirePermissions('work_shifts:read')
  @ApiOperation({ summary: 'Get one work shift' })
  @ApiParam({ name: 'id', description: 'Work shift ID' })
  @ApiOkResponse({ type: WorkShiftDto })
  @ApiNotFoundResponse({ description: 'No work shift with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.workShifts.findById(id);
  }

  @Post()
  @RequirePermissions('work_shifts:write')
  @ApiOperation({
    summary: 'Create a work shift',
    description:
      "REGULAR (default): startTime and endTime for every working day. SCHEDULED: `days` with the hours of each working weekday. Either kind can have weekend days, break times and departments. An employee works their own shift, else their department's shift when it has exactly one.",
  })
  @ApiBadRequestResponse({
    description:
      'Missing hours for the type, a weekday listed twice or also a weekend day, or an unknown break time or department.',
  })
  @ApiCreatedResponse({ type: WorkShiftDto })
  @ApiConflictResponse({ description: 'The name is already in use.' })
  create(@Body() dto: CreateWorkShiftDto) {
    return this.workShifts.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('work_shifts:write')
  @ApiOperation({
    summary: 'Change a work shift',
  })
  @ApiParam({ name: 'id', description: 'Work shift ID' })
  @ApiOkResponse({ type: WorkShiftDto })
  @ApiNotFoundResponse({ description: 'No work shift with this ID.' })
  @ApiConflictResponse({ description: 'The name is already in use.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWorkShiftDto,
  ) {
    return this.workShifts.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('work_shifts:write')
  @ApiOperation({ summary: 'Delete a work shift no employee uses' })
  @ApiParam({ name: 'id', description: 'Work shift ID' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No work shift with this ID.' })
  @ApiConflictResponse({ description: 'Employees still use it.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.workShifts.remove(id);
  }
}
