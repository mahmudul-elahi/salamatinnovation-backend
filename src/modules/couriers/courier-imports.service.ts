import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  AuditAction,
  CourierProvider,
  Prisma,
  ShipmentEventSource,
  ShipmentState,
} from '@prisma/client';
import type { Queue } from 'bullmq';
import { z } from 'zod';
import type { Plain } from '../../common/types/plain.js';
import { normalizePhone } from '../../common/validation/phone.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  ExcelImportService,
  type ImportSchema,
} from '../../infrastructure/documents/excel-import.service.js';
import { RedisService } from '../../infrastructure/redis/redis.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { type Json, text } from '../orders/gateways/gateway.js';
import { COURIERS_SETTINGS } from '../settings/definitions/delivery.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { pathaoDiscount, PathaoCourier } from './adapters/pathao.js';
import {
  COURIER_NAMES,
  courierAmount,
  type CourierNews,
  courierTime,
  stateOf,
} from './courier.js';
import type { PathaoSyncDto, SteadfastImportDto } from './couriers.dto.js';
import { COURIER_QUEUE, type CourierJob } from './couriers.queue.js';
import { Shipments } from './shipments.service.js';

const SYNC_KEY = 'pathao_sync';
/** Longest a sync may take; then another may start. */
const SYNC_MS = 30 * 60_000;
const KEEP_MS = 30 * 86_400_000;
const MAX_PAGES = 200;
const FAILURES_SHOWN = 100;

type SyncState = Plain<PathaoSyncDto>;
const NEVER: SyncState = {
  state: 'NEVER',
  added: 0,
  updated: 0,
  error: null,
  startedAt: null,
  finishedAt: null,
};

/** A parcel as a courier lists it. */
interface Listed {
  consignmentId: string;
  news: CourierNews;
  data: Omit<
    Prisma.ShipmentUncheckedCreateInput,
    'provider' | 'consignmentId' | 'status' | 'saleId' | 'branchId'
  >;
}

const cell = (max: number) =>
  z.preprocess(
    (v) => {
      // A date cell holds the time on the wall, in Bangladesh.
      if (v instanceof Date) return v.toISOString().slice(0, 19);
      const value = text(v)?.trim();
      return !value || value === '-' ? null : value;
    },
    z.string().max(max, `At most ${max} characters`).nullable(),
  );
const amount = cell(30).refine(
  (v) => v === null || courierAmount(v) !== undefined,
  'Not an amount',
);

const steadfastRow = z.object({
  consignmentId: cell(60),
  invoice: cell(60),
  trackingCode: cell(60),
  name: cell(191),
  phone: cell(30),
  address: cell(1000),
  amount,
  fee: amount,
  status: cell(100),
  paymentStatus: cell(50),
  note: cell(1000),
  createdAt: cell(40).refine(
    (v) => v === null || courierTime(v) !== undefined,
    'Not a date',
  ),
});

/** Steadfast's order export. */
export const STEADFAST_IMPORT: ImportSchema<z.infer<typeof steadfastRow>> = {
  columns: [
    { key: 'consignmentId', heading: 'Order ID', required: true },
    { key: 'invoice', heading: 'Invoice' },
    { key: 'trackingCode', heading: 'Tracking Code' },
    { key: 'name', heading: 'Recipient Name', required: true },
    { key: 'phone', heading: 'Recipient Phone', required: true },
    { key: 'address', heading: 'Recipient Address' },
    { key: 'amount', heading: 'COD Amount', required: true },
    { key: 'fee', heading: 'Shipping Charge' },
    { key: 'status', heading: 'Delivery Status', required: true },
    { key: 'paymentStatus', heading: 'Payment Status' },
    { key: 'note', heading: 'Note' },
    { key: 'createdAt', heading: 'Created At' },
  ],
  row: steadfastRow,
};

