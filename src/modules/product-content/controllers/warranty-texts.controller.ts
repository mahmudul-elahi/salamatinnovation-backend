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
  ApiTags,
} from '@nestjs/swagger';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import {
  CreateWarrantyTextDto,
  WarrantyTextDto,
  WarrantyTextListDto,
  WarrantyTextListQueryDto,
  UpdateWarrantyTextDto,
} from '../dto/warranty-text.dto.js';
import { WarrantyTextsService } from '../services/warranty-texts.service.js';

const NOT_FOUND = { description: 'No warranty text with this ID.' };

@ApiTags('Catalog: warranty texts')
@ApiBearerAuth()
@Controller('warranty-texts')
export class WarrantyTextsController {
  constructor(private readonly texts: WarrantyTextsService) {}

  @Get()
  @RequirePermissions('products:read')
  @ApiOperation({
    summary: 'List warranty texts',
    description:
      'Newest first. A product shows one with warrantyTextId; an edit changes it for every product.',
  })
  @ApiOkResponse({ type: WarrantyTextListDto })
  list(@Query() query: WarrantyTextListQueryDto) {
    return this.texts.list(query);
  }

  @Get(':id')
  @RequirePermissions('products:read')
  @ApiOperation({ summary: 'Get one warranty text' })
  @ApiOkResponse({ type: WarrantyTextDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.texts.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('products:write')
  @ApiOperation({ summary: 'Add a warranty text' })
  @ApiCreatedResponse({ type: WarrantyTextDto })
  @ApiBadRequestResponse({ description: 'Invalid fields.' })
  create(@Body() dto: CreateWarrantyTextDto) {
    return this.texts.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('products:write')
  @ApiOperation({
    summary: 'Edit a warranty text',
    description: 'Changes it for every product that shows it.',
  })
  @ApiOkResponse({ type: WarrantyTextDto })
  @ApiNotFoundResponse(NOT_FOUND)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWarrantyTextDto,
  ) {
    return this.texts.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('products:delete')
  @ApiOperation({ summary: 'Delete a warranty text' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Products use it.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.texts.remove(id);
  }
}
