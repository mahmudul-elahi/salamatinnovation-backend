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
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import {
  AssetCategoryDto,
  AssetCategoryListDto,
  AssetDto,
  AssetHistoryDto,
  AssetListDto,
  AssetMoveInputDto,
  AssetQueryDto,
  AssetSummaryDto,
  AssignAssetDto,
  CreateAssetCategoryDto,
  CreateAssetDto,
  OwnAssetListDto,
  RepairAssetDto,
  ReturnAssetDto,
  UpdateAssetCategoryDto,
  UpdateAssetDto,
} from './assets.dto.js';
import { AssetsService } from './assets.service.js';

const NOT_FOUND = { description: 'No such asset.' };
const WRONG_STATUS = { description: 'Not possible in its present status.' };

@ApiTags('Assets')
@ApiBearerAuth()
@Controller('asset-categories')
export class AssetCategoriesController {
  constructor(private readonly assets: AssetsService) {}

  @Get()
  @RequirePermissions('assets:read')
  @ApiOperation({ summary: 'Asset categories' })
  @ApiOkResponse({ type: AssetCategoryListDto })
  async list() {
    return { items: await this.assets.categories() };
  }

  @Post()
  @RequirePermissions('assets:write')
  @ApiOperation({ summary: 'Add a category' })
  @ApiCreatedResponse({ type: AssetCategoryDto })
  @ApiConflictResponse({ description: 'The name or prefix is used.' })
  create(@Body() dto: CreateAssetCategoryDto) {
    return this.assets.createCategory(dto);
  }

  @Patch(':id')
  @RequirePermissions('assets:write')
  @ApiOperation({ summary: 'Change a category' })
  @ApiOkResponse({ type: AssetCategoryDto })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAssetCategoryDto,
  ) {
    return this.assets.updateCategory(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('assets:write')
  @ApiOperation({ summary: 'Delete an empty category' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'It has assets.' })
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.assets.removeCategory(id);
  }
}

/** Company-wide: assets do not belong to a branch. */
@ApiTags('Assets')
@ApiBearerAuth()
@Controller('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Get()
  @RequirePermissions('assets:read')
  @ApiOperation({ summary: 'Assets, with holder and present value' })
  @ApiOkResponse({ type: AssetListDto })
  list(@Query() query: AssetQueryDto) {
    return this.assets.list(query);
  }

  @Get('me')
  @ApiOperation({ summary: 'What you have (any employee)' })
  @ApiOkResponse({ type: OwnAssetListDto })
  async listOwn(@CurrentUser() user: RequestUser) {
    return { items: await this.assets.listOwn(user.id) };
  }

  @Get('summary')
  @RequirePermissions('assets:read')
  @ApiOperation({ summary: 'How many there are and what they are worth' })
  @ApiOkResponse({ type: AssetSummaryDto })
  summary() {
    return this.assets.summary();
  }

  @Post()
  @RequirePermissions('assets:write')
  @ApiOperation({ summary: 'Add an asset' })
  @ApiCreatedResponse({ type: AssetDto })
  @ApiConflictResponse({ description: 'The code is already used.' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateAssetDto) {
    return this.assets.create(user.id, dto);
  }

  @Get(':id')
  @RequirePermissions('assets:read')
  @ApiOperation({ summary: 'Get one asset' })
  @ApiOkResponse({ type: AssetDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.assets.findById(id);
  }

  @Get(':id/history')
  @RequirePermissions('assets:read')
  @ApiOperation({ summary: 'Bought, assigned, returned, repaired, retired' })
  @ApiOkResponse({ type: AssetHistoryDto })
  @ApiNotFoundResponse(NOT_FOUND)
  history(@Param('id', ParseUUIDPipe) id: string) {
    return this.assets.history(id);
  }

  @Patch(':id')
  @RequirePermissions('assets:write')
  @ApiOperation({ summary: 'Change its details' })
  @ApiOkResponse({ type: AssetDto })
  @ApiNotFoundResponse(NOT_FOUND)
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAssetDto) {
    return this.assets.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('assets:write')
  @ApiOperation({ summary: 'Delete an asset that was never used' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'It has a history; retire it.' })
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.assets.remove(id);
  }

  @Post(':id/assign')
  @HttpCode(200)
  @RequirePermissions('assets:write')
  @ApiOperation({
    summary: 'Give it to an employee',
    description: 'Someone else who has it gives it back at the same time.',
  })
  @ApiOkResponse({ type: AssetDto })
  @ApiConflictResponse(WRONG_STATUS)
  assign(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignAssetDto,
  ) {
    return this.assets.assign(user.id, id, dto);
  }

  @Post(':id/return')
  @HttpCode(200)
  @RequirePermissions('assets:write')
  @ApiOperation({ summary: 'Take it back' })
  @ApiOkResponse({ type: AssetDto })
  @ApiConflictResponse(WRONG_STATUS)
  giveBack(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReturnAssetDto,
  ) {
    return this.assets.giveBack(user.id, id, dto);
  }

  @Post(':id/repair')
  @HttpCode(200)
  @RequirePermissions('assets:write')
  @ApiOperation({ summary: 'Record a repair, or send it to maintenance' })
  @ApiOkResponse({ type: AssetDto })
  @ApiConflictResponse(WRONG_STATUS)
  repair(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RepairAssetDto,
  ) {
    return this.assets.repair(user.id, id, dto);
  }

  @Post(':id/retire')
  @HttpCode(200)
  @RequirePermissions('assets:write')
  @ApiOperation({ summary: 'Take it out of use' })
  @ApiOkResponse({ type: AssetDto })
  @ApiConflictResponse(WRONG_STATUS)
  retire(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssetMoveInputDto,
  ) {
    return this.assets.retire(user.id, id, dto);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermissions('assets:write')
  @ApiOperation({ summary: 'Bring a retired asset back, e.g. found again' })
  @ApiOkResponse({ type: AssetDto })
  @ApiConflictResponse(WRONG_STATUS)
  restore(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssetMoveInputDto,
  ) {
    return this.assets.restore(user.id, id, dto);
  }
}
