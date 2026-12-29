import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import {
  ApiClientEnvironment,
  WebhookDeliveryStatus,
  WebhookEndpointStatus,
} from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PERMISSION_NAMES } from '../../common/constants/permissions.constants.js';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../common/validation/optional-not-null.js';
import { BranchSummaryDto } from '../branches/dto/branch.dto.js';
import { UserRefDto } from '../inventory/dto/common.dto.js';
import { WEBHOOK_EVENT_NAMES } from './webhook-events.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** What an endpoint may subscribe to: the catalog, or "*" for all of it. */
const SUBSCRIBABLE = ['*', ...WEBHOOK_EVENT_NAMES];

// ================================================================ webhooks

export class WebhookEventInfoDto {
  @ApiProperty({ example: 'order.status_changed' }) name!: string;
  @ApiProperty() description!: string;
}

export class WebhookEventListDto {
  @ApiProperty({ type: [WebhookEventInfoDto] }) items!: WebhookEventInfoDto[];
}

export class CreateWebhookEndpointDto {
  @ApiProperty({ maxLength: 100, example: 'Accounting sync' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    maxLength: 2048,
    example: 'https://erp.example.com/hooks/salamat',
    description:
      'https only, on a public address (private and local addresses are refused)',
  })
  @Transform(trim)
  @IsUrl({ protocols: ['https'], require_protocol: true, require_tld: true })
  @MaxLength(2048)
  url!: string;

  @ApiProperty({
    type: [String],
    enum: SUBSCRIBABLE,
    example: ['order.created', 'order.status_changed'],
    description:
      'Events to send; "*" sends every event. GET /webhook-endpoints/events lists them.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SUBSCRIBABLE.length)
  @ArrayUnique()
  @IsIn(SUBSCRIBABLE, { each: true })
  events!: string[];
}

export class UpdateWebhookEndpointDto extends PartialType(
  CreateWebhookEndpointDto,
  UPDATE_DTO_OPTIONS,
) {}

export class WebhookEndpointDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() url!: string;
  @ApiProperty({ type: [String], enum: SUBSCRIBABLE }) events!: string[];
  @ApiProperty({
    enum: WebhookEndpointStatus,
    enumName: 'WebhookEndpointStatus',
    description:
      'FAILING: stopped after too many failed deliveries in a row; POST …/resume starts it again',
  })
  status!: WebhookEndpointStatus;
  @ApiProperty({ description: 'Deliveries that failed every retry, in a row' })
  failureCount!: number;
  @ApiProperty({ type: Date, nullable: true }) lastDeliveryAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) lastSuccessAt!: Date | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
}

export class WebhookEndpointListDto {
  @ApiProperty({ type: [WebhookEndpointDto] }) items!: WebhookEndpointDto[];
}

export class WebhookSecretDto {
  @ApiProperty({
    example: 'whsec_3q2-…',
    description:
      'Signs every delivery (X-Webhook-Signature). Shown only now: store it.',
  })
  secret!: string;
}

export class WebhookEndpointWithSecretDto extends WebhookEndpointDto {
  @ApiProperty({
    description:
      'Signs every delivery (X-Webhook-Signature). Shown only now: store it.',
  })
  secret!: string;
}

export class WebhookDeliveryQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    enum: WebhookDeliveryStatus,
    enumName: 'WebhookDeliveryStatus',
  })
  @IsOptional()
  @IsEnum(WebhookDeliveryStatus)
  status?: WebhookDeliveryStatus;

  @ApiPropertyOptional({ enum: ['ping', ...WEBHOOK_EVENT_NAMES] })
  @IsOptional()
  @IsIn(['ping', ...WEBHOOK_EVENT_NAMES])
  event?: string;

  @ApiPropertyOptional({ enum: ['createdAt'], default: 'createdAt' })
  @IsOptional()
  @IsIn(['createdAt'])
  declare sortBy?: 'createdAt';
}

export class WebhookDeliveryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'order.created' }) event!: string;
  @ApiProperty({
    enum: WebhookDeliveryStatus,
    enumName: 'WebhookDeliveryStatus',
    description: 'PENDING while it is still being tried',
  })
  status!: WebhookDeliveryStatus;
  @ApiProperty() attempts!: number;
  @ApiProperty({ type: Number, nullable: true, example: 200 })
  responseStatus!: number | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The start of what the receiver answered',
  })
  responseBody!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Why it failed' })
  error!: string | null;
  @ApiProperty({ type: Number, nullable: true }) durationMs!: number | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'The JSON body sent: { id, event, occurredAt, data }',
  })
  payload!: Record<string, unknown>;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ type: Date, nullable: true }) deliveredAt!: Date | null;
}

