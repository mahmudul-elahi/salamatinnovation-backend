import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { BypassTransform } from '../../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../../infrastructure/images/image-upload.decorator.js';
import { MIME_TYPES } from '../../documents/document-kind.js';
import { ProductImportResultDto } from '../dto/product-import.dto.js';
import { PricingQueryDto, VariantPricingDto } from '../dto/pricing.dto.js';
import {
  CreateProductDto,
  ProductDetailDto,
  ProductFlagsDto,
  ProductListDto,
  ProductListQueryDto,
  UpdateProductDto,
  VariantListDto,
  VariantsUpdateDto,
} from '../dto/product.dto.js';
import { PricingService } from '../pricing/pricing.service.js';
import { ProductsImportService } from '../import/products-import.service.js';
import { ProductsService } from '../services/products.service.js';

const ID_PARAM = { name: 'id', description: 'Product ID' };
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

@ApiTags('Catalog: products')
@ApiBearerAuth()
@Controller('products')
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly importer: ProductsImportService,
  ) {}

  @Get()
  @RequirePermissions('products:read')
  @ApiOperation({
    summary: 'List products',
    description:
      'Newest first. search matches every word in the name, or a product code, variant SKU or barcode exactly. categoryId includes the categories below it. deleted=true lists deleted products.',
  })
  @ApiOkResponse({ type: ProductListDto })
  list(@Query() query: ProductListQueryDto) {
    return this.products.list(query);
  }

  @Get('import/template')
  @BypassTransform()
  @RequirePermissions('products:write')
  @ApiOperation({
    summary: 'Product import template',
    description:
      'The Excel file to fill for POST /products/import: the Products sheet with example rows and drop-downs, a How to fill sheet, and the categories, brands and options on file to copy names from.',
  })
  @ApiProduces(MIME_TYPES.xlsx)
  @Header('Content-Type', MIME_TYPES.xlsx)
  @Header('Content-Disposition', 'attachment; filename="products-import.xlsx"')
  async importTemplate(): Promise<StreamableFile> {
    return new StreamableFile(await this.importer.template());
  }

  @Post('import')
  @RequirePermissions('products:write')
  @IdempotentRoute()
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_IMPORT_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description:
            'Excel (.xlsx) or CSV, at most 10 MB and 2,000 rows, laid out as GET /products/import/template. Required columns: Product Name, Category, SKU, MRP.',
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Import products',
    description:
      'Adds many products at once. One row per variant; rows with the same Product Name are one product, its details read from its first row. Category, Brand and Options ("RAM: 8GB, Storage: 256GB") are written by name and must exist. Each product is saved as POST /products would save it; a product with any bad row is not saved at all, and its rows are listed with failureReportUrl, a spreadsheet to fix and upload again. Needs prices:write, and products:publish for Online = yes.',
  })
  @ApiCreatedResponse({ type: ProductImportResultDto })
  @ApiBadRequestResponse({
    description: 'Not an Excel or CSV file, or too many rows.',
  })
  @ApiForbiddenResponse({ description: 'Missing prices:write.' })
  @ApiUnprocessableEntityResponse({
    description: 'Required columns missing (code MISSING_COLUMNS).',
  })
  @ApiPayloadTooLargeResponse({ description: 'Larger than 10 MB.' })
  import(
    @CurrentUser() actor: RequestUser,
    @UploadedFile(
      new ParseFilePipe({
        fileIsRequired: true,
        validators: [new MaxFileSizeValidator({ maxSize: MAX_IMPORT_BYTES })],
      }),
    )
    file: FileToUpload,
  ) {
    return this.importer.import(actor, file);
  }

  @Get(':id')
  @RequirePermissions('products:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Get one product with its attributes, variants and prices',
  })
  @ApiOkResponse({ type: ProductDetailDto })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.findById(id);
  }

  @Post()
  @RequirePermissions('products:write')
  @ApiOperation({
    summary: 'Add a product with its variants and prices',
    description:
      'One request, as Laravel: the product, its attributes and every variant with its prices. Needs prices:write too (variants need an MRP), and products:publish to show it online. The thumbnail is uploaded afterwards with PUT /products/:id/thumbnail.',
  })
  @ApiCreatedResponse({ type: ProductDetailDto })
  @ApiBadRequestResponse({
    description:
      'Invalid fields, an unknown category, brand or attribute value, variants that do not match each other, or a price above the MRP.',
  })
  @ApiForbiddenResponse({
    description: 'Missing prices:write, or products:publish for isOnline.',
  })
  @ApiConflictResponse({
    description: 'A SKU, barcode, code or slug is taken.',
  })
  create(@CurrentUser() actor: RequestUser, @Body() dto: CreateProductDto) {
    return this.products.create(actor, dto);
  }

  @Patch(':id')
  @RequirePermissions('products:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Edit a product',
    description:
      'Send only what changes. `variants` replaces the list: rows match existing variants by their attribute values (keeping their ID, history and any price you leave out), new combinations are added, and variants left out are deleted, which is refused while they have history. Changing a price needs prices:write.',
  })
  @ApiOkResponse({ type: ProductDetailDto })
  @ApiBadRequestResponse({
    description:
      'Invalid fields, unknown references, variants that do not match each other, or a price above the MRP.',
  })
  @ApiForbiddenResponse({
    description: 'Missing prices:write, or products:publish for isOnline.',
  })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  @ApiConflictResponse({
    description:
      'A SKU, barcode, code or slug is taken, or a variant left out has history.',
  })
  update(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.products.update(actor, id, dto);
  }

  @Patch(':id/flags')
  @RequirePermissions('products:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Change status, placements, online visibility or badges',
    description:
      'The switches of the product list (Laravel product-status, product-ecommerce, product-chinese, product-unofficial, product-refurbished, product-warranty). isOnline needs products:publish.',
  })
  @ApiOkResponse({ type: ProductDetailDto })
  @ApiBadRequestResponse({ description: 'A POS-only product shown online.' })
  @ApiForbiddenResponse({
    description: 'Missing products:publish for isOnline.',
  })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  updateFlags(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProductFlagsDto,
  ) {
    return this.products.updateFlags(actor, id, dto);
  }

  @Get(':id/variants')
  @RequirePermissions('products:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Variants with their prices and selling price',
    description: 'Active and inactive, in their order (Laravel variant-show).',
  })
  @ApiOkResponse({ type: VariantListDto })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  async variants(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VariantListDto> {
    return { items: await this.products.variants(id) };
  }

  @Put(':id/variants')
  @RequirePermissions('products:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Edit several variants at once',
    description:
      'SKU, barcode, pre-book, active and prices of existing variants (Laravel variant-update). salePrice sets the fixed discount to MRP minus it. Changing a price needs prices:write.',
  })
  @ApiOkResponse({ type: VariantListDto })
  @ApiBadRequestResponse({
    description: 'Not a variant of this product, or a price above the MRP.',
  })
  @ApiForbiddenResponse({ description: 'Missing prices:write.' })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  @ApiConflictResponse({ description: 'A SKU or barcode is taken.' })
  async updateVariants(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VariantsUpdateDto,
  ): Promise<VariantListDto> {
    return { items: await this.products.updateVariants(actor, id, dto.items) };
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('products:delete')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Delete a product',
    description:
      'Kept for the history that points at it, hidden everywhere and taken offline; POST /products/:id/restore brings it back.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.products.remove(id);
  }

  @Post(':id/restore')
  @HttpCode(200)
  @RequirePermissions('products:delete')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Restore a deleted product',
    description: 'It comes back offline; show it online again if needed.',
  })
  @ApiOkResponse({ type: ProductDetailDto })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  @ApiConflictResponse({ description: 'It is not deleted.' })
  restore(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.restore(id);
  }

  @Put(':id/thumbnail')
  @RequirePermissions('products:write')
  @ApiParam(ID_PARAM)
  @PublicImageUpload('The thumbnail')
  @ApiOperation({
    summary: 'Upload the thumbnail',
    description:
      'Replaces the previous one; shrunk to 800px, stored as WebP and served publicly. Gallery images per colour come in step 13.',
  })
  @ApiOkResponse({ type: ProductDetailDto })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  setThumbnail(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.products.setThumbnail(id, file.buffer);
  }

  @Delete(':id/thumbnail')
  @RequirePermissions('products:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Remove the thumbnail' })
  @ApiOkResponse({ type: ProductDetailDto })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  removeThumbnail(@Param('id', ParseUUIDPipe) id: string) {
    return this.products.setThumbnail(id, null);
  }
}

@ApiTags('Catalog: products')
@ApiBearerAuth()
@Controller('pricing')
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Get('variants/:id')
  @RequirePermissions('products:read')
  @ApiParam({ name: 'id', description: 'Variant ID' })
  @ApiOperation({
    summary: 'What a variant sells for',
    description:
      "The MRP less a running offer's discount, else the variant's percent discount, else its fixed discount (Laravel VariantSellingPriceService). price is what the customer type pays: dealers and B2B buyers pay their own price where the variant has one.",
  })
  @ApiOkResponse({ type: VariantPricingDto })
  @ApiNotFoundResponse({ description: 'No variant with this ID, or no price.' })
  variant(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PricingQueryDto,
  ) {
    return this.pricing.forVariant(id, { customerType: query.customerType });
  }
}
