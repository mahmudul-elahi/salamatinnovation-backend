import {
  Controller,
  Get,
  Logger,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectDisk, serveFile, type StorageDisk } from '@nestjs/storage';
import type { Request, Response } from 'express';
import { BypassTransform } from '../../common/decorators/bypass-transform.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { FILES_DISK } from '../../infrastructure/storage/storage.constants.js';
import { FilesService } from './files.service.js';

/** `<id>.<ext>` or `<id>-<width>.webp` */
const NAME =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-(\d{2,4}))?(?:\.[a-z0-9]{2,5})?$/;

/**
 * Public files (media library, logos) for the storefronts and the login
 * page. A file's bytes never change (a new upload is a new file), so they
 * are cached for a year; put a CDN in front of this route.
 */
@ApiTags('Public')
@Public()
@SkipThrottle()
@Controller('public/files')
export class PublicFilesController {
  private readonly logger = new Logger(PublicFilesController.name);

  constructor(
    private readonly files: FilesService,
    @InjectDisk(FILES_DISK) private readonly disk: StorageDisk,
  ) {}

  @Get(':name')
  @BypassTransform()
  @ApiParam({
    name: 'name',
    example: '0b6f2c1e-…-….jpg',
    description: '`<id>.<ext>`, or `<id>-<width>.webp` for a smaller copy',
  })
  @ApiOperation({
    summary: 'A public file (no login)',
    description:
      'Range requests are supported (video). The links in file, settings and payment method responses point here.',
  })
  @ApiOkResponse({ description: 'The file.' })
  @ApiNotFoundResponse({ description: 'No such public file.' })
  async serve(
    @Param('name') name: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const match = NAME.exec(name);
    const found = match
      ? await this.files.publicObject(
          match[1],
          match[2] ? Number(match[2]) : undefined,
        )
      : null;
    if (!found) throw new NotFoundException();
    // Loaded by the frontends from other origins (helmet's default is same-origin).
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    try {
      return await serveFile(this.disk, found.key, {
        req,
        res,
        cacheControl: 'public, max-age=31536000, immutable',
        filename: found.file.originalName,
      });
    } catch (err) {
      // The answer is a plain 404 either way; the log tells a lost object
      // from a wrong link. `npm run files:check` lists them all.
      if (err instanceof NotFoundException) {
        this.logger.error(
          `[FILES] ${name}: the file is on record, but its object ${found.key} is not in the storage bucket.`,
        );
      }
      throw err;
    }
  }
}
