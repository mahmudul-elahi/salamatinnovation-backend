import { Transform } from 'class-transformer';

// multipart/form-data has no types: every field arrives as text, there is no
// null, and lists arrive as repeated fields. These transforms let one DTO
// accept both a JSON body and a form, with the same meaning.

const asText = (value: unknown) =>
  typeof value === 'string' ? value.trim() : value;

/** "true" / "false" become booleans; real booleans pass through. */
export const FormBoolean = () =>
  Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  );

/**
 * A list from `field=a&field=b`, `field[]=a`, a JSON array string
 * (`["a","b"]`) or one plain value. An empty field is an empty list.
 */
export const FormArray = () => Transform(({ value }) => toArray(value, []));

/** Like `FormArray`, but an empty field is null; `[]` is an empty list. */
export const FormNullableArray = () =>
  Transform(({ value }) => toArray(value, null));

function toArray(value: unknown, empty: [] | null): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (text === '') return empty;
  if (text.startsWith('[')) {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return value; // Fails the array validation with a clear message.
    }
  }
  return [text];
}

/** Trims; an empty field means "clear it" (null), as null does in JSON. */
export const FormNullable = () =>
  Transform(({ value }) => {
    const text = asText(value);
    return text === '' ? null : text;
  });
