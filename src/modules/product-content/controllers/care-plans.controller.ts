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
  UploadedFile,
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
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../../infrastructure/images/image-upload.decorator.js';
import {
  CarePlanDto,
  CarePlanListDto,
  CarePlanListQueryDto,
  CreateCarePlanDto,
  ProductCarePlansDto,
  UpdateCarePlanDto,
} from '../dto/care-plan.dto.js';
import { CarePlansService } from '../services/care-plans.service.js';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';

const ID_PARAM = { name: 'id', description: 'Care plan ID' };
const PRODUCT_ID = { name: 'productId', description: 'Product ID' };

@ApiTags('Catalog: care plans')
@ApiBearerAuth()
@Controller('care-plans')
export class CarePlansController {
  constructor(private readonly plans: CarePlansService) {}

  @Get()
  @RequirePermissions('care_plans:read')
  @ApiOperation({
    summary: 'List care plans',
    description: 'By name. To pick one, use GET /lookups/care-plans.',
  })
  @ApiOkResponse({ type: CarePlanListDto })
  list(@Query() query: CarePlanListQueryDto) {
    return this.plans.list(query);
  }

  @Get(':id')
  @RequirePermissions('care_plans:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Get one care plan' })
  @ApiOkResponse({ type: CarePlanDto })
  @ApiNotFoundResponse({ description: 'No care plan with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.plans.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('care_plans:write')
  @ApiOperation({ summary: 'Add a care plan' })
  @ApiCreatedResponse({ type: CarePlanDto })
  @ApiBadRequestResponse({
    description: 'Invalid fields; percent is 1 to 100.',
  })
  @ApiConflictResponse({ description: 'A care plan with this name exists.' })
  create(@Body() dto: CreateCarePlanDto) {
    return this.plans.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('care_plans:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Edit a care plan, or hide it (isActive: false)' })
  @ApiOkResponse({ type: CarePlanDto })
  @ApiNotFoundResponse({ description: 'No care plan with this ID.' })
  @ApiConflictResponse({ description: 'The name is taken.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCarePlanDto,
  ) {
    return this.plans.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('care_plans:delete')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Delete a care plan',
    description: 'Products stop offering it. Refused once sales use it.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No care plan with this ID.' })
  @ApiConflictResponse({ description: 'Sales use it.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.plans.remove(id);
  }

  @Put(':id/image')
  @RequirePermissions('care_plans:write')
  @ApiParam(ID_PARAM)
  @PublicImageUpload('The icon or picture')
  @ApiOperation({
    summary: 'Set the icon or picture of a care plan',
    description: 'Replaces the previous one. Shrunk to fit 480px.',
  })
  @ApiOkResponse({ type: CarePlanDto })
  @ApiNotFoundResponse({ description: 'No care plan with this ID.' })
  setImage(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.plans.setImage(id, file.buffer);
  }

  @Delete(':id/image')
  @RequirePermissions('care_plans:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Remove the icon or picture of a care plan' })
  @ApiOkResponse({ type: CarePlanDto })
  @ApiNotFoundResponse({ description: 'No care plan with this ID.' })
  removeImage(@Param('id', ParseUUIDPipe) id: string) {
    return this.plans.setImage(id, null);
  }
}

@ApiTags('Catalog: care plans')
@ApiBearerAuth()
@Controller('products/:productId/care-plans')
export class ProductCarePlansController {
  constructor(private readonly plans: CarePlansService) {}

  @Get()
  @RequirePermissions('products:read')
  @ApiParam(PRODUCT_ID)
  @ApiOperation({ summary: 'The care plans a product offers' })
  @ApiOkResponse({ type: [CarePlanDto] })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  list(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.plans.forProduct(productId);
  }

  @Put()
  @RequirePermissions('products:write')
  @ApiParam(PRODUCT_ID)
  @ApiOperation({
    summary: 'Set the care plans a product offers',
    description: 'Replaces the list; [] for none (Laravel products/{id}/care).',
  })
  @ApiOkResponse({ type: [CarePlanDto] })
  @ApiBadRequestResponse({ description: 'An unknown care plan.' })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  set(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: ProductCarePlansDto,
  ) {
    return this.plans.setForProduct(productId, dto.carePlanIds);
  }
}
