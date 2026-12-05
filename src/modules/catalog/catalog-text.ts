/**
 * URL name from a display name: "Samsung Galaxy S24 / 8GB" becomes
 * "samsung-galaxy-s24-8gb". Letters and their marks of any script are kept
 * (Bangla names stay readable); empty when the name has none.
 */
export function slugify(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200);
}

/** A slug as people may type it: lower-case letters, digits and dashes. */
export const SLUG_PATTERN =
  /^[\p{Ll}\p{Lo}\p{M}\p{N}]+(?:-[\p{Ll}\p{Lo}\p{M}\p{N}]+)*$/u;

/**
 * The first of `base`, `base-2`, `base-3`… that `taken` does not hold.
 * `taken` is every existing slug starting with `base`.
 */
export function freeSlug(base: string, taken: ReadonlySet<string>): string {
  const root = base || 'item';
  if (!taken.has(root)) return root;
  for (let n = 2; ; n++) {
    const candidate = `${root}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** One variant per combination: its sorted attribute value IDs. */
export function variantSignature(valueIds: readonly string[]): string {
  return [...valueIds].sort().join('|');
}

/**
 * "8GB / 128GB / Black": the values in the product's attribute order
 * (Laravel joins them with " / ").
 */
export function variantName(
  values: readonly { attributeId: string; value: string }[],
  attributeOrder: readonly string[],
): string {
  const rank = (id: string) => {
    const index = attributeOrder.indexOf(id);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  return [...values]
    .sort((a, b) => rank(a.attributeId) - rank(b.attributeId))
    .map((v) => v.value)
    .join(' / ');
}

/** Tags from a list or a comma-separated string, trimmed, without repeats. */
export function normalizeTags(value: unknown): unknown {
  const list =
    typeof value === 'string'
      ? value.split(',')
      : Array.isArray(value)
        ? value
        : value;
  if (!Array.isArray(list)) return list;
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') return list;
    const tag = item.trim();
    if (tag) seen.add(tag);
  }
  return [...seen];
}

/**
 * A free slug for `name`: `base`, else `base-2`, `base-3`… `taken` lists
 * the existing slugs that start with a prefix.
 */
export async function pickSlug(
  name: string,
  taken: (prefix: string) => Promise<string[]>,
): Promise<string> {
  const base = slugify(name) || 'item';
  return freeSlug(base, new Set(await taken(base)));
}
