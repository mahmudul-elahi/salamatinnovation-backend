import { BadGatewayException } from '@nestjs/common';
import type { OrderPayment, OrderPaymentMethod } from '@prisma/client';
import type { Decimal } from 'decimal.js';

export interface GatewayStart {
  tranId: string;
  orderNumber: string;
  amount: Decimal;
  customer: {
    name: string;
    phone: string;
    email: string | null;
    address: string;
  };
  /** This API's public address, for the gateway to come back to. */
  apiUrl: string;
}

export interface GatewayAnswer {
  state: 'PAID' | 'PENDING' | 'FAILED' | 'CANCELLED';
  /** Paid: what the gateway took, in BDT. */
  amount?: string;
  transactionId?: string;
  raw: Record<string, unknown>;
}

/**
 * A way to pay online. What a browser or a webhook says is never trusted:
 * `check` asks the gateway itself.
 */
export interface PaymentGateway {
  readonly name: OrderPaymentMethod;
  isConfigured(): Promise<boolean>;
  /** Opens a payment; returns the page the customer pays on. */
  start(input: GatewayStart): Promise<{ url: string; gatewayRef?: string }>;
  /** `complete`: the customer said yes, so take the money if it waits for us. */
  check(payment: OrderPayment, complete: boolean): Promise<GatewayAnswer>;
}

export type Json = Record<string, unknown>;

export const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== ''
    ? value
    : typeof value === 'number'
      ? String(value)
      : undefined;

/** A JSON call; 502 when the gateway can't be reached or answers nonsense. */
export async function callGateway(
  gateway: string,
  url: string,
  init: RequestInit = {},
): Promise<Json> {
  try {
    const response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null) throw new Error('not JSON');
    return body as Json;
  } catch (err) {
    // The URL may hold credentials, so it stays out of the message.
    throw new BadGatewayException(
      `${gateway} could not be reached (${(err as Error).message}). Please try again.`,
    );
  }
}
