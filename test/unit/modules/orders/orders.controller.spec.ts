import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { RequestUser } from '../../../../src/common/types/authenticated-user.js';
import { OrdersController } from '../../../../src/modules/orders/orders.controllers.js';

const user = (permissions: string[]) =>
  ({ isSuperAdmin: false, permissions }) as unknown as RequestUser;

describe('OrdersController.updateItem', () => {
  const updateItem = vi.fn();
  const controller = new OrdersController(
    { updateItem } as never,
    {} as never,
    {} as never,
    {} as never,
  );

  it('needs orders:price for a price or a discount only', () => {
    const writer = user(['orders:read', 'orders:write']);
    for (const dto of [{ unitPrice: '10' }, { unitDiscount: '0' }]) {
      expect(() => controller.updateItem(writer, 'o', 'i', dto)).toThrow(
        ForbiddenException,
      );
    }
    expect(updateItem).not.toHaveBeenCalled();
    void controller.updateItem(writer, 'o', 'i', { quantity: 2 });
    void controller.updateItem(user(['orders:price']), 'o', 'i', {
      unitPrice: '10',
    });
    expect(updateItem).toHaveBeenCalledTimes(2);
  });
});
