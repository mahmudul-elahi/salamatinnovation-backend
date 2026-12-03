import { z } from 'zod';
import { defineSettingsGroup } from './settings-group.js';
import { optionalText } from './shared-fields.js';

/**
 * Payroll, leave and attendance rules (frontend Settings › HR &
 * Attendance), read by steps 22-24.
 */
export const HR_SETTINGS = defineSettingsGroup({
  name: 'hr',
  schema: z.object({
    payrunPeriod: z.enum(['MONTHLY', 'WEEKLY']).default('MONTHLY'),
    payrunBasis: z
      .enum(['HOURLY', 'DAILY_LOG', 'NONE'])
      .default('HOURLY')
      .describe(
        'How a payrun counts work: attended hours, days in the daily log, or not at all (fixed salary)',
      ),
    considerOvertime: z.boolean().default(false),
    leaveYearStartMonth: z
      .number()
      .int()
      .min(1)
      .max(12)
      .default(1)
      .describe('Month the leave year starts (1 = January)'),
    paidLeaveStatusIds: z
      .array(z.uuid())
      .max(50)
      .default([])
      .describe(
        'Employee statuses that earn paid leave (GET /employee-statuses)',
      ),
    unpaidLeaveStatusIds: z
      .array(z.uuid())
      .max(50)
      .default([])
      .describe('Employee statuses that may take unpaid leave'),
    punchToleranceMinutes: z
      .number()
      .int()
      .min(0)
      .max(120)
      .default(10)
      .describe('How late a punch-in still counts as on time'),
    workAvailabilityPercent: z
      .number()
      .min(0)
      .max(100)
      .default(90)
      .describe('Share of scheduled hours that counts as a full day'),
    geolocationProvider: z
      .enum(['none', 'google', 'mapbox', 'ip'])
      .default('none')
      .describe('Looks up where a punch was made'),
    googleMapsApiKey: optionalText(500).default(null),
    mapboxApiKey: optionalText(500).default(null),
    ipGeolocationApiKey: optionalText(500).default(null),
  }),
  secretKeys: ['googleMapsApiKey', 'mapboxApiKey', 'ipGeolocationApiKey'],
});

export type HrSettings = z.infer<typeof HR_SETTINGS.schema>;
