import {
  PayBase,
  PayBasis,
  PayComponentKind,
  PayslipItemType,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  hoursOfDay,
  scheduledMinutes,
} from '../attendance/attendance-rules.js';
import type { AwayDay } from '../attendance/away-days.js';
import type { ShiftHours } from '../employees/work-shift-time.js';

/** Overtime pays this many times the normal rate, as in Laravel. */
export const OVERTIME_RATE = 1.5;

/** Attendance on a day, rejected and cancelled days left out. */
export interface Attended {
  minutes: number;
  /** Of the shift worked that day. */
  scheduledMinutes: number;
  late: boolean;
}

export interface PayDay {
  date: string;
  /** Not employed yet, paid whatever happens, or paid for the work. */
  kind: 'before' | 'paid' | 'work';
  /** The shift's minutes; days off count as well, as in Laravel. */
  scheduled: number;
  attended: Attended | null;
  /** On paid leave, all day or a part. */
  onLeave: boolean;
  /** Paid leave for a part of a working day. */
  leaveMinutes: number;
}

/**
 * What each day of the period counts as. Days off, holidays and whole days
 * of paid leave are paid in full, and work on them adds nothing (Laravel).
 */
export function payDays(
  days: readonly string[],
  input: {
    shift: ShiftHours | null;
    /** Shifts swapped with someone, by day. */
    swapped?: ReadonlyMap<string, ShiftHours>;
    attended: ReadonlyMap<string, Attended>;
    away: ReadonlyMap<string, AwayDay>;
    joined: string;
    hourLeavePaysWholeDay: boolean;
  },
): PayDay[] {
  const { joined } = input;
  return days.map((date) => {
    const shift = input.swapped?.get(date) ?? input.shift;
    const away = input.away.get(date);
    const attended = input.attended.get(date) ?? null;
    const pattern = scheduledMinutes(
      shift && { ...shift, weekendDays: [] },
      date,
    );
    const day: PayDay = {
      date,
      kind: 'work',
      scheduled: pattern,
      attended,
      onLeave: false,
      leaveMinutes: 0,
    };
    if (date < joined) return { ...day, kind: 'before', attended: null };
    if (away?.mark && away.mark.code !== 'A') return { ...day, kind: 'paid' };
    if (!away?.mark) {
      const off = shift !== null && !hoursOfDay(shift, date);
      if (off || away?.holiday) return { ...day, kind: 'paid' };
    }
    // Without a shift now, the days not attended have no hours to compare
    // with, so the attended ones must not count alone.
    const scheduled = pattern > 0 ? attended?.scheduledMinutes || pattern : 0;
    const leave = away?.mark ? undefined : away?.leave;
    if (!leave?.isPaid) return { ...day, scheduled };
    const { part } = leave;
    if (
      part === 'full' ||
      (typeof part === 'number' && input.hourLeavePaysWholeDay)
    ) {
      return { ...day, kind: 'paid', onLeave: true };
    }
    return {
      ...day,
      scheduled,
      onLeave: true,
      leaveMinutes: Math.min(
        scheduled,
        part === 'half' ? scheduled / 2 : part / 60,
      ),
    };
  });
}

export interface ComponentValue {
  componentId: string;
  name: string;
  kind: PayComponentKind;
  base: PayBase;
  amount: Decimal.Value;
}

export interface PayItem {
  type: PayslipItemType;
  label: string;
  amount: Decimal;
  componentId?: string;
}

export interface PayWork {
  days: number;
  /** Days off, holidays and paid leave. */
  paidDays: number;
  attendedDays: number;
  absentDays: number;
  lateDays: number;
  scheduledMinutes: number;
  /** Paid days and paid leave included. */
  countedMinutes: number;
  overtimeMinutes: number;
}

export type SkipReason =
  'NO_SALARY' | 'NO_BRANCH' | 'NO_SHIFT' | 'NO_ATTENDANCE' | 'HAS_PAYSLIP';

export interface PayResult {
  basicSalary: Decimal;
  netSalary: Decimal;
  items: PayItem[];
  work: PayWork;
}

const money = (value: Decimal) => value.toDecimalPlaces(2);
const total = <T>(rows: readonly T[], of: (row: T) => Decimal.Value) =>
  rows.reduce((sum, row) => sum.plus(of(row)), new Decimal(0));

const monthLength = (date: string) =>
  new Date(
    Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0),
  ).getUTCDate();

/** Earnings less deductions, never below 0. */
export const netOf = (
  items: readonly { type: PayslipItemType; amount: Decimal.Value }[],
): Decimal =>
  Decimal.max(
    0,
    total(items, ({ type, amount }) =>
      type === PayslipItemType.DEDUCTION ? new Decimal(amount).neg() : amount,
    ),
  );

