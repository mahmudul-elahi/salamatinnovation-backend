import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { BypassTransform } from '../../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import { DocumentJobsService } from '../../documents/document-jobs.service.js';
import { BarcodesService } from '../barcodes/barcodes.service.js';
import {
  AssignBarcodesDto,
  AssignedBarcodeDto,
  LabelDto,
  LabelsRequestDto,
  MAX_INSTANT_LABELS,
  PrintLabelsDto,
} from '../dto/barcode.dto.js';

@ApiTags('Catalog: barcodes')
@ApiBearerAuth()
@Controller('barcodes')
export class BarcodesController {
  constructor(
    private readonly barcodes: BarcodesService,
    private readonly documents: DocumentJobsService,
  ) {}

  @Post('variants')
  @HttpCode(200)
  @RequirePermissions('barcodes:write')
  @ApiOperation({
    summary: 'Give variants without a barcode one',
    description:
      "Every variant of productId, or the variantIds, that has no barcode gets a new in-store EAN-13 (prefix 200, which never clashes with a maker's barcode). Variants with one keep it (Laravel product-barcode-generate).",
  })
  @ApiOkResponse({ type: [AssignedBarcodeDto] })
  @ApiBadRequestResponse({
    description: 'Neither productId nor variantIds, or an unknown variant.',
  })
  assign(@Body() dto: AssignBarcodesDto) {
    return this.barcodes.assign(dto);
  }

  @Post('labels')
  @HttpCode(200)
  @RequirePermissions('barcodes:read')
  @ApiOperation({
    summary: 'The data of variant labels',
    description:
      'For printing in the browser: product, variant, SKU, the code and its symbology (EAN-13 when the barcode is one, else Code 128), MRP.',
  })
  @ApiOkResponse({ type: [LabelDto] })
  @ApiBadRequestResponse({ description: 'An unknown variant.' })
  labels(@Body() dto: LabelsRequestDto) {
    return this.barcodes.labels(dto.items);
  }

  @Post('labels/pdf')
  @HttpCode(200)
  @BypassTransform()
  @RequirePermissions('barcodes:read')
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary: 'Print a few labels now',
    description: `A PDF at once, for up to ${MAX_INSTANT_LABELS} labels (Laravel barcode-single-pdf). For more, request the barcodes.labels document (POST /documents), which makes up to 2000 in the background.`,
  })
  @ApiOkResponse({ description: 'The PDF, as an attachment.' })
  @ApiBadRequestResponse({
    description: `An unknown variant, or more than ${MAX_INSTANT_LABELS} labels.`,
  })
  print(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: PrintLabelsDto,
  ) {
    const total = dto.items.reduce((sum, item) => sum + (item.copies ?? 1), 0);
    if (total > MAX_INSTANT_LABELS) {
      throw new BadRequestException(
        `${total} labels asked for; print at most ${MAX_INSTANT_LABELS} at once, or request the barcodes.labels document.`,
      );
    }
    return this.documents.renderNow(user, scope, 'barcodes.labels', 'pdf', {
      items: dto.items.map((item) => ({
        variantId: item.variantId,
        copies: item.copies ?? 1,
      })),
      layout: dto.layout,
      showPrice: dto.showPrice,
    });
  }
}
