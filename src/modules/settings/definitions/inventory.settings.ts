import { z } from 'zod';
import { defineSettingsGroup } from './settings-group.js';

/** Stock rules (step 14), company-wide. */
export const INVENTORY_SETTINGS = defineSettingsGroup({
  name: 'inventory',
  schema: z.object({
    allowNegativeStock: z
      .boolean()
      .default(false)
      .describe(
        'Let branches sell, move or write off stock their count does not show (the count goes below 0 until the goods are received). Serial products never: a unit must be in stock.',
      ),
    lowStockThreshold: z
      .number()
      .int()
      .min(0)
      .max(100000)
      .default(2)
      .describe(
        'A count at or below this is low stock (GET /stock?lowStock=true)',
      ),
  }),
});

export type InventorySettings = z.infer<typeof INVENTORY_SETTINGS.schema>;
