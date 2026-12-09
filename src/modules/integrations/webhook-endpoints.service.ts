import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AuditAction,
  Prisma,
  WebhookDeliveryStatus,
  WebhookEndpointStatus,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { createPaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import { PrismaService } from '../../database/prisma.service.js';
import { SecretBox } from '../../infrastructure/crypto/secret-box.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import {
  checkUrl,
  FetchRefusedError,
} from '../product-content/scraping/safe-fetch.js';
import type {
  CreateWebhookEndpointDto,
  UpdateWebhookEndpointDto,
  WebhookDeliveryDto,
  WebhookDeliveryListDto,
  WebhookDeliveryQueryDto,
  WebhookEndpointDto,
  WebhookEndpointWithSecretDto,
  WebhookSecretDto,
  WebhookTestResultDto,
} from './integrations.dto.js';
import {
  WebhookDispatcher,
  type WebhookEnvelope,
} from './webhook-dispatcher.service.js';
import { PING_EVENT, WEBHOOKS_CHANGED_EVENT } from './webhook-events.js';
import { newWebhookSecret } from './webhook-signature.js';

const ENDPOINT = {
  createdBy: { select: { id: true, name: true } },
} as const satisfies Prisma.WebhookEndpointInclude;
type EndpointRow = Prisma.WebhookEndpointGetPayload<{
  include: typeof ENDPOINT;
}>;
type DeliveryRow = Prisma.WebhookDeliveryGetPayload<object>;

