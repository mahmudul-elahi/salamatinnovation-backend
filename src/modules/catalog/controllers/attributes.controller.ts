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
  AttributeDto,
  AttributeListDto,
  AttributeListQueryDto,
  CreateAttributeDto,
  UpdateAttributeDto,
} from '../dto/attribute.dto.js';
import { AttributesService } from '../services/attributes.service.js';

const ID_PARAM = { name: 'id', description: 'Attribute ID' };

@ApiTags('Catalog: attributes')
@ApiBearerAuth()
@Controller('attributes')
export class AttributesController {
  constructor(private readonly attributes: AttributesService) {}

  @Get()
  @RequirePermissions('attributes:read')
  @ApiOperation({
    summary: 'List attributes with their values',
    description:
      'By name; search matches names and values. To pick one, use GET /lookups/attributes and /lookups/attribute-values, which need no permission.',
  })
  @ApiOkResponse({ type: AttributeListDto })
  list(@Query() query: AttributeListQueryDto) {
    return this.attributes.list(query);
  }

  @Get(':id')
  @RequirePermissions('attributes:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Get one attribute with its values' })
  @ApiOkResponse({ type: AttributeDto })
  @ApiNotFoundResponse({ description: 'No attribute with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.attributes.findById(id);
  }

  @Post()
  @RequirePermissions('attributes:write')
  @ApiOperation({ summary: 'Add an attribute with its values' })
  @ApiCreatedResponse({ type: AttributeDto })
  @ApiBadRequestResponse({ description: 'Invalid fields or a repeated value.' })
  @ApiConflictResponse({ description: 'The name is taken.' })
  create(@Body() dto: CreateAttributeDto) {
    return this.attributes.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('attributes:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Edit an attribute',
    description:
      'Send only what changes. `values` replaces the list (matched by ID, else by text); renaming a value renames the variants that have it.',
  })
  @ApiOkResponse({ type: AttributeDto })
  @ApiBadRequestResponse({
    description:
      'Invalid fields, a repeated value, or a value of another attribute.',
  })
  @ApiNotFoundResponse({ description: 'No attribute with this ID.' })
  @ApiConflictResponse({
    description: 'The name is taken, or a removed value is used by variants.',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAttributeDto,
  ) {
    return this.attributes.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('attributes:delete')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Delete an attribute',
    description: 'Only while no product uses it; otherwise hide it.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No attribute with this ID.' })
  @ApiConflictResponse({ description: 'Products use it.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.attributes.remove(id);
  }
}
