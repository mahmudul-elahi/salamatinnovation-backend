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
  visit(document);
  return document;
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
