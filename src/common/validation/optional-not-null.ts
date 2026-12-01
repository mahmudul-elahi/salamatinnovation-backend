import { ValidateIf } from 'class-validator';

/**
 * Like `@IsOptional()`, but only `undefined` (field left out) skips
 * validation: an explicit `null` is validated, so it fails the field's other
 * rules instead of reaching the database. Use for fields that can be omitted
 * but never cleared.
 */
export const IsOptionalNotNull = () =>
  ValidateIf((_object: object, value: unknown) => value !== undefined);

/**
 * Options for `PartialType()` on update DTOs: an omitted field stays as it
 * is, but `null` is validated, so `{ "name": null }` is a 400 naming the
 * field. Fields whose create DTO marks them `@IsOptional()` (phone,
 * description) still accept `null`, which clears them.
 */
export const UPDATE_DTO_OPTIONS = { skipNullProperties: false } as const;