/** Where webhooks go: endpoints, their secrets, tests and delivery log. */
@Injectable()
export class WebhookEndpointsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly box: SecretBox,
    private readonly dispatcher: WebhookDispatcher,
    private readonly events: EventEmitter2,
  ) {}

  async list(): Promise<WebhookEndpointDto[]> {
    const rows = await this.prisma.webhookEndpoint.findMany({
      include: ENDPOINT,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(endpointDto);
  }

  async get(id: string): Promise<WebhookEndpointDto> {
    return endpointDto(await this.load(id));
  }

  async create(
    actorId: string,
    dto: CreateWebhookEndpointDto,
  ): Promise<WebhookEndpointWithSecretDto> {
    publicUrl(dto.url);
    const secret = newWebhookSecret();
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.webhookEndpoint.create({
        data: {
          name: dto.name,
          url: dto.url,
          events: dto.events,
          secret: this.box.seal(secret),
          createdById: actorId,
        },
        include: ENDPOINT,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.WebhookEndpoint,
          entityId: created.id,
          entityLabel: created.name,
          action: AuditAction.CREATED,
          after: snapshot(created),
        },
        tx,
      );
      return created;
    });
    this.changed();
    return { ...endpointDto(row), secret };
  }

  async update(
    id: string,
    dto: UpdateWebhookEndpointDto,
  ): Promise<WebhookEndpointDto> {
    const before = await this.load(id);
    if (dto.url) publicUrl(dto.url);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.webhookEndpoint.update({
        where: { id },
        data: { name: dto.name, url: dto.url, events: dto.events },
        include: ENDPOINT,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.WebhookEndpoint,
          entityId: id,
          entityLabel: updated.name,
          action: AuditAction.UPDATED,
          before: snapshot(before),
          after: snapshot(updated),
        },
        tx,
      );
      return updated;
    });
    this.changed();
    return endpointDto(row);
  }

  async remove(id: string): Promise<void> {
    const before = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.webhookEndpoint.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.WebhookEndpoint,
          entityId: id,
          entityLabel: before.name,
          action: AuditAction.DELETED,
          before: snapshot(before),
        },
        tx,
      );
    });
    this.changed();
  }

  /** Stops sending; new events are not kept for it meanwhile. */
  pause(id: string): Promise<WebhookEndpointDto> {
    return this.setStatus(id, WebhookEndpointStatus.PAUSED);
  }

  /** Starts sending again, with the failure count back at zero. */
  resume(id: string): Promise<WebhookEndpointDto> {
    return this.setStatus(id, WebhookEndpointStatus.ACTIVE);
  }

  /** A new signing secret; the old one stops working at once. */
  async rotateSecret(id: string): Promise<WebhookSecretDto> {
    const endpoint = await this.load(id);
    const secret = newWebhookSecret();
    await this.prisma.$transaction(async (tx) => {
      await tx.webhookEndpoint.update({
        where: { id },
        data: { secret: this.box.seal(secret) },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.WebhookEndpoint,
          entityId: id,
          entityLabel: endpoint.name,
          action: AuditAction.UPDATED,
          before: { secret: 'old' },
          after: { secret: 'new' },
        },
        tx,
      );
    });
    return { secret };
  }

  /**
   * Sends a "ping" now and waits for the answer. Kept in the delivery log;
   * it does not count towards stopping the endpoint.
   */
  async test(id: string): Promise<WebhookTestResultDto> {
    const endpoint = await this.load(id);
    const payload: WebhookEnvelope = {
      id: randomUUID(),
      event: PING_EVENT,
      occurredAt: new Date().toISOString(),
      data: { endpointId: endpoint.id, name: endpoint.name },
    };
    const deliveryId = randomUUID();
    const result = await this.dispatcher.attempt(
      endpoint,
      deliveryId,
      payload as unknown as Prisma.JsonObject,
    );
    const delivery = await this.prisma.webhookDelivery.create({
      data: {
        id: deliveryId,
        endpointId: id,
        event: PING_EVENT,
        payload: payload as unknown as Prisma.InputJsonObject,
        attempts: 1,
        status: result.ok
          ? WebhookDeliveryStatus.SUCCEEDED
          : WebhookDeliveryStatus.FAILED,
        deliveredAt: result.ok ? new Date() : null,
        ...this.dispatcher.outcome(result),
      },
    });
    return { ok: result.ok, delivery: deliveryDto(delivery) };
  }

  async deliveries(
    id: string,
    query: WebhookDeliveryQueryDto,
  ): Promise<WebhookDeliveryListDto> {
    await this.load(id);
    const where: Prisma.WebhookDeliveryWhereInput = {
      endpointId: id,
      status: query.status,
      event: query.event,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.webhookDelivery.findMany({
        where,
        orderBy: [{ createdAt: query.sortOrder }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.webhookDelivery.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(deliveryDto),
      total,
      query.page,
      query.limit,
    );
  }

  /** Sends a delivery's payload again, as a new delivery (same event id). */
  async redeliver(id: string, deliveryId: string): Promise<WebhookDeliveryDto> {
    const endpoint = await this.load(id);
    const original = await this.prisma.webhookDelivery.findFirst({
      where: { id: deliveryId, endpointId: id },
    });
    if (!original) throw new NotFoundException('Delivery not found.');
    if (endpoint.status !== WebhookEndpointStatus.ACTIVE) {
      throw new BadRequestException(
        'The endpoint is not active: resume it first.',
      );
    }
    const copy = await this.prisma.webhookDelivery.create({
      data: {
        endpointId: id,
        event: original.event,
        payload: original.payload as Prisma.InputJsonObject,
      },
    });
    await this.dispatcher.enqueue([copy.id]);
    return deliveryDto(copy);
  }

  private async setStatus(
    id: string,
    status: WebhookEndpointStatus,
  ): Promise<WebhookEndpointDto> {
    const before = await this.load(id);
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.webhookEndpoint.update({
        where: { id },
        data: {
          status,
          ...(status === WebhookEndpointStatus.ACTIVE && { failureCount: 0 }),
        },
        include: ENDPOINT,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.WebhookEndpoint,
          entityId: id,
          entityLabel: updated.name,
          action: AuditAction.UPDATED,
          before: { status: before.status },
          after: { status: updated.status },
        },
        tx,
      );
      return updated;
    });
    this.changed();
    return endpointDto(row);
  }

  private async load(id: string): Promise<EndpointRow> {
    const row = await this.prisma.webhookEndpoint.findUnique({
      where: { id },
      include: ENDPOINT,
    });
    if (!row) throw new NotFoundException('Webhook endpoint not found.');
    return row;
  }

  /** The audit log's cache of subscribed events is out of date. */
  private changed(): void {
    this.events.emit(WEBHOOKS_CHANGED_EVENT);
  }
}

/** Refuses private and local addresses (checked again when sending). */
function publicUrl(url: string): void {
  try {
    checkUrl(url);
  } catch (err) {
    if (err instanceof FetchRefusedError) {
      throw new BadRequestException(
        err.message.replace('Pages on', 'Webhooks to'),
      );
    }
    throw err;
  }
}

function snapshot(row: EndpointRow) {
  return { name: row.name, url: row.url, events: row.events.join(', ') };
}

function endpointDto(row: EndpointRow): WebhookEndpointDto {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    events: row.events,
    status: row.status,
    failureCount: row.failureCount,
    lastDeliveryAt: row.lastDeliveryAt,
    lastSuccessAt: row.lastSuccessAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

function deliveryDto(row: DeliveryRow): WebhookDeliveryDto {
  return {
    id: row.id,
    event: row.event,
    status: row.status,
    attempts: row.attempts,
    responseStatus: row.responseStatus,
    responseBody: row.responseBody,
    error: row.error,
    durationMs: row.durationMs,
    payload: row.payload as Record<string, unknown>,
    createdAt: row.createdAt,
    deliveredAt: row.deliveredAt,
  };
}
