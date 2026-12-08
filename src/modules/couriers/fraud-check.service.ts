import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import { type FraudCheck, ShipmentState } from '@prisma/client';
import { normalizePhone } from '../../common/validation/phone.js';
import { PrismaService } from '../../database/prisma.service.js';
import { COURIERS_SETTINGS } from '../settings/definitions/delivery.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  callCourier,
  COURIER_NAMES,
  localPhone,
  notSetUp,
  object,
} from './courier.js';
import type { FraudCheckDto, Risk } from './couriers.dto.js';

const URL_CHECK = 'https://api.bdcourier.com/courier-check';
const FRESH_MS = 86_400_000;

const GOOD: ShipmentState[] = [ShipmentState.DELIVERED, ShipmentState.PARTIAL];
const BAD: ShipmentState[] = [ShipmentState.CANCELLED, ShipmentState.RETURNED];

interface Record {
  courier: string;
  success: number;
  cancelled: number;
}

/** Laravel's thresholds. */
export function riskOf(success: number, cancelled: number): Risk {
  const total = success + cancelled;
  const share = total === 0 ? 0 : cancelled / total;
  return share >= 0.5 ? 'DANGER' : share >= 0.2 ? 'WARNING' : 'SAFE';
}

/** How often a phone number takes its parcels. */
@Injectable()
export class FraudChecks {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * bdcourier.com knows every courier, so its answer counts while it is a
   * day old at most; without one, the parcels known here.
   */
  async check(raw: string, live = false): Promise<FraudCheckDto> {
    const phone = normalizePhone(raw);
    if (!phone) throw new BadRequestException('Not a valid phone number.');
    let problem: string | null = null;
    let known = await this.prisma.fraudCheck.findFirst({
      where: { phone, checkedAt: { gte: new Date(Date.now() - FRESH_MS) } },
    });
    if (!known && live) {
      try {
        known = await this.ask(phone);
      } catch (err) {
        if (!(err instanceof HttpException)) throw err;
        problem = err.message;
      }
    }
    const couriers = known
      ? (known.couriers as unknown as Record[])
      : await this.own(phone);
    const sum = (key: 'success' | 'cancelled') =>
      couriers.reduce((total, c) => total + c[key], 0);
    const success = known?.success ?? sum('success');
    const cancelled = known?.cancelled ?? sum('cancelled');
    const total = success + cancelled;
    return {
      phone,
      risk: riskOf(success, cancelled),
      source: known ? 'BDCOURIER' : 'OWN',
      total,
      success,
      cancelled,
      successRate: total === 0 ? null : Math.round((success / total) * 100),
      couriers,
      checkedAt: known?.checkedAt ?? null,
      problem,
    };
  }

  private async own(phone: string): Promise<Record[]> {
    const groups = await this.prisma.shipment.groupBy({
      by: ['provider', 'state'],
      where: { recipientPhone: phone, state: { in: [...GOOD, ...BAD] } },
      _count: true,
    });
    const byCourier = new Map<string, Record>();
    for (const { provider, state, _count } of groups) {
      const courier = COURIER_NAMES[provider];
      const record = byCourier.get(courier) ?? {
        courier,
        success: 0,
        cancelled: 0,
      };
      record[GOOD.includes(state) ? 'success' : 'cancelled'] += _count;
      byCourier.set(courier, record);
    }
    return [...byCourier.values()];
  }

  private async ask(phone: string): Promise<FraudCheck> {
    const { bdcourierApiKey } = await this.settings.get(COURIERS_SETTINGS);
    if (!bdcourierApiKey) throw notSetUp('bdcourier.com');
    const answer = await callCourier('bdcourier.com', URL_CHECK, {
      headers: { Authorization: `Bearer ${bdcourierApiKey}` },
      body: { phone: localPhone(phone) },
    });
    if (answer.status !== 'success') {
      throw new BadRequestException('bdcourier.com gave no answer.');
    }
    const { summary, ...couriers } = object(answer.data);
    const count = (row: unknown, key: string) =>
      Math.max(Math.trunc(Number(object(row)[key])) || 0, 0);
    const data = {
      couriers: Object.entries(couriers).map(([key, row]) => {
        const { name } = object(row);
        return {
          courier: typeof name === 'string' && name ? name : key,
          success: count(row, 'success_parcel'),
          cancelled: count(row, 'cancelled_parcel'),
        };
      }),
      success: count(summary, 'success_parcel'),
      cancelled: count(summary, 'cancelled_parcel'),
      checkedAt: new Date(),
    };
    return this.prisma.fraudCheck.upsert({
      where: { phone },
      create: { phone, ...data },
      update: data,
    });
  }
}
