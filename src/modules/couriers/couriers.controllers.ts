import {
  Body,
  Controller,
  Get,
  HttpCode,
  MaxFileSizeValidator,
  NotFoundException,
  Param,
  ParseEnumPipe,
  ParseFilePipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadGatewayResponse,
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
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { CourierProvider } from '@prisma/client';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { COURIERS_SETTINGS } from '../settings/definitions/delivery.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { COURIER_NAMES, object } from './courier.js';
import { CourierImports } from './courier-imports.service.js';
import { CourierWebhooks } from './courier-webhooks.service.js';
import {
  BookShipmentDto,
  CourierListDto,
  CourierPlaceListDto,
  FraudCheckDto,
  FraudQueryDto,
  PathaoSyncDto,
  PlaceQueryDto,
  ShipmentDto,
  ShipmentListDto,
  ShipmentQueryDto,
  ShipmentTrackingDto,
  SteadfastImportDto,
  SyncPathaoDto,
} from './couriers.dto.js';
import { FraudChecks } from './fraud-check.service.js';
import { Shipments } from './shipments.service.js';

const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

/** "pathao" in the path. */
const ProviderPipe = {
  transform: (value: string) =>
    new ParseEnumPipe(CourierProvider).transform(value.toUpperCase(), {
      type: 'param',
    }),
};
const ProviderParam = () =>
  ApiParam({ name: 'provider', enum: ['pathao', 'steadfast', 'redx'] });

@ApiTags('Couriers')
@ApiBearerAuth()
@Controller('couriers')
export class CouriersController {
  constructor(
    private readonly shipments: Shipments,
    private readonly imports: CourierImports,
  ) {}

  @Get()
  @RequirePermissions('couriers:read')
  @ApiOperation({ summary: 'The couriers, and which are set up' })
  @ApiOkResponse({ type: CourierListDto })
  async list(): Promise<CourierListDto> {
    return {
      items: await Promise.all(
        Object.values(CourierProvider).map(async (provider) => {
          const courier = this.shipments.courier(provider);
          return {
            provider,
            name: COURIER_NAMES[provider],
            isConfigured: await courier.isConfigured(),
            places: Object.keys(courier.places),
          };
        }),
      ),
    };
  }

  @Get('pathao/sync')
  @RequirePermissions('couriers:read')
  @ApiOperation({ summary: 'How the last Pathao sync went' })
  @ApiOkResponse({ type: PathaoSyncDto })
  lastSync() {
    return this.imports.lastSync();
  }

  @Post('pathao/sync')
  @HttpCode(202)
  @RequirePermissions('couriers:read', 'couriers:sync')
  @ApiOperation({
    summary: 'Fetch the orders of a Pathao store',
    description:
      'Runs in the background: read GET /api/couriers/pathao/sync until it is done.',
  })
  @ApiConflictResponse({ description: 'One is running, or Pathao is off.' })
  sync(
    @CurrentUser() user: RequestUser,
    @Body() dto: SyncPathaoDto,
  ): Promise<PathaoSyncDto> {
    return this.imports.startSync(user.id, dto.storeId);
  }

  @Post('steadfast/import')
  @HttpCode(200)
  @RequirePermissions('couriers:read', 'couriers:import')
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
          description: "Steadfast's order export, .xlsx or .csv, up to 10 MB",
        },
      },
    },
  })
  @ApiOperation({
    summary: "Import Steadfast's order export",
    description:
      'Adds the orders we do not have and updates the others; the same file can be imported again.',
  })
  @ApiOkResponse({ type: SteadfastImportDto })
  @ApiUnprocessableEntityResponse({ description: 'Columns are missing.' })
  import(
    @CurrentUser() user: RequestUser,
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: MAX_IMPORT_BYTES })],
      }),
    )
    file: FileToUpload,
  ) {
    return this.imports.importSteadfast(user.id, file.buffer);
  }

  @Get(':provider/:places')
  @RequirePermissions('couriers:read')
  @ApiOperation({
    summary: "A courier's places",
    description:
      'Pathao: stores, cities, zones (parentId: city), areas (parentId: zone). Steadfast: districts, thanas (parentId: district). RedX: stores, areas. While the courier is not set up, stores is empty and the other lists answer 503.',
  })
  @ProviderParam()
  @ApiParam({ name: 'places', example: 'cities' })
  @ApiOkResponse({ type: CourierPlaceListDto })
  @ApiNotFoundResponse({ description: 'The courier has no such list.' })
  @ApiBadGatewayResponse({ description: 'The courier does not answer.' })
  @ApiServiceUnavailableResponse({ description: 'The courier is not set up.' })
  async places(
    @Param('provider', ProviderPipe) provider: CourierProvider,
    @Param('places') name: string,
    @Query() query: PlaceQueryDto,
  ): Promise<CourierPlaceListDto> {
    const courier = this.shipments.courier(provider);
    const { places } = courier;
    if (!Object.hasOwn(places, name)) {
      throw new NotFoundException(`${COURIER_NAMES[provider]} has no ${name}.`);
    }
    // A screen lists the stores before anyone chose this courier.
    if (name === 'stores' && !(await courier.isConfigured())) {
      return { items: [], isConfigured: false };
    }
    const items = await places[name](query.parentId);
    const search = query.search?.trim().toLowerCase();
    return {
      items: search
        ? items.filter((p) => p.name.toLowerCase().includes(search))
        : items,
      isConfigured: true,
    };
  }
}

