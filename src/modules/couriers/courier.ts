import {
  BadGatewayException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CourierProvider, ShipmentState } from '@prisma/client';
import { createHash, timingSafeEqual } from 'node:crypto';
import { normalizePhone } from '../../common/validation/phone.js';
import { type Json, text } from '../orders/gateways/gateway.js';

export const COURIER_NAMES: Record<CourierProvider, string> = {
  PATHAO: 'Pathao',
  STEADFAST: 'Steadfast',
  REDX: 'RedX',
};

export const DELIVERY_TYPES = ['HOME', 'POINT', 'ON_DEMAND'] as const;
export type DeliveryType = (typeof DELIVERY_TYPES)[number];
export const ITEM_TYPES = ['PARCEL', 'DOCUMENT'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

/** A city, zone, area, district, thana or pick-up store of a courier. */
export interface CourierPlace {
  id: string;
  name: string;
  detail: string | null;
}

export interface Booking {
  invoiceNumber: string;
  storeId?: string;
  recipientName: string;
  /** 01XXXXXXXXX */
  phone: string;
  otherPhone?: string;
  email?: string;
  address: string;
  cityId?: string;
  zoneId?: string;
  areaId?: string;
  district?: string;
  thana?: string;
  itemType: ItemType;
  deliveryType: DeliveryType;
  quantity: number;
  weightKg: number;
  /** Whole taka. */
  amount: number;
  /** What the goods are worth. */
  value: number;
  isExchange: boolean;
  itemDescription: string;
  note?: string;
}

export interface Booked {
  consignmentId: string;
  trackingCode?: string;
  trackingLink?: string;
  status: string;
  deliveryFee?: string;
  paymentStatus?: string;
  storeName?: string;
  /** The places chosen, in words. */
  area?: string;
}

/** What a courier says about a parcel. */
export interface CourierNews {
  consignmentId?: string;
  invoiceNumber?: string;
  status?: string;
  paymentStatus?: string;
  deliveryFee?: string;
  discount?: string;
  message?: string;
  at?: Date;
}

export interface WebhookRequest {
  body: Json;
  headers: Record<string, string | string[] | undefined>;
  token?: string;
}

export interface Courier {
  readonly provider: CourierProvider;
  /** "stores", "cities"…; parentId: the city of the zones, and so on. */
  readonly places: Record<
    string,
    (parentId?: string) => Promise<CourierPlace[]>
  >;
  isConfigured(): Promise<boolean>;
  book(booking: Booking): Promise<Booked>;
  /** The status now, or the courier's messages when it gives only those. */
  track(parcel: { consignmentId: string }): Promise<{
    status?: string;
    messages: { text: string; at: Date | null }[];
  }>;
  /** Whether the courier itself sent it. */
  isGenuine(request: WebhookRequest): Promise<boolean>;
  parse(body: Json): CourierNews;
}

const FINAL: ShipmentState[] = [
  ShipmentState.DELIVERED,
  ShipmentState.PARTIAL,
  ShipmentState.RETURNED,
  ShipmentState.CANCELLED,
];
export const isFinal = (state: ShipmentState) => FINAL.includes(state);

/**
 * The couriers' texts ("Delivered", "order.partial-delivery",
 * "cancelled_approval_pending", "agent-hold") as one state; null when the
 * text says nothing about it.
 */
export function stateOf(status: string): ShipmentState | null {
  const s = status
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();
  const has = (...words: string[]) => words.some((word) => s.includes(word));
  // Not settled before the courier approves it.
  if (has('approval pending')) return ShipmentState.IN_TRANSIT;
  if (has('return')) return ShipmentState.RETURNED;
  if (has('pickup failed', 'pickup fail')) return ShipmentState.ON_HOLD;
  if (has('cancel')) return ShipmentState.CANCELLED;
  if (has('partial')) return ShipmentState.PARTIAL;
  if (has('undelivered', 'not delivered', 'hold', 'fail', 'unknown')) {
    return ShipmentState.ON_HOLD;
  }
  if (has('delivered', 'exchange')) return ShipmentState.DELIVERED;
  if (
    has('transit', 'hub', 'for delivery', 'in progress', 'last mile') ||
    /\bpicked\b/.test(s)
  ) {
    return ShipmentState.IN_TRANSIT;
  }
  if (has('pending', 'review', 'created', 'pickup', 'placed', 'booked')) {
    return ShipmentState.BOOKED;
  }
  return null;
}

/** Times without a zone are Bangladeshi. */
export function courierTime(value: unknown): Date | undefined {
  const raw = text(value)?.trim();
  if (!raw) return undefined;
  const zoned = /(?:z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const date = new Date(
    zoned
      ? raw
      : `${raw.replace(' ', 'T')}${raw.length <= 10 ? 'T00:00:00' : ''}+06:00`,
  );
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** An amount, or undefined when it is not one. */
export function courierAmount(value: unknown): string | undefined {
  const raw = text(value)?.replace(/,/g, '');
  return raw && /^\d{1,10}(?:\.\d+)?$/.test(raw) ? raw : undefined;
}

/** Couriers want 01XXXXXXXXX. */
export function localPhone(phone: string): string {
  const e164 = normalizePhone(phone);
  if (!e164 || !/^\+8801\d{9}$/.test(e164)) {
    throw new BadRequestException(
      `${phone || 'The phone number'} is not a Bangladeshi mobile number, which couriers need.`,
    );
  }
  return `0${e164.slice(4)}`;
}

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Never true without a secret. */
export const sameSecret = (secret: string | null, given: unknown): boolean =>
  Boolean(secret) &&
  typeof given === 'string' &&
  timingSafeEqual(digest(secret!), digest(given));

export const bearer = (request: WebhookRequest): string | undefined => {
  const header = request.headers.authorization;
  return typeof header === 'string'
    ? header.replace(/^Bearer\s+/i, '')
    : undefined;
};

export const notSetUp = (name: string) =>
  new ServiceUnavailableException(`${name} is not set up.`);

export class SignInRefused extends BadGatewayException {}

export const rows = (value: unknown): Json[] =>
  Array.isArray(value)
    ? value.filter((v): v is Json => typeof v === 'object' && v !== null)
    : [];

export const object = (value: unknown): Json =>
  typeof value === 'object' && value !== null ? (value as Json) : {};

/**
 * A JSON call. What the courier refuses is a 400 with its reasons; 502 when
 * it can't be reached or fails.
 */
export async function callCourier(
  name: string,
  url: string,
  init: { headers: Record<string, string>; body?: Json },
): Promise<Json> {
  let response: Response;
  let answer: Json;
  try {
    response = await fetch(url, {
      method: init.body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        ...(init.body && { 'Content-Type': 'application/json' }),
        ...init.headers,
      },
      body: init.body && JSON.stringify(init.body),
      signal: AbortSignal.timeout(20_000),
    });
    answer = object(await response.json().catch(() => null));
  } catch (err) {
    throw new BadGatewayException(
      `${name} could not be reached (${(err as Error).message}).`,
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new SignInRefused(`${name} refused our sign-in details.`);
  }
  // Steadfast answers 200 and puts the real status inside.
  const status =
    typeof answer.status === 'number' ? answer.status : response.status;
  if (response.ok && status < 400) return answer;
  const reasons = [
    text(answer.message),
    ...Object.values(object(answer.errors)).flat().map(text),
  ].filter(Boolean);
  const message = `${name}: ${reasons.join(' ') || `error ${status}`}`;
  throw status < 500
    ? new BadRequestException(message)
    : new BadGatewayException(message);
}
