import type { OpenAPIObject } from '@nestjs/swagger';

/**
 * Cleans the generated document for code generators.
 *
 * `@ApiProperty({ type: () => X, nullable: true })` comes out as
 * `{ type: 'object', nullable: true, allOf: [{ $ref: X }] }`. Generators read
 * the empty `type: 'object'` as a second schema with no properties and
 * intersect it with X (openapi-typescript gives `Record<string, never> & X`),
 * which hides X's fields. Without the bare `type` the same schema reads as
 * `X | null`. Changes the document in place and returns it.
 */
export function normalizeOpenApi(document: OpenAPIObject): OpenAPIObject {
  hoistNamedSchemas(document);
  visit(document);
  return document;
}

/**
 * Marks an inline schema (one built by hand, not from a DTO class) to be
 * published under this name in `components.schemas`, so generated clients
 * get a named type.
 */
export const NAMED_SCHEMA = 'x-schema-name';

/** Moves every schema marked with `NAMED_SCHEMA` into the components. */
function hoistNamedSchemas(document: OpenAPIObject): void {
  const schemas = (document.components ??= {}).schemas ?? {};
  document.components.schemas = schemas;
  // The same object can sit at several places: hoist it once.
  const hoisted = new WeakMap<object, string>();
  const hoist = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(hoist);
    if (!node || typeof node !== 'object') return node;
    const known = hoisted.get(node);
    if (known) return { $ref: `#/components/schemas/${known}` };
    const object = node as Record<string, unknown>;
    for (const [key, value] of Object.entries(object)) {
      object[key] = hoist(value);
    }
    const name = object[NAMED_SCHEMA];
    if (typeof name !== 'string') return node;
    delete object[NAMED_SCHEMA];
    hoisted.set(object, name);
    schemas[name] ??= object;
    return { $ref: `#/components/schemas/${name}` };
  };
  hoist(document.paths);
}

function visit(node: unknown): void {
  if (Array.isArray(node)) {
    node.forEach(visit);
    return;
  }
  if (!node || typeof node !== 'object') return;
  const schema = node as Record<string, unknown>;
  if (
    schema.type === 'object' &&
    Array.isArray(schema.allOf) &&
    schema.properties === undefined &&
    schema.additionalProperties === undefined
  ) {
    delete schema.type;
  }
  Object.values(schema).forEach(visit);
}
