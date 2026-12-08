import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { CourierProvider } from '@prisma/client';
import { createHash } from 'node:crypto';
import { RedisService } from '../../../infrastructure/redis/redis.service.js';
import { type Json, text } from '../../orders/gateways/gateway.js';
import { COURIERS_SETTINGS } from '../../settings/definitions/delivery.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import {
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
  SignInRefused,
  type WebhookRequest,
} from '../courier.js';

const NAME = 'Pathao';
const TOKEN_TTL_MS = 55 * 60_000;
const DAY_MS = 86_400_000;

/** One page of the orders at Pathao. */
export interface PathaoPage {
  orders: Json[];
  lastPage: number;
}

@Injectable()
export class PathaoCourier implements Courier {
  readonly provider = CourierProvider.PATHAO;

  readonly places = {
    stores: () => this.list('stores', 'stores', 'store'),
    cities: () => this.list('cities', 'city-list', 'city'),
    zones: (cityId?: string) =>
      this.list('zones', `cities/${idOf(cityId, 'city')}/zone-list`, 'zone'),
    areas: (zoneId?: string) =>
      this.list('areas', `zones/${idOf(zoneId, 'zone')}/area-list`, 'area'),
  };

  constructor(
    private readonly settings: SettingsService,
    private readonly redis: RedisService,
  ) {}

  async isConfigured(): Promise<boolean> {
    const s = await this.settings.get(COURIERS_SETTINGS);
    return Boolean(
      s.pathaoClientId &&
      s.pathaoClientSecret &&
      s.pathaoUsername &&
      s.pathaoPassword,
    );
  }

  async book(b: Booking): Promise<Booked> {
    const { pathaoStoreId } = await this.settings.get(COURIERS_SETTINGS);
    const storeId = b.storeId ?? pathaoStoreId;
    if (!storeId) throw new BadRequestException('Choose the pick-up store.');
    if (b.deliveryType === 'POINT') {
      throw new BadRequestException('Pathao delivers to the door only.');
    }
    const [store, city, zone, area] = await Promise.all([
      find(this.places.stores(), storeId, 'pick-up store'),
      find(this.places.cities(), b.cityId, 'city'),
      find(this.places.zones(b.cityId), b.zoneId, 'zone'),
      b.areaId && find(this.places.areas(b.zoneId), b.areaId, 'area'),
    ]);
    const { data } = await this.call('orders', {
      store_id: Number(storeId),
      merchant_order_id: b.invoiceNumber,
      recipient_name: b.recipientName,
      recipient_phone: b.phone,
      ...(b.otherPhone && { recipient_secondary_phone: b.otherPhone }),
      recipient_address: b.address,
      recipient_city: Number(b.cityId),
      recipient_zone: Number(b.zoneId),
      ...(b.areaId && { recipient_area: Number(b.areaId) }),
      delivery_type: b.deliveryType === 'ON_DEMAND' ? 12 : 48,
      item_type: b.itemType === 'DOCUMENT' ? 1 : 2,
      special_instruction: b.note ?? '',
      item_quantity: b.quantity,
      item_weight: Math.max(b.weightKg, 0.1),
      item_description: b.itemDescription,
      amount_to_collect: b.amount,
    });
    const answer = object(data);
    const consignmentId = text(answer.consignment_id);
    if (!consignmentId) {
      throw new BadGatewayException('Pathao gave no consignment id.');
    }
    return {
      consignmentId,
      status: text(answer.order_status) ?? 'Pending',
      deliveryFee: courierAmount(answer.delivery_fee),
      paymentStatus: text(answer.billing_status),
      storeName: store.name,
      area: [area && area.name, zone.name, city.name]
        .filter(Boolean)
        .join(', '),
    };
  }

  async track({ consignmentId }: { consignmentId: string }) {
    const { data } = await this.call(
      `orders/${encodeURIComponent(consignmentId)}/info`,
    );
    return { status: text(object(data).order_status), messages: [] };
  }

  async page(storeId: string, page: number): Promise<PathaoPage> {
    const { data } = await this.call(
      `orders/all?${new URLSearchParams({ store_id: storeId, page: String(page) })}`,
    );
    const answer = object(data);
    return {
      orders: rows(answer.data),
      lastPage: Number(answer.last_page) || 1,
    };
  }

  async isGenuine({ headers }: WebhookRequest): Promise<boolean> {
    const s = await this.settings.get(COURIERS_SETTINGS);
    return sameSecret(s.pathaoWebhookSecret, headers['x-pathao-signature']);
  }

