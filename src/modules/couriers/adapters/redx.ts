import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { CourierProvider } from '@prisma/client';
import { RedisService } from '../../../infrastructure/redis/redis.service.js';
import { type Json, text } from '../../orders/gateways/gateway.js';
import { COURIERS_SETTINGS } from '../../settings/definitions/delivery.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import {
  bearer,
  type Booked,
  type Booking,
  callCourier,
  type Courier,
  type CourierNews,
  type CourierPlace,
  courierTime,
  notSetUp,
  rows,
  sameSecret,
  type WebhookRequest,
} from '../courier.js';

const NAME = 'RedX';
const DAY_MS = 86_400_000;

@Injectable()
export class RedxCourier implements Courier {
  readonly provider = CourierProvider.REDX;

  readonly places = {
    areas: () =>
      this.list('areas', 'areas', (row) => [
        row.post_code,
        row.district_name,
        row.division_name,
      ]),
    stores: () =>
      this.list('pickup/stores', 'pickup_stores', (row) => [
        row.address,
        row.area_name,
      ]),
  };

  constructor(
    private readonly settings: SettingsService,
    private readonly redis: RedisService,
  ) {}

  async isConfigured(): Promise<boolean> {
    return Boolean(
      (await this.settings.get(COURIERS_SETTINGS)).redxAccessToken,
    );
  }

  async book(b: Booking): Promise<Booked> {
    const { redxStoreId } = await this.settings.get(COURIERS_SETTINGS);
    const storeId = b.storeId ?? redxStoreId;
    if (b.deliveryType !== 'HOME') {
      throw new BadRequestException('RedX delivers to the door only.');
    }
    const area = (await this.places.areas()).find((a) => a.id === b.areaId);
    if (!area) throw new BadRequestException('Choose a delivery area of RedX.');
    const store =
      storeId && (await this.places.stores()).find((s) => s.id === storeId);
    const answer = await this.call('parcel', {
      customer_name: b.recipientName,
      customer_phone: b.phone,
      customer_address: b.address,
      delivery_area: area.name,
      delivery_area_id: Number(area.id),
      merchant_invoice_id: b.invoiceNumber,
      cash_collection_amount: String(b.amount),
      parcel_weight: Math.round(b.weightKg * 1000),
      value: String(b.value),
      is_closed_box: true,
      instruction: b.note ?? '',
      ...(storeId && { pickup_store_id: Number(storeId) }),
      parcel_details_json: [
        { name: b.itemDescription, category: 'general', value: b.value },
      ],
    });
    const trackingId = text(answer.tracking_id);
    if (!trackingId) throw new BadGatewayException('RedX gave no tracking id.');
    return {
      consignmentId: trackingId,
      trackingCode: trackingId,
      status: 'pickup-pending',
      area: area.name,
      storeName: store ? store.name : undefined,
    };
  }

  /** RedX tells what happened in words only. */
  async track({ consignmentId }: { consignmentId: string }) {
    const answer = await this.call(
      `parcel/track/${encodeURIComponent(consignmentId)}`,
    );
    return {
      messages: rows(answer.tracking).map((row) => ({
        text: text(row.message_en) ?? text(row.message_bn) ?? '',
        at: courierTime(row.time) ?? null,
      })),
    };
  }

  async isGenuine(request: WebhookRequest): Promise<boolean> {
    const s = await this.settings.get(COURIERS_SETTINGS);
    return sameSecret(s.redxWebhookToken, request.token ?? bearer(request));
  }

  parse(body: Json): CourierNews {
    const first = (...keys: string[]) =>
      keys.map((key) => text(body[key])).find(Boolean);
    return {
      consignmentId: first('tracking_number', 'trackingId', 'tracking_id'),
      invoiceNumber: first(
        'invoice_number',
        'invoiceNumber',
        'merchantOrderId',
        'merchant_order_id',
      ),
      status: text(body.status),
      message: first('message_en', 'message_bn'),
      at: courierTime(body.timestamp),
    };
  }

  private async list(
    path: string,
    field: string,
    detail: (row: Json) => unknown[],
  ): Promise<CourierPlace[]> {
    const s = await this.settings.get(COURIERS_SETTINGS);
    const key = `redx:${s.redxSandbox ? 'sandbox' : 'live'}:${path}`;
    const cached = await this.redis.getJson<CourierPlace[]>(key);
    if (cached) return cached;
    const answer = await this.call(path);
    const places = rows(answer[field]).map((row) => ({
      id: text(row.id) ?? '',
      name: text(row.name) ?? '',
      detail: detail(row).map(text).filter(Boolean).join(', ') || null,
    }));
    await this.redis.setJson(
      key,
      places,
      path === 'areas' ? DAY_MS : 10 * 60_000,
    );
    return places;
  }

  private async call(path: string, body?: Json): Promise<Json> {
    const s = await this.settings.get(COURIERS_SETTINGS);
    if (!s.redxAccessToken) throw notSetUp(NAME);
    const host = s.redxSandbox ? 'sandbox.redx.com.bd' : 'openapi.redx.com.bd';
    return callCourier(NAME, `https://${host}/v1.0.0-beta/${path}`, {
      headers: { 'API-ACCESS-TOKEN': `Bearer ${s.redxAccessToken}` },
      body,
    });
  }
}
