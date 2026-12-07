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

const MAX_BILL_BYTES = 20 * 1024 * 1024;

/** A route that takes the supplier's bill as `file`. */
export const BillUpload = () =>
  applyDecorators(
    UseInterceptors(
      FileInterceptor('file', {
        limits: { fileSize: MAX_BILL_BYTES, files: 1 },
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
            description:
              'An image, PDF, Word or Excel file, at most 20 MB; the type is read from its content.',
          },
        },
      },
    }),
    ApiBadRequestResponse({ description: 'A file type that is not accepted.' }),
    ApiPayloadTooLargeResponse({ description: 'Larger than 20 MB.' }),
  );

export const billPipe = () =>
  new ParseFilePipe({
    validators: [new MaxFileSizeValidator({ maxSize: MAX_BILL_BYTES })],
  });
