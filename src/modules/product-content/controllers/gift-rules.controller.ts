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
  CreateGiftRuleDto,
  GiftRuleDto,
  GiftRuleListDto,
  GiftRuleListQueryDto,
  GiftRuleStatusDto,
  UpdateGiftRuleDto,
} from '../dto/gift-rule.dto.js';
import { GiftRulesService } from '../services/gift-rules.service.js';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';

const ID_PARAM = { name: 'id', description: 'Gift set-up ID' };

@ApiTags('Catalog: gifts')
@ApiBearerAuth()
@Controller('gift-rules')
export class GiftRulesController {
  constructor(private readonly gifts: GiftRulesService) {}

  @Get()
  @RequirePermissions('gifts:read')
  @ApiOperation({
    summary: 'List gift set-ups',
    description: 'Newest first; search matches the product name.',
  })
  @ApiOkResponse({ type: GiftRuleListDto })
  list(@Query() query: GiftRuleListQueryDto) {
    return this.gifts.list(query);
  }

  @Get('by-product/:productId')
  @RequirePermissions('gifts:read')
  @ApiParam({ name: 'productId', description: 'Product ID' })
  @ApiOperation({
    summary: 'The active gifts of a product',
    description:
      'What a sale of the product gives free (Laravel gift-products-by-product).',
  })
  @ApiOkResponse({ type: GiftRuleDto })
  @ApiNotFoundResponse({ description: 'The product has no active gifts.' })
  forProduct(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.gifts.forProduct(productId);
  }

  @Get(':id')
  @RequirePermissions('gifts:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Get one gift set-up' })
  @ApiOkResponse({ type: GiftRuleDto })
  @ApiNotFoundResponse({ description: 'No gift set-up with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.gifts.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('gifts:write')
  @ApiOperation({
    summary: 'Set up the gifts of a product',
    description: 'One set-up per product.',
  })
  @ApiCreatedResponse({ type: GiftRuleDto })
  @ApiBadRequestResponse({
    description:
      'An unknown product, a variant of another product, or a gift listed twice.',
  })
  @ApiConflictResponse({
    description: 'The product has a gift set-up already.',
  })
  create(@Body() dto: CreateGiftRuleDto) {
    return this.gifts.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('gifts:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Edit a gift set-up',
    description: '`items` replaces the gifts.',
  })
  @ApiOkResponse({ type: GiftRuleDto })
  @ApiNotFoundResponse({ description: 'No gift set-up with this ID.' })
  @ApiConflictResponse({
    description: 'The new product has a gift set-up already.',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGiftRuleDto,
  ) {
    return this.gifts.update(id, dto);
  }

  @Patch(':id/status')
  @RequirePermissions('gifts:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Turn the gifts on or off' })
  @ApiOkResponse({ type: GiftRuleDto })
  @ApiNotFoundResponse({ description: 'No gift set-up with this ID.' })
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GiftRuleStatusDto,
  ) {
    return this.gifts.setStatus(id, dto.isActive);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('gifts:delete')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Delete a gift set-up' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No gift set-up with this ID.' })
  @ApiConflictResponse({ description: 'Orders used it; turn it off instead.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.gifts.remove(id);
  }
}
