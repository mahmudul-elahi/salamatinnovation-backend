import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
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
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import { Decimal } from 'decimal.js';
import { BypassTransform } from '../../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import { DocumentJobsService } from '../../documents/document-jobs.service.js';
import {
  GenerateSerialsDto,
  GeneratedSerialDto,
  MAX_INSTANT_SERIAL_LABELS,
  PrintSerialLabelsDto,
  SerialDetailDto,
  SerialEventListDto,
  SerialEventsQueryDto,
  SerialLabelDto,
  SerialLabelsRequestDto,
  SerialListDto,
  SerialListQueryDto,
  UpdateSerialDto,
} from '../dto/serial.dto.js';
import { SerialsService } from '../services/serials.service.js';

const SERIAL_PARAM = {
  name: 'serial',
  description: 'The unit ID or its serial number / IMEI',
};

@ApiTags('Inventory: serial numbers')
@ApiBearerAuth()
@Controller('serials')
export class SerialsController {
  constructor(
    private readonly serials: SerialsService,
    private readonly documents: DocumentJobsService,
  ) {}

  @Get()
  @RequirePermissions('inventory:read')
  @ApiOperation({
    summary: 'Serial units',
    description:
      'Every unit with a serial number or IMEI: where it is and its state. Search matches part of the serial number. unitCost needs inventory:costs.',
  })
  @ApiOkResponse({ type: SerialListDto })
  list(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Query() query: SerialListQueryDto,
  ) {
    return this.serials.list(user, scope, query);
  }

  @Get('events')
  @RequirePermissions('inventory:read')
  @ApiOperation({
    summary: 'Serial history of every unit',
    description:
      'Laravel product-serial-history: generated, printed, received, transferred (with who handed over and who received), sold… newest first. Search matches part of the serial number.',
  })
  @ApiOkResponse({ type: SerialEventListDto })
  events(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Query() query: SerialEventsQueryDto,
  ) {
    return this.serials.events(user, scope, query);
  }

  @Post('generate')
  @RequirePermissions('barcodes:write')
  @ApiOperation({
    summary: 'Make serial labels before the goods arrive',
    description:
      'Laravel product-barcode-generate for serials: units of a serial-tracked variant, typed in or random 12-digit numbers, recorded as GENERATED at the selected branch. A purchase or opening stock receives them later. Print them with POST /serials/labels/pdf.',
  })
  @ApiCreatedResponse({ type: [GeneratedSerialDto] })
  @ApiBadRequestResponse({
    description:
      'Both or neither of serials and count, an invalid serial number, or a variant not tracked by serial number.',
  })
  @ApiConflictResponse({ description: 'A serial number is already recorded.' })
  generate(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: GenerateSerialsDto,
  ) {
    return this.serials.generate(user, scope, dto);
  }

  @Post('labels')
  @HttpCode(200)
  @RequirePermissions('barcodes:read')
  @ApiOperation({
    summary: 'Print serial labels in the browser',
    description:
      "The data of each label (product, variant, warranty, MRP, the QR link); records the print in each unit's history (Laravel product-print-barcodes). mrp sets the units' MRP first.",
  })
  @ApiOkResponse({ type: [SerialLabelDto] })
  @ApiBadRequestResponse({ description: 'A unit not found in your branches.' })
  async labels(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: SerialLabelsRequestDto,
  ) {
    await this.serials.checkAccess(scope, dto.serialUnitIds);
    await this.serials.recordPrint(
      dto.serialUnitIds,
      user.id,
      dto.mrp === undefined ? null : new Decimal(dto.mrp),
    );
    return this.serials.labels(dto.serialUnitIds);
  }

  @Post('labels/pdf')
  @HttpCode(200)
  @BypassTransform()
  @RequirePermissions('barcodes:read')
  @ApiProduces('application/pdf')
  @ApiOperation({
    summary: 'Print serial labels now',
    description: `A PDF at once for up to ${MAX_INSTANT_SERIAL_LABELS} units (Laravel barcode-generated-pdf); for more, request the barcodes.serials document (POST /documents). The print is recorded in each unit's history.`,
  })
  @ApiOkResponse({ description: 'The PDF, as an attachment.' })
  @ApiBadRequestResponse({
    description: `A unit not found in your branches, or more than ${MAX_INSTANT_SERIAL_LABELS} units.`,
  })
  print(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: PrintSerialLabelsDto,
  ) {
    if (dto.serialUnitIds.length > MAX_INSTANT_SERIAL_LABELS) {
      throw new BadRequestException(
        `${dto.serialUnitIds.length} labels asked for; print at most ${MAX_INSTANT_SERIAL_LABELS} at once, or request the barcodes.serials document.`,
      );
    }
    return this.documents.renderNow(user, scope, 'barcodes.serials', 'pdf', {
      serialUnitIds: dto.serialUnitIds,
      mrp: dto.mrp,
      layout: dto.layout,
      showPrice: dto.showPrice,
    });
  }

  @Get(':serial')
  @RequirePermissions('inventory:read')
  @ApiParam(SERIAL_PARAM)
  @ApiOperation({
    summary: 'One unit with its history',
    description: 'Every event of the unit, oldest first.',
  })
  @ApiOkResponse({ type: SerialDetailDto })
  @ApiNotFoundResponse({ description: 'Not found in your branches.' })
  get(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('serial') serial: string,
  ) {
    return this.serials.findOne(user, scope, serial);
  }

  @Patch(':serial')
  @RequirePermissions('inventory:write')
  @ApiParam(SERIAL_PARAM)
  @ApiOperation({
    summary: "Change a unit's MRP",
    description:
      'Recorded in its history with the old and new MRP. Where a unit is changes only through transfers and other stock documents.',
  })
  @ApiOkResponse({ type: SerialDetailDto })
  @ApiNotFoundResponse({ description: 'Not found in your branches.' })
  update(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('serial') serial: string,
    @Body() dto: UpdateSerialDto,
  ) {
    return this.serials.updateMrp(user, scope, serial, dto.mrp);
  }

  @Delete(':serial')
  @HttpCode(204)
  @RequirePermissions('barcodes:delete')
  @ApiParam(SERIAL_PARAM)
  @ApiOperation({
    summary: 'Delete a label never received',
    description:
      'Laravel DELETE product/barcodes/{barcode}: only GENERATED units without stock history.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiBadRequestResponse({ description: 'The unit has been received.' })
  @ApiNotFoundResponse({ description: 'Not found in your branches.' })
  @ApiConflictResponse({ description: 'It is on a stock document draft.' })
  async remove(
    @CurrentBranch() scope: BranchScope,
    @Param('serial') serial: string,
  ): Promise<void> {
    await this.serials.remove(scope, serial);
  }
}
