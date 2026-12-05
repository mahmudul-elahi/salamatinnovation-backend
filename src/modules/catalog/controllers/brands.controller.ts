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
  BrandDto,
  BrandListDto,
  BrandListQueryDto,
  BrandOrderDto,
  BrandStatusDto,
  CreateBrandDto,
  UpdateBrandDto,
} from '../dto/brand.dto.js';
import { BRAND_IMAGES, BrandsService } from '../services/brands.service.js';

const ID_PARAM = { name: 'id', description: 'Brand ID' };
const IMAGE_PARAM = { name: 'key', enum: Object.keys(BRAND_IMAGES) };

@ApiTags('Catalog: brands')
@ApiBearerAuth()
@Controller('brands')
export class BrandsController {
  constructor(private readonly brands: BrandsService) {}

  @Get()
  @RequirePermissions('brands:read')
  @ApiOperation({
    summary: 'List brands',
    description:
      'In their order; search matches name and slug. To pick one, use GET /lookups/brands, which needs no permission.',
  })
  @ApiOkResponse({ type: BrandListDto })
  list(@Query() query: BrandListQueryDto) {
    return this.brands.list(query);
  }

  @Put('order')
  @HttpCode(204)
  @RequirePermissions('brands:write')
  @ApiOperation({ summary: 'Save a new brand order (drag and drop)' })
  @ApiNoContentResponse({ description: 'Saved.' })
  @ApiBadRequestResponse({ description: 'An unknown brand.' })
  async reorder(@Body() dto: BrandOrderDto): Promise<void> {
    await this.brands.reorder(dto.ids);
  }

  @Get(':id')
  @RequirePermissions('brands:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Get one brand' })
  @ApiOkResponse({ type: BrandDto })
  @ApiNotFoundResponse({ description: 'No brand with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.brands.findById(id);
  }

  @Post()
  @RequirePermissions('brands:write')
  @ApiOperation({
    summary: 'Add a brand',
    description:
      'Goes last. Images are uploaded afterwards with PUT /brands/:id/images/:key.',
  })
  @ApiCreatedResponse({ type: BrandDto })
  @ApiBadRequestResponse({ description: 'Invalid fields.' })
  @ApiConflictResponse({ description: 'The name or slug is taken.' })
  create(@Body() dto: CreateBrandDto) {
    return this.brands.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('brands:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Edit a brand',
    description: 'Send only what changes.',
  })
  @ApiOkResponse({ type: BrandDto })
  @ApiBadRequestResponse({ description: 'Invalid fields.' })
  @ApiNotFoundResponse({ description: 'No brand with this ID.' })
  @ApiConflictResponse({ description: 'The name or slug is taken.' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBrandDto) {
    return this.brands.update(id, dto);
  }

  @Patch(':id/status')
  @RequirePermissions('brands:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Show or hide a brand' })
  @ApiOkResponse({ type: BrandDto })
  @ApiNotFoundResponse({ description: 'No brand with this ID.' })
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BrandStatusDto,
  ) {
    return this.brands.setStatus(id, dto.isActive);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('brands:delete')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Delete a brand',
    description: 'Only while no product has it; otherwise hide it.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No brand with this ID.' })
  @ApiConflictResponse({ description: 'Products have this brand.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.brands.remove(id);
  }

  @Put(':id/images/:key')
  @RequirePermissions('brands:write')
  @ApiParam(ID_PARAM)
  @ApiParam(IMAGE_PARAM)
  @PublicImageUpload('The image')
  @ApiOperation({
    summary: 'Upload a logo or banner',
    description:
      'Replaces the previous one. Shrunk to fit (logos 320px, banners 1600px), stored as WebP and served publicly.',
  })
  @ApiOkResponse({ type: BrandDto })
  @ApiNotFoundResponse({
    description: 'No brand with this ID, or no such image.',
  })
  setImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('key') key: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.brands.setImage(id, key, file.buffer);
  }

  @Delete(':id/images/:key')
  @RequirePermissions('brands:write')
  @ApiParam(ID_PARAM)
  @ApiParam(IMAGE_PARAM)
  @ApiOperation({ summary: 'Remove a logo or banner' })
  @ApiOkResponse({ type: BrandDto })
  @ApiNotFoundResponse({
    description: 'No brand with this ID, or no such image.',
  })
  removeImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('key') key: string,
  ) {
    return this.brands.setImage(id, key, null);
  }
}
