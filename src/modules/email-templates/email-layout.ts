import { escapeHtml } from '../../infrastructure/mail/escape-html.js';

export interface EmailBranding {
  companyName: string;
  primaryColor: string;
  companyEmail: string | null;
  companyPhone: string | null;
}

/**
 * The frame every email shares: the company name in the brand colour, the
 * body, and a footer with the company's contact details. Tables and inline
 * styles only, for mail clients.
 */
export function emailLayout(
  subject: string,
  body: string,
  brand: EmailBranding,
): string {
  const contact = [brand.companyEmail, brand.companyPhone]
    .filter(Boolean)
    .map((value) => escapeHtml(value!))
    .join(' · ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin: 0; padding: 24px 12px; background-color: #f4f6f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; background-color: #ffffff; border: 1px solid #e0e0e0; border-radius: 6px;">
<tr><td style="padding: 20px 24px 0; font-family: Arial, sans-serif; font-size: 18px; font-weight: bold; color: ${safeColor(brand.primaryColor)};">${escapeHtml(brand.companyName)}</td></tr>
<tr><td style="padding: 8px 24px 20px; font-family: Arial, sans-serif; color: #4a4a4a; font-size: 15px; line-height: 1.5;">
${body}
</td></tr>
<tr><td style="padding: 16px 24px; border-top: 1px solid #e2e8f0; font-family: Arial, sans-serif; color: #94a3b8; font-size: 12px;">${escapeHtml(brand.companyName)}${contact ? ` · ${contact}` : ''}</td></tr>
</table>
</td></tr></table>
</body>
</html>`;
}

/** Settings validate it as #rrggbb; anything else falls back. */
function safeColor(color: string): string {
  return /^#[0-9a-f]{6}$/i.test(color) ? color : '#2b8768';
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  apos: "'",
  nbsp: ' ',
};

/**
 * The plain-text part of an email, from its HTML body: links become
 * "label (address)", blocks and line breaks become new lines.
 */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|head|title)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(
      /<a\b[^>]*\bhref\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
      (_, href: string, label: string) => {
        const text = label.replace(/<[^>]+>/g, '').trim();
        return text && text !== href ? `${text} (${href})` : href;
      },
    )
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|ul|ol|tr|table)>/gi, '\n')
    .replace(/<hr\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#?\w+);/g, (match, name: string) => ENTITIES[name] ?? match)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
