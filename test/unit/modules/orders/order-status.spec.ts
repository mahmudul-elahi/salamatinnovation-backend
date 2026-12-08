import { OrderStatus } from '@prisma/client';
import {
  FULFILLED_STATUSES,
  nextStatus,
  ORDER_ACTIONS,
  type OrderAction,
} from '../../../../src/modules/orders/order-status.js';

const none = { standing: false, goodsOut: false };
const sold = { standing: true, goodsOut: true };
const returned = { standing: true, goodsOut: false };

const go = (from: OrderStatus, action: OrderAction, sales = none) => {
  try {
    return nextStatus(from, action, sales);
  } catch {
    return null;
  }
};

/** Every action allowed from each status, its sales as they usually are. */
const ALLOWED: Record<OrderStatus, OrderAction[]> = {
  PENDING: ['confirm', 'hold', 'cancel'],
  CONFIRMED: ['hold', 'cancel'],
  HOLD: ['confirm', 'resume', 'cancel'],
  APPROVED: ['processing', 'on_the_way', 'complete'],
  PROCESSING: ['on_the_way', 'complete'],
  ON_THE_WAY: ['processing', 'complete'],
  COMPLETE: [],
  CANCELLED: ['resume'],
  RETURNED: [],
};

describe('order statuses', () => {
  it.each(Object.values(OrderStatus))('%s allows only its actions', (from) => {
    const sales = FULFILLED_STATUSES.includes(from) ? sold : none;
    expect(
      ORDER_ACTIONS.filter((action) => go(from, action, sales) !== null).sort(),
    ).toEqual([...ALLOWED[from]].sort());
  });

  it.each(FULFILLED_STATUSES)(
    '%s can be cancelled or reopened once its sales are deleted, returned once the goods are back',
    (from) => {
      expect(go(from, 'cancel', returned)).toBeNull();
      expect(go(from, 'cancel', none)).toBe('CANCELLED');
      expect(go(from, 'resume', none)).toBe('PENDING');
      expect(go(from, 'return', none)).toBeNull();
      expect(go(from, 'return', returned)).toBe('RETURNED');
    },
  );
});
