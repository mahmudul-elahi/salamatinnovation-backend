import {
  PayBase,
  PayBasis,
  PayComponentKind,
  PayslipItemType,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  plannedDay,
  type Schedule,
  scheduledMinutes,
} from '../attendance/attendance-rules.js';
import type { AwayDay } from '../attendance/away-days.js';

/** Overtime pays this many times the normal rate, as in Laravel. */
export const OVERTIME_RATE = 1.5;

/** Attendance on a day, rejected and cancelled days left out. */
export interface Attended {
  minutes: number;
  /** Of the shift worked that day. */
  scheduledMinutes: number;
  late: boolean;
  /** From how many minutes the day is half and whole; null: as worked. */
  limits: { half: number; full: number } | null;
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
  /** Worked on a holiday or day off: the hours pay this many times the rate. */
  extra: { for: ExtraWork; rate: string } | null;
}

/** A day that is paid anyway, and pays its hours again when worked. */
type ExtraWork = 'holiday' | 'dayOff';

/**
 * What each day of the period counts as. Days off, holidays and whole days
 * of paid leave are paid in full. Work on a holiday or a day off pays its
 * hours again by a multiplier; when a day is both, by the higher one only.
 */
export function payDays(
  days: readonly string[],
  input: Schedule & {
    attended: ReadonlyMap<string, Attended>;
    away: ReadonlyMap<string, AwayDay>;
    joined: string;
    hourLeavePaysWholeDay: boolean;
    /** Times the normal rate for work on a day off, 1: nothing extra. */
    dayOffRate: string;
  },
): PayDay[] {
  const { joined } = input;
  return days.map((date) => {
    const { shift, off } = plannedDay(input, date);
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
      extra: attended && extraFor(away, off ? input.dayOffRate : null),
    };
    if (date < joined) {
      return { ...day, kind: 'before', attended: null, extra: null };
    }
    if (away?.mark && away.mark.code !== 'A') return { ...day, kind: 'paid' };
    if (!away?.mark && (off || away?.holiday)) return { ...day, kind: 'paid' };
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

/**
 * What work on a day pays extra for. A manager's mark stands in for the
 * holiday, and marking the day absent takes the day off away too.
 */
function extraFor(
  away: AwayDay | undefined,
  dayOffRate: string | null,
): PayDay['extra'] {
  if (away?.mark?.code === 'A') return null;
  const holidayRate = away?.mark ? null : away?.holiday?.payMultiplier;
  if (!holidayRate)
    return dayOffRate ? { for: 'dayOff', rate: dayOffRate } : null;
  return dayOffRate && Number(dayOffRate) > Number(holidayRate)
    ? { for: 'dayOff', rate: dayOffRate }
    : { for: 'holiday', rate: holidayRate };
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
  /** Worked on holidays, paid extra. */
  holidayMinutes: number;
  /** Worked on days off, paid extra. */
  dayOffMinutes: number;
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

/** Nothing to compare with when the day has no hours. */
const limitsOf = (day: PayDay) =>
  day.scheduled > 0 ? (day.attended?.limits ?? null) : null;

/**
 * What the time worked on a day counts as. With a shift's half-day rule,
 * enough for a whole day is the shift, enough for half is half of it, and
 * less is only what was worked.
 */
function workCounts(day: PayDay): number {
  const minutes = day.attended?.minutes ?? 0;
  const limits = limitsOf(day);
  if (!limits) return minutes;
  if (minutes >= limits.full) return day.scheduled;
  return minutes >= limits.half ? day.scheduled / 2 : minutes;
}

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
    holidayMinutes: 0,
    dayOffMinutes: 0,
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
    const worked = d.attended?.minutes ?? 0;
    const full = limitsOf(d)?.full;
    // Leave and work that reach a whole day together are one.
    if (full && worked + d.leaveMinutes >= full) return d.scheduled;
    const minutes = workCounts(d);
    return Math.max(minutes, Math.min(d.scheduled, minutes + d.leaveMinutes));
  };
  /** Beyond a shift with a half-day rule: it can't make up for other days. */
  const beyond = (d: PayDay) =>
    d.kind === 'work' && limitsOf(d)
      ? Math.max(0, d.attended!.minutes - d.scheduled)
      : 0;
  const scheduled = days.reduce((sum, d) => sum + d.scheduled, 0);
  const time = days.reduce((sum, d) => sum + counted(d), 0);
  let earned: Decimal;
  let overtime = new Decimal(0);
  if (basis === PayBasis.HOURLY) {
    if (scheduled === 0) return 'NO_SHIFT';
    const perMinute = basic.div(scheduled);
    earned = perMinute.times(Math.min(time, scheduled));
    const extra =
      Math.max(0, time - scheduled) +
      days.reduce((sum, d) => sum + beyond(d), 0);
    if (input.considerOvertime && extra > 0) {
      work.overtimeMinutes = extra;
      overtime = perMinute.times(work.overtimeMinutes).times(OVERTIME_RATE);
    }
  } else {
    earned = total(days, (d) => {
      if (d.kind === 'before') return 0;
      if (d.kind === 'paid') return rate(d);
      if (d.attended && !limitsOf(d)) return rate(d);
      return d.scheduled > 0 ? rate(d).times(counted(d)).div(d.scheduled) : 0;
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
  // The day is paid already, so its hours add the rest of the multiple;
  // hours beyond the shift are not, and count when overtime does.
  const extras = { holiday: new Decimal(0), dayOff: new Decimal(0) };
  for (const d of days) {
    if (!d.extra || !d.attended || scheduled === 0) continue;
    const { minutes } = d.attended;
    const within = d.scheduled > 0 ? Math.min(minutes, d.scheduled) : minutes;
    const after = input.considerOvertime ? minutes - within : 0;
    const { for: reason, rate } = d.extra;
    work[`${reason}Minutes`] += within + after;
    extras[reason] = extras[reason].plus(
      basic
        .div(scheduled)
        .times(
          new Decimal(rate)
            .minus(1)
            .times(within)
            .plus(new Decimal(rate).times(after)),
        ),
    );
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
  for (const [label, amount] of [
    ['Holiday work', extras.holiday],
    ['Day off work', extras.dayOff],
  ] as const) {
    if (amount.gt(0)) {
      items.push({
        type: PayslipItemType.EARNING,
        label,
        amount: money(amount),
      });
    }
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