/** Laravel's PayrunCalculationService for one employee. */
export function calculatePay(input: {
  days: readonly PayDay[];
  monthlySalary: Decimal.Value;
  basis: PayBasis;
  considerOvertime: boolean;
  latesPerLostDay: number;
  components: readonly ComponentValue[];
}): PayResult | SkipReason {
  const { days, basis } = input;
  // A whole month is the salary; other periods their days' share of it.
  const rate = (day: PayDay) =>
    new Decimal(input.monthlySalary).div(monthLength(day.date));
  const basic = money(total(days, rate));

  const worked = days.filter((d) => d.kind === 'work' && d.attended);
  const lates = worked.filter((d) => d.attended!.late).length;
  const work: PayWork = {
    days: days.length,
    paidDays: days.filter((d) => d.kind === 'paid').length,
    attendedDays: days.filter((d) => d.attended).length,
    absentDays: days.filter(
      (d) => d.kind === 'work' && !d.attended && d.leaveMinutes === 0,
    ).length,
    lateDays: lates,
    scheduledMinutes: 0,
    countedMinutes: 0,
    overtimeMinutes: 0,
  };
  if (basis === PayBasis.NONE) {
    const items = [
      { type: PayslipItemType.BASIC, label: 'Basic salary', amount: basic },
    ];
    return { basicSalary: basic, netSalary: basic, items, work };
  }
  if (!days.some((d) => d.attended || d.onLeave)) return 'NO_ATTENDANCE';

  /** Time that counts: work, and leave up to a full day. */
  const counted = (d: PayDay) => {
    if (d.kind === 'before') return 0;
    if (d.kind === 'paid') return d.scheduled;
    const minutes = d.attended?.minutes ?? 0;
    return Math.max(minutes, Math.min(d.scheduled, minutes + d.leaveMinutes));
  };
  const scheduled = days.reduce((sum, d) => sum + d.scheduled, 0);
  const time = days.reduce((sum, d) => sum + counted(d), 0);
  let earned: Decimal;
  let overtime = new Decimal(0);
  if (basis === PayBasis.HOURLY) {
    if (scheduled === 0) return 'NO_SHIFT';
    const perMinute = basic.div(scheduled);
    earned = perMinute.times(Math.min(time, scheduled));
    if (input.considerOvertime && time > scheduled) {
      work.overtimeMinutes = time - scheduled;
      overtime = perMinute.times(work.overtimeMinutes).times(OVERTIME_RATE);
    }
  } else {
    earned = total(days, (d) => {
      if (d.kind === 'before') return 0;
      if (d.kind === 'paid' || d.attended) return rate(d);
      return d.scheduled > 0
        ? rate(d).times(d.leaveMinutes).div(d.scheduled)
        : 0;
    });
    if (input.considerOvertime) {
      for (const d of worked) {
        const extra = d.attended!.minutes - d.scheduled;
        if (d.scheduled === 0 || extra <= 0) continue;
        work.overtimeMinutes += extra;
        overtime = overtime.plus(
          rate(d).div(d.scheduled).times(extra).times(OVERTIME_RATE),
        );
      }
    }
  }
  work.scheduledMinutes = Math.round(scheduled);
  work.countedMinutes = Math.round(time);
  work.overtimeMinutes = Math.round(work.overtimeMinutes);

  const items: PayItem[] = [
    {
      type: PayslipItemType.BASIC,
      label: 'Basic salary (earned)',
      amount: money(earned),
    },
  ];
  if (overtime.gt(0)) {
    items.push({
      type: PayslipItemType.EARNING,
      label: 'Overtime',
      amount: money(overtime),
    });
  }
  const add = (value: ComponentValue, gross: Decimal) => {
    const amount = new Decimal(value.amount);
    const of = value.base === PayBase.PERCENT_GROSS ? gross : earned;
    items.push({
      type:
        value.kind === PayComponentKind.ALLOWANCE
          ? PayslipItemType.EARNING
          : PayslipItemType.DEDUCTION,
      label: value.name,
      amount: money(
        value.base === PayBase.FIXED ? amount : of.times(amount).div(100),
      ),
      componentId: value.componentId,
    });
  };
  const isAllowance = (c: ComponentValue) =>
    c.kind === PayComponentKind.ALLOWANCE;
  input.components.filter(isAllowance).forEach((c) => add(c, earned));
  const gross = total(items, (item) => item.amount);
  input.components.filter((c) => !isAllowance(c)).forEach((c) => add(c, gross));

  const lost =
    input.latesPerLostDay > 0 ? Math.floor(lates / input.latesPerLostDay) : 0;
  if (lost > 0) {
    items.push({
      type: PayslipItemType.DEDUCTION,
      label: `Late ${lates} days`,
      amount: money(basic.div(days.length).times(lost)),
    });
  }
  return { basicSalary: basic, netSalary: netOf(items), items, work };
}
