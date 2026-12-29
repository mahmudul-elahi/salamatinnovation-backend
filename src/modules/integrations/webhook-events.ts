// The events outside systems may subscribe to. Each delivery carries only
// the record's id (and a label): the receiver reads the rest through the API
// with its key, so a webhook never shows more than the key may see.
import { AuditAction } from '@prisma/client';
import { AuditEntity } from '../audit/audit.constants.js';

export interface WebhookEventInfo {
  name: string;
  description: string;
}

export const WEBHOOK_EVENTS: readonly WebhookEventInfo[] = [
  {
    name: 'sale.created',
    description: 'A sale was made (POS or from an order)',
  },
  {
    name: 'sale.updated',
    description: 'A sale changed (payment, items, status)',
  },
  { name: 'sale.deleted', description: 'A sale was deleted' },
  { name: 'sale_return.created', description: 'Goods came back on a sale' },
  { name: 'order.created', description: 'A new online or phone order' },
  { name: 'order.updated', description: 'An order changed' },
  {
    name: 'order.status_changed',
    description: 'An order moved on: data has from and to',
  },
  {
    name: 'order.paid',
    description: 'An online payment for an order succeeded',
  },
  { name: 'purchase.created', description: 'A purchase was recorded' },
  { name: 'purchase.updated', description: 'A purchase changed' },
  { name: 'product.created', description: 'A product was added' },
  { name: 'product.updated', description: 'A product changed' },
  { name: 'product.deleted', description: 'A product was deleted' },
  { name: 'variant.created', description: 'A product variant was added' },
  { name: 'variant.updated', description: 'A variant changed (price, SKU…)' },
  {
    name: 'stock.changed',
    description: 'Stock moved: data has branchId and variantIds',
  },
  {
    name: 'inventory.low_stock',
    description:
      'Stock fell to the low-stock count (Settings, Inventory) or below: data has branchId, variantIds and threshold. Sent when it crosses the line, not again while it stays low',
  },
  { name: 'contact.created', description: 'A customer or supplier was added' },
  { name: 'contact.updated', description: 'A contact changed' },
  {
    name: 'shipment.created',
    description: 'A parcel was booked with a courier',
  },
  { name: 'shipment.updated', description: 'A parcel’s status changed' },
  { name: 'payment.created', description: 'Money was received or paid' },
  {
    name: 'closing.reconciled',
    description:
      'A branch’s day was counted, approved and locked: data has id, branchId and date',
  },
];

export const WEBHOOK_EVENT_NAMES = WEBHOOK_EVENTS.map((e) => e.name);

/** Sent by POST /webhook-endpoints/{id}/test only. */
export const PING_EVENT = 'ping';

/** Audited changes that are webhook events, by entity and action. */
export const AUDIT_WEBHOOK_EVENTS: Partial<
  Record<string, Partial<Record<AuditAction, string>>>
> = {
  [AuditEntity.Sale]: {
    CREATED: 'sale.created',
    UPDATED: 'sale.updated',
    DELETED: 'sale.deleted',
  },
  [AuditEntity.SaleReturn]: { CREATED: 'sale_return.created' },
  [AuditEntity.Order]: { CREATED: 'order.created', UPDATED: 'order.updated' },
  [AuditEntity.Purchase]: {
    CREATED: 'purchase.created',
    UPDATED: 'purchase.updated',
  },
  [AuditEntity.Product]: {
    CREATED: 'product.created',
    UPDATED: 'product.updated',
    DELETED: 'product.deleted',
  },
  [AuditEntity.ProductVariant]: {
    CREATED: 'variant.created',
    UPDATED: 'variant.updated',
  },
  [AuditEntity.Contact]: {
    CREATED: 'contact.created',
    UPDATED: 'contact.updated',
  },
  [AuditEntity.Shipment]: {
    CREATED: 'shipment.created',
    UPDATED: 'shipment.updated',
  },
  [AuditEntity.Payment]: { CREATED: 'payment.created' },
};

/** Tells AuditService that the set of subscribed events may have changed. */
export const WEBHOOKS_CHANGED_EVENT = 'webhooks.changed';