export class WebhookDeliveryListDto {
  @ApiProperty({ type: [WebhookDeliveryDto], description: 'Newest first' })
  items!: WebhookDeliveryDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class WebhookTestResultDto {
  @ApiProperty({ description: 'The receiver answered 2xx' }) ok!: boolean;
  @ApiProperty({ type: WebhookDeliveryDto }) delivery!: WebhookDeliveryDto;
}

// ============================================================= API clients

export class CreateApiClientDto {
  @ApiProperty({ maxLength: 100, example: 'Accounting software' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    type: [String],
    enum: PERMISSION_NAMES,
    description:
      'What the key may do. Only permissions you hold yourself can be given.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsIn(PERMISSION_NAMES, { each: true })
  permissions!: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'Branches the key works in (not needed with branches:access_all). Only your own branches.',
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('all', { each: true })
  branchIds?: string[];

  @ApiPropertyOptional({
    enum: ApiClientEnvironment,
    enumName: 'ApiClientEnvironment',
    default: ApiClientEnvironment.PRODUCTION,
    description:
      'A SANDBOX key reads the same live data its permissions allow, but every change is refused (403 SANDBOX_READ_ONLY). Fixed afterwards: make a new key to go to production.',
  })
  @IsOptionalNotNull()
  @IsEnum(ApiClientEnvironment)
  environment?: ApiClientEnvironment;
}

export class UpdateApiClientDto extends PartialType(
  OmitType(CreateApiClientDto, ['environment']),
  UPDATE_DTO_OPTIONS,
) {}

export class ApiClientDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({
    example: 'ck_5f1c0a…',
    description: 'The public half of the key',
  })
  clientId!: string;
  @ApiProperty({ type: [String], enum: PERMISSION_NAMES })
  permissions!: string[];
  @ApiProperty({ type: [BranchSummaryDto] }) branches!: BranchSummaryDto[];
  @ApiProperty({
    enum: ApiClientEnvironment,
    enumName: 'ApiClientEnvironment',
  })
  environment!: ApiClientEnvironment;
  @ApiProperty({ enum: ['ACTIVE', 'REVOKED'] }) status!: 'ACTIVE' | 'REVOKED';
  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'When it last asked for a token',
  })
  lastUsedAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) revokedAt!: Date | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
}

export class ApiClientListDto {
  @ApiProperty({ type: [ApiClientDto] }) items!: ApiClientDto[];
}

export class ApiClientWithSecretDto extends ApiClientDto {
  @ApiProperty({
    example: 'sk_Jx8…',
    description: 'The secret half of the key. Shown only now: store it.',
  })
  clientSecret!: string;
}

export class ClientTokenRequestDto {
  @ApiProperty({ example: 'ck_5f1c0a…' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  clientId!: string;

  @ApiProperty({ example: 'sk_Jx8…' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  clientSecret!: string;
}

export class ClientTokenDto {
  @ApiProperty({ description: 'Send as Authorization: Bearer <accessToken>' })
  accessToken!: string;
  @ApiProperty({ example: 'Bearer' }) tokenType!: 'Bearer';
  @ApiProperty({
    example: 900,
    description: 'Seconds until it runs out; then ask for a new one',
  })
  expiresIn!: number;
}

// ===================================================================== hub

export const INTEGRATION_STATUSES = [
  'CONNECTED',
  'WARNING',
  'DISCONNECTED',
] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

export const INTEGRATION_CATEGORIES = [
  'CHAT',
  'COURIER',
  'PAYMENT',
  'MESSAGING',
] as const;
export type IntegrationCategory = (typeof INTEGRATION_CATEGORIES)[number];

export class IntegrationDto {
  @ApiProperty({ example: 'pathao' }) key!: string;
  @ApiProperty({ example: 'Pathao' }) name!: string;
  @ApiProperty({
    enum: INTEGRATION_CATEGORIES,
    enumName: 'IntegrationCategory',
  })
  category!: IntegrationCategory;
  @ApiProperty({
    enum: INTEGRATION_STATUSES,
    enumName: 'IntegrationStatus',
    description:
      'CONNECTED: set up; WARNING: set up but needs a look (see problem); DISCONNECTED: not set up',
  })
  status!: IntegrationStatus;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Which account it uses, e.g. a phone number ID or store ID',
  })
  accountName!: string | null;
  @ApiProperty({
    type: Date,
    nullable: true,
    description: 'Last message, parcel update or payment through it',
  })
  lastActivityAt!: Date | null;
  @ApiProperty({ type: String, nullable: true, example: 'Sandbox mode is on' })
  problem!: string | null;
  @ApiProperty({
    example: '/settings/couriers',
    description: 'Where it is set up (GET/PATCH)',
  })
  settingsPath!: string;
}

export class IntegrationListDto {
  @ApiProperty({ type: [IntegrationDto] }) items!: IntegrationDto[];
}
