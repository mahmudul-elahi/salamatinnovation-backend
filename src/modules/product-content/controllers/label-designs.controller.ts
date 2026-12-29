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
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import {
  CreateLabelDesignDto,
  LabelDesignDto,
  LabelDesignListDto,
  LabelDesignQueryDto,
  UpdateLabelDesignDto,
} from '../dto/label-design.dto.js';
import { LabelDesignsService } from '../barcodes/label-designs.service.js';

const NOT_FOUND = { description: 'No label design with this ID.' };

@ApiTags('Catalog: barcodes')
@ApiBearerAuth()
@Controller('barcode-label-designs')
export class LabelDesignsController {
  constructor(private readonly designs: LabelDesignsService) {}

  @Get()
  @RequirePermissions('barcodes:read')
  @ApiOperation({
    summary: 'List label designs',
    description:
      'The default first, then by name. The browser draws them; the data comes from POST /barcodes/labels and /serials/labels.',
  })
  @ApiOkResponse({ type: LabelDesignListDto })
  list(@Query() query: LabelDesignQueryDto) {
    return this.designs.list(query);
  }

  @Get(':id')
  @RequirePermissions('barcodes:read')
  @ApiOperation({ summary: 'Get one label design' })
  @ApiOkResponse({ type: LabelDesignDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.designs.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('barcodes:write')
  @ApiOperation({ summary: 'Add a label design' })
  @ApiCreatedResponse({ type: LabelDesignDto })
  @ApiBadRequestResponse({ description: 'Invalid fields.' })
  @ApiConflictResponse({ description: 'The name is taken.' })
  create(@CurrentUser() actor: RequestUser, @Body() dto: CreateLabelDesignDto) {
    return this.designs.create(actor.id, dto);
  }

  @Patch(':id')
  @RequirePermissions('barcodes:write')
  @ApiOperation({ summary: 'Edit a label design' })
  @ApiOkResponse({ type: LabelDesignDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'The name is taken.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateLabelDesignDto,
  ) {
    return this.designs.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('barcodes:delete')
  @ApiOperation({ summary: 'Delete a label design' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse(NOT_FOUND)
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.designs.remove(id);
  }
}
