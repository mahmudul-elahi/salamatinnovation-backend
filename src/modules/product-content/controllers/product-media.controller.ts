import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import { publicImagePipe } from '../../../infrastructure/images/image-upload.decorator.js';
import { MAX_PUBLIC_IMAGE_BYTES } from '../../../infrastructure/images/public-images.service.js';
import {
  AddProductImageDto,
  CreateProductVideoDto,
  MediaOrderDto,
  ProductMediaDto,
  UpdateProductImageDto,
  UpdateProductVideoDto,
} from '../dto/product-media.dto.js';
import { ProductMediaService } from '../services/product-media.service.js';

const PRODUCT_ID = { name: 'productId', description: 'Product ID' };
const IMAGE_ID = { name: 'imageId', description: 'Image ID' };
const VIDEO_ID = { name: 'videoId', description: 'Video ID' };

/** One image in `file`, with its colour and alt text as form fields. */
const GalleryUpload = () =>
  applyDecorators(
    UseInterceptors(
      FileInterceptor('file', {
        limits: { fileSize: MAX_PUBLIC_IMAGE_BYTES, files: 1 },
      }),
    ),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: ['file'],
        properties: {
          file: {
            type: 'string',
            format: 'binary',
            description: `JPEG, PNG, WebP or SVG, at most ${MAX_PUBLIC_IMAGE_BYTES / 1024 / 1024} MB; shrunk to 1600px and stored as WebP.`,
          },
          attributeValueId: {
            type: 'string',
            format: 'uuid',
            description: 'The colour it shows; left out for every colour',
          },
          altText: { type: 'string', maxLength: 255 },
          isPrimary: { type: 'boolean' },
        },
      },
    }),
    ApiPayloadTooLargeResponse({ description: 'The image is too large.' }),
  );

@ApiTags('Catalog: product media')
@ApiBearerAuth()
@Controller('products/:productId')
export class ProductMediaController {
  constructor(private readonly media: ProductMediaService) {}

  @Get('media')
  @RequirePermissions('products:read')
  @ApiParam(PRODUCT_ID)
  @ApiOperation({ summary: "A product's gallery images and videos, in order" })
  @ApiOkResponse({ type: ProductMediaDto })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  list(@Param('productId', ParseUUIDPipe) productId: string) {
    return this.media.list(productId);
  }

  @Post('images')
  @RequirePermissions('products:write')
  @ApiParam(PRODUCT_ID)
  @GalleryUpload()
  @ApiOperation({
    summary: 'Add a gallery image',
    description:
      "Optionally for one colour (a value of one of the product's attributes). Each colour, and the images for every colour, have one primary image: the first, unless another is picked.",
  })
  @ApiCreatedResponse({ type: ProductMediaDto })
  @ApiBadRequestResponse({
    description: "Not an image, or a value that is not one of the product's.",
  })
  @ApiConflictResponse({
    description: 'The product has the most images allowed.',
  })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  addImage(
    @CurrentUser() actor: RequestUser,
    @Param('productId', ParseUUIDPipe) productId: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
    @Body() dto: AddProductImageDto,
  ) {
    return this.media.addImage(actor, productId, file.buffer, dto);
  }

  @Put('images/order')
  @RequirePermissions('products:write')
  @ApiParam(PRODUCT_ID)
  @ApiOperation({ summary: 'Save a new image order (drag and drop)' })
  @ApiOkResponse({ type: ProductMediaDto })
  @ApiBadRequestResponse({ description: 'An image of another product.' })
  reorderImages(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: MediaOrderDto,
  ) {
    return this.media.reorderImages(productId, dto.ids);
  }

  @Patch('images/:imageId')
  @RequirePermissions('products:write')
  @ApiParam(PRODUCT_ID)
  @ApiParam(IMAGE_ID)
  @ApiOperation({
    summary: "Change an image's colour, alt text or make it primary",
  })
  @ApiOkResponse({ type: ProductMediaDto })
  @ApiNotFoundResponse({ description: 'No such product or image.' })
  updateImage(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
    @Body() dto: UpdateProductImageDto,
  ) {
    return this.media.updateImage(productId, imageId, dto);
  }

  @Delete('images/:imageId')
  @RequirePermissions('products:write')
  @ApiParam(PRODUCT_ID)
  @ApiParam(IMAGE_ID)
  @ApiOperation({
    summary: 'Delete an image',
    description:
      'The next image of its colour becomes primary if this one was.',
  })
  @ApiOkResponse({ type: ProductMediaDto })
  @ApiNotFoundResponse({ description: 'No such product or image.' })
  removeImage(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ) {
    return this.media.removeImage(productId, imageId);
  }

  @Post('videos')
  @RequirePermissions('products:write')
  @ApiParam(PRODUCT_ID)
  @ApiOperation({ summary: 'Add a video link' })
  @ApiCreatedResponse({ type: ProductMediaDto })
  @ApiConflictResponse({
    description: 'The product has the most videos allowed.',
  })
  @ApiNotFoundResponse({ description: 'No product with this ID.' })
  addVideo(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: CreateProductVideoDto,
  ) {
    return this.media.addVideo(productId, dto);
  }

  @Put('videos/order')
  @RequirePermissions('products:write')
  @ApiParam(PRODUCT_ID)
  @ApiOperation({ summary: 'Save a new video order' })
  @ApiOkResponse({ type: ProductMediaDto })
  reorderVideos(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: MediaOrderDto,
  ) {
    return this.media.reorderVideos(productId, dto.ids);
  }

  @Patch('videos/:videoId')
  @RequirePermissions('products:write')
  @ApiParam(PRODUCT_ID)
  @ApiParam(VIDEO_ID)
  @ApiOperation({ summary: 'Edit a video link' })
  @ApiOkResponse({ type: ProductMediaDto })
  @ApiNotFoundResponse({ description: 'No such product or video.' })
  updateVideo(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('videoId', ParseUUIDPipe) videoId: string,
    @Body() dto: UpdateProductVideoDto,
  ) {
    return this.media.updateVideo(productId, videoId, dto);
  }

  @Delete('videos/:videoId')
  @RequirePermissions('products:write')
  @ApiParam(PRODUCT_ID)
  @ApiParam(VIDEO_ID)
  @ApiOperation({ summary: 'Delete a video link' })
  @ApiOkResponse({ type: ProductMediaDto })
  @ApiNotFoundResponse({ description: 'No such product or video.' })
  removeVideo(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Param('videoId', ParseUUIDPipe) videoId: string,
  ) {
    return this.media.removeVideo(productId, videoId);
  }
}