@ApiTags('Couriers')
@ApiBearerAuth()
@Controller()
export class ShipmentsController {
  constructor(
    private readonly shipments: Shipments,
    private readonly fraud: FraudChecks,
  ) {}

  @Post('sales/:id/shipments')
  @IdempotentRoute()
  @RequirePermissions('sales:read', 'couriers:write')
  @ApiOperation({
    summary: 'Book a courier for a sale',
    description:
      'Recipient, address and the cash to collect come from the sale unless given.',
  })
  @ApiCreatedResponse({ type: ShipmentDto })
  @ApiNotFoundResponse({ description: 'No such sale.' })
  @ApiBadRequestResponse({ description: 'Also what the courier refuses.' })
  @ApiConflictResponse({ description: 'The sale already has a parcel.' })
  @ApiBadGatewayResponse({
    description:
      'The courier does not answer. Look there before booking again: it may have the order.',
  })
  book(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BookShipmentDto,
  ) {
    return this.shipments.book(user.id, scope, id, dto);
  }

  @Get('shipments')
  @RequirePermissions('couriers:read')
  @ApiOperation({
    summary: 'Parcels at the couriers, newest first, with totals',
    description:
      'Includes those made at the courier that belong to no sale, unless branchId is given.',
  })
  @ApiOkResponse({ type: ShipmentListDto })
  list(@CurrentBranch() scope: BranchScope, @Query() query: ShipmentQueryDto) {
    return this.shipments.list(scope, query);
  }

  @Get('shipments/:id/track')
  @RequirePermissions('couriers:read')
  @ApiOperation({
    summary: 'A parcel with its history; asks the courier for the status now',
  })
  @ApiOkResponse({ type: ShipmentTrackingDto })
  @ApiNotFoundResponse()
  track(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.shipments.track(scope, id);
  }

  @Get('fraud-check/:phone')
  @RequirePermissions('couriers:read')
  @ApiOperation({ summary: 'How often a phone number takes its parcels' })
  @ApiOkResponse({ type: FraudCheckDto })
  @ApiBadRequestResponse({ description: 'Not a phone number.' })
  check(@Param('phone') phone: string, @Query() query: FraudQueryDto) {
    return this.fraud.check(phone, query.live);
  }
}

@ApiTags('Webhooks')
@Public()
@SkipThrottle()
@Controller('webhooks/couriers')
export class CourierWebhooksController {
  constructor(
    private readonly webhooks: CourierWebhooks,
    private readonly settings: SettingsService,
  ) {}

  @Post(':provider')
  @HttpCode(202)
  @ApiOperation({
    summary: 'Status messages of a courier',
    description:
      'Pathao: header X-PATHAO-Signature. Steadfast: a Bearer token. RedX: ?token= or a Bearer token.',
  })
  @ProviderParam()
  @ApiUnauthorizedResponse({ description: 'Wrong or missing secret.' })
  async receive(
    @Param('provider', ProviderPipe) provider: CourierProvider,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: unknown,
    @Query('token') token?: string,
  ) {
    await this.webhooks.receive(provider, {
      body: object(body),
      headers: req.headers,
      token: typeof token === 'string' ? token : undefined,
    });
    if (provider === CourierProvider.PATHAO) {
      const s = await this.settings.get(COURIERS_SETTINGS);
      if (s.pathaoWebhookIntegrationSecret) {
        res.setHeader(
          'X-Pathao-Merchant-Webhook-Integration-Secret',
          s.pathaoWebhookIntegrationSecret,
        );
      }
    }
    return { received: true };
  }
}
