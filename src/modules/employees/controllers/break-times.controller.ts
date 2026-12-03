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
  BreakTimeDto,
  BreakTimeListDto,
  BreakTimeListQueryDto,
  CreateBreakTimeDto,
  UpdateBreakTimeDto,
} from '../dto/break-time.dto.js';
import { BreakTimesService } from '../services/break-times.service.js';

/** Breaks that work shifts offer; part of the shift setup. */
@ApiTags('Work shifts')
@ApiBearerAuth()
@Controller('break-times')
export class BreakTimesController {
  constructor(private readonly breakTimes: BreakTimesService) {}

  @Get()
  @RequirePermissions('work_shifts:read')
  @ApiOperation({ summary: 'List break times' })
  @ApiOkResponse({ type: BreakTimeListDto })
  list(@Query() query: BreakTimeListQueryDto) {
    return this.breakTimes.list(query);
  }

  @Get(':id')
  @RequirePermissions('work_shifts:read')
  @ApiOperation({ summary: 'Get one break time' })
  @ApiParam({ name: 'id', description: 'Break time ID' })
  @ApiOkResponse({ type: BreakTimeDto })
  @ApiNotFoundResponse({ description: 'No break time with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.breakTimes.findById(id);
  }

  @Post()
  @RequirePermissions('work_shifts:write')
  @ApiOperation({ summary: 'Add a break time' })
  @ApiCreatedResponse({ type: BreakTimeDto })
  @ApiConflictResponse({ description: 'The name is already used.' })
  create(@Body() dto: CreateBreakTimeDto) {
    return this.breakTimes.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('work_shifts:write')
  @ApiOperation({ summary: 'Rename a break time or change its length' })
  @ApiParam({ name: 'id', description: 'Break time ID' })
  @ApiOkResponse({ type: BreakTimeDto })
  @ApiConflictResponse({ description: 'The name is already used.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBreakTimeDto,
  ) {
    return this.breakTimes.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('work_shifts:write')
  @ApiOperation({
    summary: 'Delete a break time',
    description: 'The work shifts that offered it no longer do.',
  })
  @ApiParam({ name: 'id', description: 'Break time ID' })
  @ApiNoContentResponse()
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.breakTimes.remove(id);
  }
}
