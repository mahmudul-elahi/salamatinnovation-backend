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
  courierAmount,
  type CourierNews,
  type CourierPlace,
  courierTime,
  notSetUp,
  object,
  rows,
  sameSecret,
  type WebhookRequest,
} from '../courier.js';

const NAME = 'Steadfast';
const URL_BASE = 'https://portal.packzy.com/api/v1';
const DAY_MS = 86_400_000;

@Injectable()
export class SteadfastCourier implements Courier {
  readonly provider = CourierProvider.STEADFAST;

  readonly places = {
    districts: async (): Promise<CourierPlace[]> =>
      (await this.stations()).map(({ id, name }) => ({
        id,
        name,
        detail: null,
      })),
    thanas: async (districtId?: string): Promise<CourierPlace[]> => {
      const district = (await this.stations()).find((d) => d.id === districtId);
      if (!district)
        throw new BadRequestException('Choose the district first.');
      return district.thanas;
    },
  };

  constructor(
    private readonly settings: SettingsService,
    private readonly redis: RedisService,
  ) {}

  async isConfigured(): Promise<boolean> {
    const s = await this.settings.get(COURIERS_SETTINGS);
    return Boolean(s.steadfastApiKey && s.steadfastSecretKey);
  }

  async book(b: Booking): Promise<Booked> {
    if (b.deliveryType === 'ON_DEMAND') {
      throw new BadRequestException('Steadfast has no on-demand delivery.');
    }
    const area = [b.thana, b.district].filter(Boolean).join(', ');
    const address = [b.address, area].filter(Boolean).join(', ');
    if (address.length > 250) {
      throw new BadRequestException(
        'Steadfast takes addresses up to 250 characters, thana and district included.',
      );
    }
    const answer = await this.call('create_order', {
      invoice: b.invoiceNumber,
      recipient_name: b.recipientName.slice(0, 100),
      recipient_phone: b.phone,
      ...(b.otherPhone && { alternative_phone: b.otherPhone }),
      ...(b.email && { recipient_email: b.email }),
      recipient_address: address,
      cod_amount: b.amount,
      note: b.note ?? '',
      item_description: b.itemDescription,
      total_lot: b.quantity,
      delivery_type: b.deliveryType === 'POINT' ? 1 : 0,
      weight: b.weightKg,
      exchange: b.isExchange ? 1 : 0,
    });
    const parcel = object(answer.consignment);
    const consignmentId = text(parcel.consignment_id);
    if (!consignmentId) {
      throw new BadGatewayException('Steadfast gave no consignment id.');
    }
    return {
      consignmentId,
      trackingCode: text(parcel.tracking_code),
      trackingLink: text(parcel.tracking_link),
      status: text(parcel.status) ?? 'in_review',
      area: area || undefined,
    };
  }

  async track({ consignmentId }: { consignmentId: string }) {
    const answer = await this.call(
      `status_by_cid/${encodeURIComponent(consignmentId)}`,
    );
    return { status: text(answer.delivery_status), messages: [] };
  }

  async isGenuine(request: WebhookRequest): Promise<boolean> {
    const s = await this.settings.get(COURIERS_SETTINGS);
    return sameSecret(s.steadfastWebhookToken, bearer(request));
  }

  parse(body: Json): CourierNews {
    return {
      consignmentId: text(body.consignment_id),
      invoiceNumber: text(body.invoice),
      status: text(body.status),
      deliveryFee: courierAmount(body.delivery_charge),
      message: text(body.tracking_message),
      at: courierTime(body.updated_at),
    };
  }

  private async stations(): Promise<
    { id: string; name: string; thanas: CourierPlace[] }[]
  > {
    const key = 'steadfast:police_stations';
    const cached =
      await this.redis.getJson<Awaited<ReturnType<typeof this.stations>>>(key);
    if (cached) return cached;
    const answer = await this.call('police_stations');
    const list = rows(answer.data).map((row) => ({
      id: text(row.id) ?? '',
      name: text(row.name) ?? '',
      thanas: rows(row.policestations).map((t) => ({
        id: text(t.id) ?? '',
        name: text(t.name) ?? '',
        detail: null,
      })),
    }));
    await this.redis.setJson(key, list, DAY_MS);
    return list;
  }

  private async call(path: string, body?: Json): Promise<Json> {
    const s = await this.settings.get(COURIERS_SETTINGS);
    if (!s.steadfastApiKey || !s.steadfastSecretKey) throw notSetUp(NAME);
    return callCourier(NAME, `${URL_BASE}/${path}`, {
      headers: {
        'Api-Key': s.steadfastApiKey,
        'Secret-Key': s.steadfastSecretKey,
      },
      body,
    });
  }
}
