import type { ApiPropertyOptions } from '@nestjs/swagger';

/**
 * `@ApiProperty` options for a `Record<Enum, number>` that always holds every
 * value of the enum, e.g. counts by status: one required integer per value,
 * so generated clients get the exact keys.
 */
export function enumCountsProperty(
  values: Record<string, string> | readonly string[],
  description?: string,
): ApiPropertyOptions {
  const keys = Array.isArray(values) ? [...values] : Object.values(values);
  return {
    type: 'object',
    properties: Object.fromEntries(keys.map((k) => [k, { type: 'integer' }])),
    required: keys,
    // The nested `required` list would otherwise make the property itself
    // optional in its parent.
    selfRequired: true,
    description,
  } as ApiPropertyOptions;
}
