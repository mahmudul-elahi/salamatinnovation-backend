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
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import { Public } from '../../../common/decorators/public.decorator.js';
import {
  CreatePriceRangeDto,
  PriceRangeDto,
  PriceRangeListDto,
  PriceRangeQueryDto,
  ShopPriceRangeListDto,
  UpdatePriceRangeDto,
} from './price-range.dto.js';
import { PriceRangesService } from './price-ranges.service.js';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';

const ID_PARAM = { name: 'id', description: 'Price range ID' };
const BOUNDS =
  'maxPrice not above minPrice, or a range that overlaps another (ranges may touch: 0–500 and 500–1000).';

@ApiTags('Price ranges')
@ApiBearerAuth()
@Controller('price-ranges')
export class PriceRangesController {
  constructor(private readonly ranges: PriceRangesService) {}

  @Get()
  @RequirePermissions('price_ranges:read')
  @ApiOperation({
    summary: 'List the price filter ranges',
    description:
      'Shared by every online store; in sortOrder, then by minPrice. productCount is what the storefront shows for the range now.',
  })
  @ApiOkResponse({ type: PriceRangeListDto })
  async list(@Query() query: PriceRangeQueryDto): Promise<PriceRangeListDto> {
    return { items: await this.ranges.list(query) };
  }

  @Get(':id')
  @RequirePermissions('price_ranges:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Get a price range' })
  @ApiOkResponse({ type: PriceRangeDto })
  @ApiNotFoundResponse({ description: 'No price range with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string): Promise<PriceRangeDto> {
    return this.ranges.get(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('price_ranges:write')
  @ApiOperation({ summary: 'Add a price range' })
  @ApiCreatedResponse({ type: PriceRangeDto })
  @ApiBadRequestResponse({ description: BOUNDS })
  create(@Body() dto: CreatePriceRangeDto): Promise<PriceRangeDto> {
    return this.ranges.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('price_ranges:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Edit a price range',
    description: 'Send only what changes.',
  })
  @ApiOkResponse({ type: PriceRangeDto })
  @ApiBadRequestResponse({ description: BOUNDS })
  @ApiNotFoundResponse({ description: 'No price range with this ID.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePriceRangeDto,
  ): Promise<PriceRangeDto> {
    return this.ranges.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('price_ranges:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Delete a price range' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No price range with this ID.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.ranges.remove(id);
  }
}

@Public()
@ApiTags('Storefront')
@Controller('storefront/price-ranges')
export class StorefrontPriceRangesController {
  constructor(private readonly ranges: PriceRangesService) {}

  @Get()
  @ApiOperation({
    summary: 'Price filter chips',
    description:
      'The active ranges, in order, with how many products each holds. Filter with GET /storefront/products?minPrice=&maxPrice= (both included; no maxPrice when it is null).',
  })
  @ApiOkResponse({ type: ShopPriceRangeListDto })
  async list(): Promise<ShopPriceRangeListDto> {
    return { items: await this.ranges.shop() };
  }
}
