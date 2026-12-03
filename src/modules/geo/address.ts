/**
 * Joins a typed street with the picked address parts (area, thana,
 * district, postcode, country), as Laravel's AddressHelper::join does.
 *
 * People often type their area, district or postcode into the street, so a
 * picked part is skipped when the street already mentions it as a whole
 * word. Picked parts are never compared with each other (an area named
 * "Gazipur Sadar" must not hide the district "Gazipur"), except that one
 * identical to a part already added is skipped.
 */
export function joinAddress(
  street: string | null | undefined,
  pickedParts: (string | null | undefined)[],
): string {
  const typed = clean(street);
  const address = typed === '' ? [] : [typed];
  for (const raw of pickedParts) {
    const part = clean(raw);
    if (
      part === '' ||
      mentions(typed, part) ||
      address.some((added) => added.toLowerCase() === part.toLowerCase())
    ) {
      continue;
    }
    address.push(part);
  }
  return address.join(', ');
}

/** Trims spaces, control characters and commas, as PHP's trim(" \t\n\r\0\x0B,"). */
function clean(part: string | null | undefined): string {
  // \s already covers \t, \n, \r and \v (\x0B); NUL is the only extra.
  return (part ?? '')
    .replaceAll(String.fromCharCode(0), ' ')
    .replace(/^[\s,]+|[\s,]+$/g, '');
}

/** The street contains the part as a whole word (letters and digits as word characters). */
function mentions(street: string, part: string): boolean {
  if (street === '') return false;
  const escaped = part.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`,
    'iu',
  ).test(street);
}
