import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import { listOf } from '../cms/content.controller.js';
import { TelesaleResultsService } from './telesale-results.service.js';
import {
  CheckNumberDto,
  CreateTelesaleDto,
  CreateTelesaleResultDto,
  NumberCheckDto,
  SetTelesaleResultDto,
  TelesaleDto,
  TelesaleQueryDto,
  TelesaleResultDto,
  TelesaleResultQueryDto,
  UpdateTelesaleDto,
  UpdateTelesaleResultDto,
} from './telesales.dto.js';
import { TelesalesService } from './telesales.service.js';

@ApiTags('Telesales')
@ApiBearerAuth()
@Controller('telesales')
export class TelesalesController {
  constructor(private readonly telesales: TelesalesService) {}

  @Get()
  @RequirePermissions('telesales:read')
  @ApiOperation({ summary: 'Telesales calls, newest first' })
  @ApiOkResponse({ type: listOf(TelesaleDto) })
  list(@Query() query: TelesaleQueryDto) {
    return this.telesales.list(query);
  }

  @Get('check-number')
  @RequirePermissions('telesales:read')
  @ApiOperation({ summary: 'Whether a phone number is a customer already' })
  @ApiOkResponse({ type: NumberCheckDto })
  checkNumber(@Query() { phone }: CheckNumberDto) {
    return this.telesales.checkNumber(phone);
  }

  @Get(':id')
  @RequirePermissions('telesales:read')
  @ApiOperation({ summary: 'One call' })
  @ApiOkResponse({ type: TelesaleDto })
  @ApiNotFoundResponse()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.telesales.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('telesales:read', 'telesales:write')
  @ApiOperation({ summary: 'Note a call; a known number links the customer' })
  @ApiCreatedResponse({ type: TelesaleDto })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateTelesaleDto) {
    return this.telesales.create(user.id, dto);
  }

  @Patch(':id')
  @RequirePermissions('telesales:read', 'telesales:write')
  @ApiOperation({ summary: 'Change a call' })
  @ApiOkResponse({ type: TelesaleDto })
  @ApiNotFoundResponse()
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTelesaleDto,
  ) {
    return this.telesales.update(id, dto);
  }

  @Patch(':id/result')
  @RequirePermissions('telesales:read', 'telesales:write')
  @ApiOperation({ summary: 'Set how the call ended' })
  @ApiOkResponse({ type: TelesaleDto })
  @ApiNotFoundResponse()
  setResult(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { resultId }: SetTelesaleResultDto,
  ) {
    return this.telesales.update(id, { resultId });
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('telesales:delete')
  @ApiOperation({ summary: 'Delete a call' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.telesales.remove(id);
  }
}

@ApiTags('Telesales')
@ApiBearerAuth()
@Controller('telesale-results')
export class TelesaleResultsController {
  constructor(private readonly results: TelesaleResultsService) {}

  @Get()
  @RequirePermissions('telesale_results:read')
  @ApiOperation({ summary: 'Results a call can have, in their order' })
  @ApiOkResponse({ type: listOf(TelesaleResultDto) })
  list(@Query() query: TelesaleResultQueryDto) {
    return this.results.list(query);
  }

  @Get(':id')
  @RequirePermissions('telesale_results:read')
  @ApiOperation({ summary: 'One result' })
  @ApiOkResponse({ type: TelesaleResultDto })
  @ApiNotFoundResponse()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.results.findById(id);
  }

  @Post()
  @RequirePermissions('telesale_results:read', 'telesale_results:write')
  @ApiOperation({ summary: 'Add a result' })
  @ApiCreatedResponse({ type: TelesaleResultDto })
  @ApiConflictResponse({ description: 'The name is taken.' })
  create(@Body() dto: CreateTelesaleResultDto) {
    return this.results.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('telesale_results:read', 'telesale_results:write')
  @ApiOperation({ summary: 'Change a result' })
  @ApiOkResponse({ type: TelesaleResultDto })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'The name is taken.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTelesaleResultDto,
  ) {
    return this.results.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('telesale_results:delete')
  @ApiOperation({ summary: 'Delete a result no call has' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'Calls have it.' })
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.results.remove(id);
  }
}
