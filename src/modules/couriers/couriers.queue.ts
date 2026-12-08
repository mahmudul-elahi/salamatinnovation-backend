export const COURIER_QUEUE = 'couriers';
export type CourierJob =
  | { kind: 'webhook'; eventId: string }
  | { kind: 'sync'; userId: string; storeId: string };
