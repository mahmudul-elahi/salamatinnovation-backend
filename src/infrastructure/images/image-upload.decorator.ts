import {
  applyDecorators,
  MaxFileSizeValidator,
  ParseFilePipe,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiPayloadTooLargeResponse,
} from '@nestjs/swagger';
import { MAX_PUBLIC_IMAGE_BYTES } from './public-images.service.js';

const LIMIT_MB = MAX_PUBLIC_IMAGE_BYTES / 1024 / 1024;

/**
 * A multipart upload of one public image in the `file` field (logo, icon,
 * banner), kept in memory. Read it with `@UploadedFile(publicImagePipe)`.
 */
export const PublicImageUpload = (description: string) =>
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
            description: `${description}. JPEG, PNG, WebP or SVG, at most ${LIMIT_MB} MB; stored as WebP.`,
          },
        },
      },
    }),
    ApiBadRequestResponse({
      description: 'Missing, or not a JPEG, PNG, WebP or SVG image.',
    }),
    ApiPayloadTooLargeResponse({ description: `Larger than ${LIMIT_MB} MB.` }),
  );

export const publicImagePipe = new ParseFilePipe({
  validators: [new MaxFileSizeValidator({ maxSize: MAX_PUBLIC_IMAGE_BYTES })],
});
