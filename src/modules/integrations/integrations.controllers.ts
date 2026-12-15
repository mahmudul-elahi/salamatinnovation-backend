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
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  Client,
  type ClientInfo,
} from '../../common/decorators/client-info.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { ApiClientsService } from './api-clients.service.js';
import { IntegrationsHubService } from './integrations-hub.service.js';
import {
  ApiClientDto,
  ApiClientListDto,
  ApiClientWithSecretDto,
  ClientTokenDto,
  ClientTokenRequestDto,
  CreateApiClientDto,
  CreateWebhookEndpointDto,
  IntegrationListDto,
  UpdateApiClientDto,
  UpdateWebhookEndpointDto,
  WebhookDeliveryDto,
  WebhookDeliveryListDto,
  WebhookDeliveryQueryDto,
  WebhookEndpointDto,
  WebhookEndpointListDto,
  WebhookEndpointWithSecretDto,
  WebhookEventListDto,
  WebhookSecretDto,
  WebhookTestResultDto,
} from './integrations.dto.js';
import { WebhookEndpointsService } from './webhook-endpoints.service.js';
import { WEBHOOK_EVENTS } from './webhook-events.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';

const CLIENT_ID = { name: 'id', description: 'API client ID' };
const NO_CLIENT = { description: 'No API client with this ID.' };
const ENDPOINT_ID = { name: 'id', description: 'Webhook endpoint ID' };
const NO_ENDPOINT = { description: 'No webhook endpoint with this ID.' };
const NOT_GRANTABLE = {
  description:
    'A permission or branch you do not have yourself, or the client is revoked.',
};

@ApiTags('Integrations')
@ApiBearerAuth()
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly hub: IntegrationsHubService) {}

  @Get()
  @RequirePermissions('integrations:read')
  @ApiOperation({
    summary: 'Every outside service and whether it is working',
    description:
      'Chat channels, couriers, payment gateways, SMS and email, from their settings and latest traffic. Set them up at settingsPath.',
  })
  @ApiOkResponse({ type: IntegrationListDto })
  async list(): Promise<IntegrationListDto> {
    return { items: await this.hub.list() };
  }
}

@ApiTags('Integrations')
@ApiBearerAuth()
@Controller('api-clients')
export class ApiClientsController {
  constructor(private readonly clients: ApiClientsService) {}

  @Get()
  @RequirePermissions('api_clients:manage')
  @ApiOperation({ summary: 'API keys for outside systems' })
  @ApiOkResponse({ type: ApiClientListDto })
  async list(): Promise<ApiClientListDto> {
    return { items: await this.clients.list() };
  }

  @Get(':id')
  @RequirePermissions('api_clients:manage')
  @ApiParam(CLIENT_ID)
  @ApiOperation({ summary: 'An API key' })
  @ApiOkResponse({ type: ApiClientDto })
  @ApiNotFoundResponse(NO_CLIENT)
  get(@Param('id', ParseUUIDPipe) id: string): Promise<ApiClientDto> {
    return this.clients.get(id);
  }

  @Post()
  @RequirePermissions('api_clients:manage')
  @ApiOperation({
    summary: 'Make an API key',
    description:
      'The answer is the only time clientSecret is shown. The outside system trades clientId and clientSecret for a token at POST /auth/client-token.',
  })
  @ApiCreatedResponse({ type: ApiClientWithSecretDto })
  @ApiForbiddenResponse(NOT_GRANTABLE)
  create(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateApiClientDto,
  ): Promise<ApiClientWithSecretDto> {
    return this.clients.create(user, scope, dto);
  }

  @Patch(':id')
  @RequirePermissions('api_clients:manage')
  @ApiParam(CLIENT_ID)
  @ApiOperation({
    summary: 'Rename it, or change what it may do',
    description:
      'permissions and branchIds replace the current ones. Only a key that can do no more than you can be changed.',
  })
  @ApiOkResponse({ type: ApiClientDto })
  @ApiForbiddenResponse(NOT_GRANTABLE)
  @ApiNotFoundResponse(NO_CLIENT)
  update(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateApiClientDto,
  ): Promise<ApiClientDto> {
    return this.clients.update(user, scope, id, dto);
  }