/** Parcels made at the couriers themselves. */
@Injectable()
export class CourierImports {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly excel: ExcelImportService,
    private readonly pathao: PathaoCourier,
    private readonly shipments: Shipments,
    @InjectQueue(COURIER_QUEUE) private readonly queue: Queue<CourierJob>,
  ) {}

  // ------------------------------------------------------------ Pathao sync

  /** Hundreds of requests, so a queue does it. */
  async startSync(userId: string, storeId?: string): Promise<PathaoSyncDto> {
    if (!(await this.pathao.isConfigured())) {
      throw new ConflictException('Pathao is not set up.');
    }
    const { pathaoStoreId } = await this.settings.get(COURIERS_SETTINGS);
    const store = storeId ?? pathaoStoreId;
    if (!store) throw new BadRequestException('Choose the Pathao store.');
    const isFree = await this.redis.setIfAbsent(
      `${SYNC_KEY}:lock`,
      '1',
      SYNC_MS,
    );
    if (!isFree) throw new ConflictException('A sync is already running.');
    const state: SyncState = {
      ...NEVER,
      state: 'RUNNING',
      startedAt: new Date().toISOString(),
    };
    try {
      await this.redis.setJson(SYNC_KEY, state, KEEP_MS);
      await this.queue.add(
        'sync',
        { kind: 'sync', userId, storeId: store },
        { removeOnComplete: true, removeOnFail: true },
      );
    } catch (err) {
      await this.redis.del(`${SYNC_KEY}:lock`, SYNC_KEY);
      throw err;
    }
    return state;
  }

  async lastSync(): Promise<SyncState> {
    const last = (await this.redis.getJson<SyncState>(SYNC_KEY)) ?? NEVER;
    // Its worker died.
    return last.state === 'RUNNING' &&
      (await this.redis.get(`${SYNC_KEY}:lock`)) === null
      ? { ...last, state: 'FAILED', error: 'The sync stopped halfway.' }
      : last;
  }

  async sync(userId: string, storeId: string): Promise<void> {
    const started = await this.lastSync();
    const result = { added: 0, updated: 0 };
    let error: string | null = null;
    try {
      let last = 1;
      for (let page = 1; page <= Math.min(last, MAX_PAGES); page++) {
        const { orders, lastPage } = await this.pathao.page(storeId, page);
        last = lastPage;
        const done = await this.save(
          CourierProvider.PATHAO,
          orders.flatMap((order) => fromPathao(order) ?? []),
          ShipmentEventSource.SYNC,
        );
        result.added += done.added;
        result.updated += done.updated;
        if (orders.length === 0) break;
      }
    } catch (err) {
      error = (err as Error).message;
    }
    await this.record(userId, CourierProvider.PATHAO, result);
    await this.redis.setJson(
      SYNC_KEY,
      {
        ...started,
        ...result,
        state: error ? 'FAILED' : 'DONE',
        error,
        finishedAt: new Date().toISOString(),
      } satisfies SyncState,
      KEEP_MS,
    );
    await this.redis.del(`${SYNC_KEY}:lock`);
  }

  // ------------------------------------------------------- Steadfast import

  async importSteadfast(
    userId: string,
    buffer: Buffer,
  ): Promise<SteadfastImportDto> {
    const read = await this.excel.read(buffer, STEADFAST_IMPORT);
    const listed = read.rows.flatMap(({ data: row }): Listed[] =>
      row.consignmentId
        ? [
            {
              consignmentId: row.consignmentId,
              news: {
                status: row.status ?? undefined,
                paymentStatus: row.paymentStatus ?? undefined,
                deliveryFee: courierAmount(row.fee),
              },
              data: {
                trackingCode: row.trackingCode,
                invoiceNumber: row.invoice,
                recipientName: row.name ?? '-',
                recipientPhone: normalizePhone(row.phone) ?? row.phone ?? '-',
                address: row.address ?? '-',
                amount: courierAmount(row.amount) ?? '0',
                note: row.note,
                bookedAt: courierTime(row.createdAt),
              },
            },
          ]
        : [],
    );
    const done = await this.save(
      CourierProvider.STEADFAST,
      listed,
      ShipmentEventSource.IMPORT,
    );
    await this.record(userId, CourierProvider.STEADFAST, done);
    return {
      total: read.total,
      ...done,
      skipped: read.rows.length - listed.length,
      failedCount: read.failures.length,
      failures: read.failures.slice(0, FAILURES_SHOWN).map((f) => ({
        row: f.row,
        errors: f.errors.map((e) =>
          e.column ? `${e.column}: ${e.message}` : e.message,
        ),
      })),
    };
  }

  // ---------------------------------------------------------------- shared

  /** Adds unknown parcels, linked by invoice number; updates the others. */
  private async save(
    provider: CourierProvider,
    listed: Listed[],
    source: ShipmentEventSource,
  ): Promise<{ added: number; updated: number }> {
    const parcels = new Map(listed.map((p) => [p.consignmentId, p]));
    const known = new Map(
      (
        await this.prisma.shipment.findMany({
          where: { provider, consignmentId: { in: [...parcels.keys()] } },
          select: { id: true, consignmentId: true },
        })
      ).map((row) => [row.consignmentId, row.id]),
    );
    const sales = new Map(
      (
        await this.prisma.sale.findMany({
          where: {
            number: {
              in: listed.flatMap((p) => p.data.invoiceNumber ?? []),
            },
            deletedAt: null,
          },
          select: { id: true, number: true, branchId: true },
        })
      ).map((sale) => [sale.number, sale]),
    );
    const result = { added: 0, updated: 0 };
    for (const [consignmentId, { news, data }] of parcels) {
      const id = known.get(consignmentId);
      if (id) {
        if (await this.shipments.apply(id, news, source)) result.updated += 1;
        continue;
      }
      const sale = sales.get(data.invoiceNumber ?? '');
      const status = news.status?.slice(0, 100) ?? 'Unknown';
      // skipDuplicates: booked here at this moment.
      const { count } = await this.prisma.shipment.createMany({
        data: [
          {
            ...data,
            provider,
            consignmentId,
            saleId: sale?.id,
            branchId: sale?.branchId,
            status,
            state: stateOf(status) ?? ShipmentState.IN_TRANSIT,
            paymentStatus: news.paymentStatus?.slice(0, 50),
            deliveryFee: news.deliveryFee,
            discount: news.discount,
            statusAt: news.at,
          },
        ],
        skipDuplicates: true,
      });
      if (count === 0) continue;
      result.added += 1;
      const { id: shipmentId } = await this.prisma.shipment.findUniqueOrThrow({
        where: { provider_consignmentId: { provider, consignmentId } },
        select: { id: true },
      });
      await this.prisma.shipmentEvent.create({
        data: { shipmentId, source, status, at: news.at },
      });
    }
    return result;
  }

  private async record(
    actorId: string,
    provider: CourierProvider,
    result: { added: number; updated: number },
  ): Promise<void> {
    await this.audit.record({
      entityType: AuditEntity.Shipment,
      entityId: provider,
      entityLabel: `${COURIER_NAMES[provider]} orders`,
      action: AuditAction.UPDATED,
      after: result,
      actorId,
    });
  }
}

function fromPathao(order: Json): Listed | null {
  const consignmentId = text(order.order_consignment_id);
  if (!consignmentId || consignmentId.length > 60) return null;
  const short = (value: unknown, max: number) => text(value)?.slice(0, max);
  const phone = short(order.recipient_phone, 30);
  return {
    consignmentId,
    news: {
      status: text(order.order_status),
      paymentStatus: text(order.billing_status),
      deliveryFee: courierAmount(order.delivery_fee),
      discount: pathaoDiscount(order),
      at: courierTime(order.order_updated_at),
    },
    data: {
      invoiceNumber: short(order.merchant_order_id, 60),
      storeName: short(order.store_name, 191),
      recipientName: short(order.recipient_name, 191) ?? '-',
      recipientPhone: normalizePhone(phone) ?? phone ?? '-',
      address: short(order.recipient_address, 1000) ?? '-',
      itemType: short(order.item_type, 30),
      amount: courierAmount(order.order_amount) ?? '0',
      bookedAt: courierTime(order.order_created_at),
    },
  };
}