  /** New messages carry an `event`, older ones an `order_status`. */
  parse(body: Json): CourierNews {
    const event = text(body.event)?.replace(/^order\./, '');
    const status =
      text(body.order_status) ??
      text(body.status) ??
      text(body.order_status_slug) ??
      (event && !['updated', 'paid', 'webhook_integration'].includes(event)
        ? words(event)
        : undefined);
    return {
      consignmentId: text(body.consignment_id),
      invoiceNumber: text(body.merchant_order_id) ?? text(body.invoice_id),
      status,
      paymentStatus:
        text(body.billing_status) ??
        text(body.payment_status) ??
        (event === 'paid' ? 'Paid' : undefined),
      deliveryFee: courierAmount(body.delivery_fee),
      discount: pathaoDiscount(body),
      message: text(body.reason),
      at: courierTime(body.timestamp) ?? courierTime(body.updated_at),
    };
  }

  private async list(
    kind: string,
    path: string,
    prefix: string,
  ): Promise<CourierPlace[]> {
    const config = await this.config();
    const key = `pathao:${config.id}:${kind}:${path}`;
    const cached = await this.redis.getJson<CourierPlace[]>(key);
    if (cached) return cached;
    const { data } = await this.call(path);
    const places = rows(object(data).data).flatMap((row) => {
      const id = text(row[`${prefix}_id`]);
      const name = text(row[`${prefix}_name`]);
      return id && name
        ? [{ id, name, detail: text(row.store_address) ?? null }]
        : [];
    });
    // Stores are the shop's own and change sooner.
    await this.redis.setJson(
      key,
      places,
      kind === 'stores' ? 10 * 60_000 : DAY_MS,
    );
    return places;
  }

  /** A token Pathao no longer takes is replaced once. */
  private async call(path: string, body?: Json): Promise<Json> {
    const config = await this.config();
    const run = async () =>
      callCourier(NAME, `${config.url}/${path}`, {
        headers: { Authorization: `Bearer ${await this.token(config)}` },
        body,
      });
    try {
      return await run();
    } catch (err) {
      if (!(err instanceof SignInRefused)) throw err;
      await this.redis.del(tokenKey(config.id));
      return run();
    }
  }

  private async token(
    config: Awaited<ReturnType<PathaoCourier['config']>>,
  ): Promise<string> {
    const key = tokenKey(config.id);
    const cached = await this.redis.get(key);
    if (cached) return cached;
    const answer = await callCourier(NAME, `${config.url}/issue-token`, {
      headers: {},
      body: { ...config.login, grant_type: 'password' },
    });
    const token = text(answer.access_token);
    if (!token) throw new SignInRefused('Pathao refused our sign-in details.');
    await this.redis.set(key, token, TOKEN_TTL_MS);
    return token;
  }

  private async config() {
    const s = await this.settings.get(COURIERS_SETTINGS);
    if (!(await this.isConfigured())) throw notSetUp(NAME);
    const host = s.pathaoSandbox
      ? 'courier-api-sandbox.pathao.com'
      : 'api-hermes.pathao.com';
    const login = {
      client_id: s.pathaoClientId,
      client_secret: s.pathaoClientSecret,
      username: s.pathaoUsername,
      password: s.pathaoPassword,
    };
    return {
      url: `https://${host}/aladdin/api/v1`,
      login,
      id: createHash('sha256')
        .update(JSON.stringify([host, login]))
        .digest('hex')
        .slice(0, 24),
    };
  }
}

const tokenKey = (id: string) => `pathao:${id}:token`;

/** "at-the-sorting-hub" as "At the sorting hub". */
const words = (event: string) => {
  const s = event.replace(/[-_.]+/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export function pathaoDiscount(row: Json): string | undefined {
  const parts = [row.discount, row.promo_discount].flatMap(
    (v) => courierAmount(v) ?? [],
  );
  return parts.length === 0
    ? undefined
    : parts.reduce((sum, v) => sum + Number(v), 0).toFixed(2);
}

function idOf(id: string | undefined, what: string): string {
  if (!id || !/^\d+$/.test(id)) {
    throw new BadRequestException(`Choose the ${what} first.`);
  }
  return id;
}

async function find(
  list: Promise<CourierPlace[]>,
  id: string | undefined,
  what: string,
): Promise<CourierPlace> {
  const place = (await list).find((p) => p.id === id);
  if (!place) throw new BadRequestException(`Choose a ${what} of Pathao.`);
  return place;
}