  @Post(':id/rotate')
  @HttpCode(200)
  @RequirePermissions('api_clients:manage')
  @ApiParam(CLIENT_ID)
  @ApiOperation({
    summary: 'Give it a new secret',
    description:
      'The old secret and every token made with it stop working at once. The new clientSecret is shown only now.',
  })
  @ApiOkResponse({ type: ApiClientWithSecretDto })
  @ApiForbiddenResponse(NOT_GRANTABLE)
  @ApiNotFoundResponse(NO_CLIENT)
  rotate(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<ApiClientWithSecretDto> {
    return this.clients.rotate(user, id);
  }

  @Post(':id/revoke')
  @HttpCode(200)
  @RequirePermissions('api_clients:manage')
  @ApiParam(CLIENT_ID)
  @ApiOperation({
    summary: 'End the key for good',
    description: 'Its tokens stop working at once. It stays in the list.',
  })
  @ApiOkResponse({ type: ApiClientDto })
  @ApiForbiddenResponse({ description: 'Already revoked.' })
  @ApiNotFoundResponse(NO_CLIENT)
  revoke(@Param('id', ParseUUIDPipe) id: string): Promise<ApiClientDto> {
    return this.clients.revoke(id);
  }
}

@ApiTags('Integrations')
@Controller('auth')
export class ClientTokenController {
  constructor(private readonly clients: ApiClientsService) {}

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('client-token')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Trade an API key for an access token',
    description:
      'For outside systems. Send the token as Authorization: Bearer; when it runs out (expiresIn seconds), ask again. There is no refresh token.',
  })
  @ApiOkResponse({ type: ClientTokenDto })
  @ApiUnauthorizedResponse({
    description: 'Wrong or revoked key (the same answer for each).',
  })
  @ApiTooManyRequestsResponse({ description: 'More than 30 a minute.' })
  token(
    @Body() dto: ClientTokenRequestDto,
    @Client() client: ClientInfo,
  ): Promise<ClientTokenDto> {
    return this.clients.token(dto, client);
  }
}

@ApiTags('Integrations')
@ApiBearerAuth()
@Controller('webhook-endpoints')
export class WebhookEndpointsController {
  constructor(private readonly endpoints: WebhookEndpointsService) {}

  @Get('events')
  @RequirePermissions('webhooks:manage')
  @ApiOperation({
    summary: 'The events an endpoint can subscribe to',
    description:
      'Every delivery is POST JSON { id, event, occurredAt, data }. data has the record id (and label); read the rest through the API. Check X-Webhook-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with the secret>, and refuse ones older than 5 minutes. id is the same on a redelivery: use it to skip repeats.',
  })
  @ApiOkResponse({ type: WebhookEventListDto })
  events(): WebhookEventListDto {
    return { items: [...WEBHOOK_EVENTS] };
  }

  @Get()
  @RequirePermissions('webhooks:manage')
  @ApiOperation({ summary: 'Where webhooks are sent' })
  @ApiOkResponse({ type: WebhookEndpointListDto })
  async list(): Promise<WebhookEndpointListDto> {
    return { items: await this.endpoints.list() };
  }

  @Get(':id')
  @RequirePermissions('webhooks:manage')
  @ApiParam(ENDPOINT_ID)
  @ApiOperation({ summary: 'A webhook endpoint' })
  @ApiOkResponse({ type: WebhookEndpointDto })
  @ApiNotFoundResponse(NO_ENDPOINT)
  get(@Param('id', ParseUUIDPipe) id: string): Promise<WebhookEndpointDto> {
    return this.endpoints.get(id);
  }

