import { z } from 'zod';
import { defineSettingsGroup } from './settings-group.js';
import { optionalText } from './shared-fields.js';

/** Addresses or networks: 203.0.113.7, 203.0.113.0/24, 2001:db8::/32. */
const ipList = z
  .array(z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]))
  .max(200)
  .default([]);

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
    payrunExcludedDepartmentIds: z
      .array(z.uuid())
      .max(200)
      .default([])
      .describe('Left out of payruns that name no departments or employees'),
    payrunExcludedStatusIds: z.array(z.uuid()).max(50).default([]),
    payrunExcludedEmployeeIds: z.array(z.uuid()).max(1000).default([]),
    latesPerLostDay: z
      .number()
      .int()
      .min(0)
      .max(31)
      .default(0)
      .describe('Every this many late days cost a day of salary; 0: none'),
    hourLeavePaysWholeDay: z
      .boolean()
      .default(true)
      .describe(
        'Paid leave of some hours pays the whole day, as in Laravel; off: only those hours, next to the time worked',
      ),
    dayOffPayMultiplier: z
      .string()
      .regex(
        /^([1-9](\.\d{1,2})?|10(\.0{1,2})?)$/,
        'Must be from "1" to "10" with up to 2 decimals',
      )
      .default('2')
      .describe(
        'What hours worked on a weekly day off pay in all, times the normal rate: from "1" (nothing extra) to "10". The day itself is paid either way, so "2" adds one more time the rate',
      ),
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
    allowNegativeLeave: z
      .boolean()
      .default(false)
      .describe('Accept requests for more days than are left'),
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
    ipRule: z
      .enum(['NONE', 'ALLOW', 'RESTRICT'])
      .default('NONE')
      .describe(
        'Punching only from allowedIps (except when working from home), or from anywhere but restrictedIps',
      ),
    allowedIps: ipList,
    restrictedIps: ipList,
    geofences: z
      .array(
        z.object({
          branchId: z.uuid(),
          latitude: z.number().min(-90).max(90),
          longitude: z.number().min(-180).max(180),
          radiusMeters: z.number().int().min(20).max(50_000),
        }),
      )
      .max(200)
      .default([])
      .describe(
        'Where each branch is. A punch outside is still saved, and marked.',
      ),
  }),
  secretKeys: ['googleMapsApiKey', 'mapboxApiKey', 'ipGeolocationApiKey'],
});

export type HrSettings = z.infer<typeof HR_SETTINGS.schema>;
