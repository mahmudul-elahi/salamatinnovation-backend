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
  Put,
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
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import {
  ProductSpecDto,
  ProductSpecInputDto,
  SaveProductSpecsDto,
  ScrapeResultDto,
  ScrapeSpecsDto,
} from '../dto/product-spec.dto.js';
import {
  CreateSpecGroupDto,
  SpecGroupDto,
  SpecGroupListDto,
  SpecGroupListQueryDto,
  SpecGroupOrderDto,
  UpdateSpecGroupDto,
} from '../dto/spec-group.dto.js';
import { SpecScraperService } from '../scraping/spec-scraper.service.js';
import { ProductSpecsService } from '../services/product-specs.service.js';
import { SpecGroupsService } from '../services/spec-groups.service.js';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';

const GROUP_ID = { name: 'id', description: 'Specification group ID' };
const PRODUCT_ID = { name: 'productId', description: 'Product ID' };
const SPEC_ID = { name: 'specId', description: 'Specification row ID' };

@ApiTags('Catalog: specifications')
@ApiBearerAuth()
@Controller('spec-groups')
export class SpecGroupsController {
  constructor(private readonly groups: SpecGroupsService) {}

  @Get()
  @RequirePermissions('specifications:read')
  @ApiOperation({
    summary: 'List specification groups with their items',
    description:
      'In their order; search matches group and item names. To pick one, use GET /lookups/spec-groups and /lookups/spec-items.',
  })
  @ApiOkResponse({ type: SpecGroupListDto })
  list(@Query() query: SpecGroupListQueryDto) {
    return this.groups.list(query);
  }

  @Put('order')
  @HttpCode(204)
  @RequirePermissions('specifications:write')
  @ApiOperation({ summary: 'Save a new group order (drag and drop)' })
  @ApiNoContentResponse({ description: 'Saved.' })
  @ApiBadRequestResponse({ description: 'An unknown group.' })
  async reorder(@Body() dto: SpecGroupOrderDto): Promise<void> {
    await this.groups.reorder(dto.ids);
  }

  @Get(':id')
  @RequirePermissions('specifications:read')
  @ApiParam(GROUP_ID)
  @ApiOperation({ summary: 'Get one group with its items' })
  @ApiOkResponse({ type: SpecGroupDto })
  @ApiNotFoundResponse({ description: 'No group with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.groups.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('specifications:write')
  @ApiOperation({
    summary: 'Add a group with its items',
    description: 'e.g. Display with Size, Resolution and Refresh rate.',
  })
  @ApiCreatedResponse({ type: SpecGroupDto })
  @ApiBadRequestResponse({
    description: 'Invalid fields, or an item listed twice.',
  })
  @ApiConflictResponse({ description: 'A group with this name exists.' })
  create(@Body() dto: CreateSpecGroupDto) {
    return this.groups.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('specifications:write')
  @ApiParam(GROUP_ID)
  @ApiOperation({
    summary: 'Rename a group or change its items',
    description:
      '`items` replaces the list: items keep their ID when sent with it (or by name), new names are added, and items left out are deleted, which is refused while a product uses one.',
  })
  @ApiOkResponse({ type: SpecGroupDto })
  @ApiNotFoundResponse({ description: 'No group with this ID.' })
  @ApiConflictResponse({
    description: 'The name is taken, or a removed item is in use.',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSpecGroupDto,
  ) {
    return this.groups.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('specifications:delete')
  @ApiParam(GROUP_ID)
  @ApiOperation({ summary: 'Delete a group and its items' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No group with this ID.' })
  @ApiConflictResponse({ description: 'Products use the group or its items.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.groups.remove(id);
  }
}

@ApiTags('Catalog: specifications')
@ApiBearerAuth()
@Controller('products')
export class ProductSpecsController {
  constructor(
    private readonly specs: ProductSpecsService,
    private readonly scraper: SpecScraperService,
  ) {}

  @Post('specs/scrape')
  @HttpCode(200)
  @RequirePermissions('specifications:write')
  @ApiOperation({
    summary: 'Read a specification table from a web page',
    description:
      'Fetches the page (15 s at most, public addresses only) and reads its definition lists or tables, as Laravel did. Nothing is saved: show the rows, let the user edit them, then send them to PUT /products/:id/specs (append: true to add them).',
  })
  @ApiOkResponse({ type: ScrapeResultDto })
  @ApiUnprocessableEntityResponse({
    description:
      'The page could not be read (private address, error status, too slow or too large) or has no specification data.',
  })
  scrape(@Body() dto: ScrapeSpecsDto) {
    return this.scraper.scrape(dto.url);
  }

  @Get(':productId/specs')
  @RequirePermissions('specifications:read')
  @ApiParam(PRODUCT_ID)
  @ApiOperation({ summary: "A product's specification table, in order" })
  @ApiOkResponse({ type: [ProductSpecDto] })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  list(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.specs.list(productId);
  }

  @Put(':productId/specs')
  @RequirePermissions('specifications:write')
  @ApiParam(PRODUCT_ID)
  @ApiOperation({
    summary: 'Save the specification table',
    description:
      'Replaces the rows, or adds them after the current ones with append: true (Laravel save-specs). Groups and items may be given by name: missing ones are created.',
  })
  @ApiOkResponse({ type: [ProductSpecDto] })
  @ApiBadRequestResponse({
    description: 'A row without a group, or an item of another group.',
  })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  save(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: SaveProductSpecsDto,
  ) {
    return this.specs.save(productId, dto);
  }

  @Post(':productId/specs')
  @RequirePermissions('specifications:write')
  @ApiParam(PRODUCT_ID)
  @ApiOperation({ summary: 'Add one specification row (at the end)' })
  @ApiCreatedResponse({ type: ProductSpecDto })
  @ApiBadRequestResponse({
    description: 'Not a group, or an item of another group.',
  })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  create(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: ProductSpecInputDto,
  ) {
    return this.specs.create(productId, dto);
  }

  @Put(':productId/specs/:specId')
  @RequirePermissions('specifications:write')
  @ApiParam(PRODUCT_ID)
  @ApiParam(SPEC_ID)
  @ApiOperation({ summary: 'Edit one specification row' })
  @ApiOkResponse({ type: ProductSpecDto })
  @ApiNotFoundResponse({ description: 'No such product or row.' })
  update(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('specId', ParseUUIDPipe) specId: string,
    @Body() dto: ProductSpecInputDto,
  ) {
    return this.specs.update(productId, specId, dto);
  }

  @Delete(':productId/specs/:specId')
  @HttpCode(204)
  @RequirePermissions('specifications:delete')
  @ApiParam(PRODUCT_ID)
  @ApiParam(SPEC_ID)
  @ApiOperation({ summary: 'Delete one specification row' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No such product or row.' })
  async remove(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('specId', ParseUUIDPipe) specId: string,
  ): Promise<void> {
    await this.specs.remove(productId, specId);
  }
}
