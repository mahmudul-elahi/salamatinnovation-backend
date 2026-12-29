import { todayIn } from '../../common/time/calendar-date.js';
import { COMPANY_SETTINGS } from '../settings/definitions/company.settings.js';
import type { SettingsService } from '../settings/settings.service.js';

export interface GiftWindow {
  isActive: boolean;
  startDate: Date | null;
  endDate: Date | null;
}

/** Whether a gift set-up gives its gifts that day: active, and both its days included. */
export function givesGifts(rule: GiftWindow, today: Date): boolean {
  return (
    rule.isActive &&
    (!rule.startDate || rule.startDate <= today) &&
    (!rule.endDate || rule.endDate >= today)
  );
}

/** Today in the company's time zone. */
export async function companyToday(settings: SettingsService): Promise<Date> {
  const { timeZone } = await settings.get(COMPANY_SETTINGS);
  return todayIn(timeZone);
}
