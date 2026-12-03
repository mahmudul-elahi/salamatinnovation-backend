/**
 * Email templates: the default version of every email lives in code, with
 * the feature that sends it, as a definition. Administrators may save their
 * own subject and body (table `email_templates`); `EmailTemplatesService.render()`
 * uses theirs when there is one.
 *
 * Bodies are HTML with `{placeholders}`, placed inside the shared layout
 * (company name, footer). Values are HTML-escaped when filled in.
 */

export interface EmailTagDefinition {
  description: string;
  /** Used by the editor's preview. */
  sample: string;
  /** The email is useless without it (the code, the link): saving refuses a body without it. */
  required?: boolean;
}

export interface EmailTemplateDefinition<T extends string = string> {
  /** "auth.password_reset_otp": `<module>.<email>`. */
  key: string;
  /** Groups templates in the editor: "auth", "accounts", "notifications"… */
  group: string;
  name: string;
  /** When it is sent. */
  description: string;
  /** The placeholders this email fills, besides the common ones. */
  tags: Record<T, EmailTagDefinition>;
  subject: string;
  body: string;
}

/** Defines a template; the tag names become the type of `render()`'s values. */
export function defineEmailTemplate<const T extends string>(
  definition: EmailTemplateDefinition<T>,
): EmailTemplateDefinition<T> {
  return definition;
}

/** Placeholders every template may use, filled from company settings. */
export const COMMON_TAGS = {
  app_name: {
    description: 'Company name (Settings › Company)',
    sample: 'Salamat Innovation',
  },
  app_url: {
    description: 'Address of the app',
    sample: 'https://app.example.com',
  },
  company_email: {
    description: 'Company email (Settings › Company)',
    sample: 'info@example.com',
  },
  company_phone: {
    description: 'Company phone (Settings › Company)',
    sample: '+880 1700-000000',
  },
} satisfies Record<string, EmailTagDefinition>;

export type CommonTag = keyof typeof COMMON_TAGS;

const PLACEHOLDER = /\{([a-z][a-z0-9_]*)\}/g;

/** Placeholder names used in a text, once each. */
export function placeholdersIn(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]))];
}

/** Replaces each known `{tag}`; unknown ones stay as they are. */
export function fill(
  text: string,
  values: Record<string, string>,
  escape: (value: string) => string,
): string {
  return text.replace(PLACEHOLDER, (match, name: string) =>
    Object.hasOwn(values, name) ? escape(values[name]) : match,
  );
}

/** HTML that has no place in an email body (scripts, forms, embeds, handlers). */
const FORBIDDEN_HTML: [RegExp, string][] = [
  [
    /<\s*(script|iframe|object|embed|form|input|button|meta|link|base|svg)\b/i,
    'scripts, forms, frames and embeds are not allowed',
  ],
  [/\son[a-z]+\s*=/i, 'event handler attributes (onclick=…) are not allowed'],
  [/javascript\s*:/i, 'javascript: links are not allowed'],
];

/**
 * What is wrong with an administrator's subject and body: unknown
 * placeholders, missing required ones, unsafe HTML. Empty when it is fine.
 */
export function checkTemplate(
  definition: EmailTemplateDefinition,
  subject: string,
  body: string,
): string[] {
  const problems: string[] = [];
  const allowed = new Set([
    ...Object.keys(definition.tags),
    ...Object.keys(COMMON_TAGS),
  ]);
  const used = placeholdersIn(`${subject}\n${body}`);
  const unknown = used.filter((name) => !allowed.has(name));
  if (unknown.length > 0) {
    problems.push(
      `Unknown placeholder${unknown.length > 1 ? 's' : ''} ${unknown.map((n) => `{${n}}`).join(', ')}; this email can use ${[...allowed].map((n) => `{${n}}`).join(', ')}.`,
    );
  }
  const missing = Object.entries<EmailTagDefinition>(definition.tags)
    .filter(([name, tag]) => tag.required && !used.includes(name))
    .map(([name]) => `{${name}}`);
  if (missing.length > 0) {
    problems.push(`The email must contain ${missing.join(', ')}.`);
  }
  if (/[\r\n]/.test(subject)) {
    problems.push('The subject must be one line.');
  }
  for (const [pattern, message] of FORBIDDEN_HTML) {
    if (pattern.test(body)) problems.push(`Body: ${message}.`);
  }
  return problems;
}
