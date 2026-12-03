/**
 * A DTO class's fields as a plain object type. Spreading a value typed as a
 * class trips the no-misused-spread lint (the prototype is lost); request
 * DTOs and built DTOs carry no methods, so services type them as Plain<>.
 */
export type Plain<T> = { [K in keyof T]: T[K] };