  @Post()
  @RequirePermissions('webhooks:manage')
  @ApiOperation({
    summary: 'Add a webhook endpoint',
    description:
      'The answer is the only time the signing secret is shown. Try it with POST /webhook-endpoints/{id}/test.',
  })
  @ApiCreatedResponse({ type: WebhookEndpointWithSecretDto })
  @ApiBadRequestResponse({
    description: 'Not https, a private or local address, or an unknown event.',
  })
  create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateWebhookEndpointDto,
  ): Promise<WebhookEndpointWithSecretDto> {
    return this.endpoints.create(user.id, dto);
  }

  @Patch(':id')
  @RequirePermissions('webhooks:manage')
  @ApiParam(ENDPOINT_ID)
  @ApiOperation({
    summary: 'Edit a webhook endpoint',
    description: 'events replaces the subscribed events.',
  })
  @ApiOkResponse({ type: WebhookEndpointDto })
  @ApiBadRequestResponse({
    description: 'Not https, a private or local address, or an unknown event.',
  })
  @ApiNotFoundResponse(NO_ENDPOINT)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWebhookEndpointDto,
  ): Promise<WebhookEndpointDto> {
    return this.endpoints.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('webhooks:manage')
  @ApiParam(ENDPOINT_ID)
  @ApiOperation({ summary: 'Delete a webhook endpoint and its delivery log' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse(NO_ENDPOINT)
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.endpoints.remove(id);
  }

  @Post(':id/pause')
  @HttpCode(200)
  @RequirePermissions('webhooks:manage')
  @ApiParam(ENDPOINT_ID)
  @ApiOperation({
    summary: 'Stop sending to it',
    description: 'Events that happen while it is paused are not kept for it.',
  })
  @ApiOkResponse({ type: WebhookEndpointDto })
  @ApiNotFoundResponse(NO_ENDPOINT)
  pause(@Param('id', ParseUUIDPipe) id: string): Promise<WebhookEndpointDto> {
    return this.endpoints.pause(id);
  }

  @Post(':id/resume')
  @HttpCode(200)
  @RequirePermissions('webhooks:manage')
  @ApiParam(ENDPOINT_ID)
  @ApiOperation({
    summary: 'Start sending again',
    description:
      'For a PAUSED endpoint, or a FAILING one once its receiver is fixed. The failure count goes back to 0.',
  })
  @ApiOkResponse({ type: WebhookEndpointDto })
  @ApiNotFoundResponse(NO_ENDPOINT)
  resume(@Param('id', ParseUUIDPipe) id: string): Promise<WebhookEndpointDto> {
    return this.endpoints.resume(id);
  }

  @Post(':id/rotate-secret')
  @HttpCode(200)
  @RequirePermissions('webhooks:manage')
  @ApiParam(ENDPOINT_ID)
  @ApiOperation({
    summary: 'A new signing secret',
    description: 'The old one stops at once. Shown only now.',
  })
  @ApiOkResponse({ type: WebhookSecretDto })
  @ApiNotFoundResponse(NO_ENDPOINT)
  rotateSecret(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<WebhookSecretDto> {
    return this.endpoints.rotateSecret(id);
  }

  @Post(':id/test')
  @IdempotentRoute()
  @HttpCode(200)
  @RequirePermissions('webhooks:manage')
  @ApiParam(ENDPOINT_ID)
  @ApiOperation({
    summary: 'Send a "ping" now',
    description:
      'Waits for the answer (up to 10 seconds). Works on a paused endpoint too, and does not count towards stopping it.',
  })
  @ApiOkResponse({ type: WebhookTestResultDto })
  @ApiNotFoundResponse(NO_ENDPOINT)
  test(@Param('id', ParseUUIDPipe) id: string): Promise<WebhookTestResultDto> {
    return this.endpoints.test(id);
  }

  @Get(':id/deliveries')
  @RequirePermissions('webhooks:manage')
  @ApiParam(ENDPOINT_ID)
  @ApiOperation({
    summary: 'What was sent to it, and what it answered',
    description: 'Kept for 30 days.',
  })
  @ApiOkResponse({ type: WebhookDeliveryListDto })
  @ApiNotFoundResponse(NO_ENDPOINT)
  deliveries(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: WebhookDeliveryQueryDto,
  ): Promise<WebhookDeliveryListDto> {
    return this.endpoints.deliveries(id, query);
  }

  @Post(':id/deliveries/:deliveryId/redeliver')
  @IdempotentRoute()
  @RequirePermissions('webhooks:manage')
  @ApiParam(ENDPOINT_ID)
  @ApiParam({ name: 'deliveryId', description: 'Delivery ID' })
  @ApiOperation({
    summary: 'Send a delivery again',
    description:
      'A new delivery with the same body (same id), queued with retries.',
  })
  @ApiCreatedResponse({ type: WebhookDeliveryDto })
  @ApiBadRequestResponse({ description: 'The endpoint is not active.' })
  @ApiNotFoundResponse({ description: 'No such endpoint or delivery.' })
  redeliver(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
  ): Promise<WebhookDeliveryDto> {
    return this.endpoints.redeliver(id, deliveryId);
  }
}
