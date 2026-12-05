/**
 * Emitted after a stock change is saved: stock screens, the storefront's
 * availability and low-stock notices refresh from it. IDs only.
 */
export const InventoryEvent = {
  /** `{ branchId, variantIds }` */
  StockChanged: 'inventory.stock.changed',
} as const;

export interface StockChangedEvent {
  branchId: string;
  variantIds: string[];
}
