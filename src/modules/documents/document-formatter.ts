import {
  isDecimal,
  type DecimalLike,
} from '../../infrastructure/documents/excel.service.js';
import type { CompanySettings } from '../settings/definitions/company.settings.js';

type FormatSettings = Pick<
  CompanySettings,
  | 'timeZone'
  | 'dateFormat'
  | 'timeFormat'
  | 'currencySymbol'
  | 'currencyPosition'
  | 'decimalSeparator'
  | 'thousandSeparator'
  | 'decimals'
>;

type Amount = number | string | DecimalLike | null | undefined;

/**
 * Numbers, money and dates as the company settings say (Settings ›
 * General): "৳ 1,250.00", "03-12-2026", "03-12-2026 04:30 PM", in the
 * business time zone. Every document uses one, so printouts match the app.
 */
export class DocumentFormatter {
  private readonly dateParts: Intl.DateTimeFormat;
  private readonly timeParts: Intl.DateTimeFormat;

  constructor(private readonly settings: FormatSettings) {
    this.dateParts = new Intl.DateTimeFormat('en-GB', {
      timeZone: settings.timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    this.timeParts = new Intl.DateTimeFormat('en-US', {
      timeZone: settings.timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: settings.timeFormat === '24h' ? 'h23' : 'h12',
    });
  }

  /** "1,250.50" with the given decimals (the company's by default). */
  number(value: Amount, decimals = this.settings.decimals): string {
    if (value === null || value === undefined || value === '') return '';
    const fixed = isDecimal(value)
      ? value.toFixed(decimals)
      : Number(value).toFixed(decimals);
    const negative = fixed.startsWith('-');
    const [whole, fraction] = fixed.replace('-', '').split('.');
    const thousands = {
      ',': ',',
      '.': '.',
      space: ' ',
      none: '',
    }[this.settings.thousandSeparator];
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, thousands);
    const text = fraction
      ? `${grouped}${this.settings.decimalSeparator}${fraction}`
      : grouped;
    return negative ? `-${text}` : text;
  }

  /** "৳ 1,250.00", with the symbol where the settings put it. */
  money(value: Amount): string {
    if (value === null || value === undefined || value === '') return '';
    const amount = this.number(value);
    const symbol = this.settings.currencySymbol;
    const negative = amount.startsWith('-');
    const plain = negative ? amount.slice(1) : amount;
    // A no-break space: "৳ 1,250.00" never splits across lines.
    const text = {
      prefix_with_space: `${symbol}\u00a0${plain}`,
      prefix_only: `${symbol}${plain}`,
      suffix_with_space: `${plain}\u00a0${symbol}`,
      suffix_only: `${plain}${symbol}`,
    }[this.settings.currencyPosition];
    return negative ? `-${text}` : text;
  }

  /**
   * A day in the company's date format. Calendar dates (`@db.Date`, stored
   * as UTC midnight) are read as they are; instants in the business time
   * zone.
   */
  date(value: Date | null | undefined, { calendar = false } = {}): string {
    if (!value) return '';
    const [day, month, year] = calendar
      ? [
          String(value.getUTCDate()).padStart(2, '0'),
          String(value.getUTCMonth() + 1).padStart(2, '0'),
          String(value.getUTCFullYear()),
        ]
      : this.dateParts.format(value).split('/');
    return this.settings.dateFormat
      .replace('DD', day)
      .replace('MM', month)
      .replace('YYYY', year);
  }

  /** "03-12-2026 04:30 PM" */
  dateTime(value: Date | null | undefined): string {
    if (!value) return '';
    return `${this.date(value)} ${this.timeParts.format(value)}`;
  }
}
