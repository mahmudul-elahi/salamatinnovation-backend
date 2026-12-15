import type { ApiResponseOptions } from '@nestjs/swagger';
import { z } from 'zod';
import { SECRET_MASK } from './settings.service.js';
import { NAMED_SCHEMA } from '../../common/openapi/normalize-openapi.js';
import type { SettingsGroup } from './definitions/settings-group.js';

type Json = Record<string, unknown>;
type SchemaObject = NonNullable<
  Extract<ApiResponseOptions, { schema?: unknown }>['schema']
>;

/**
 * JSON Schema 2020-12 (what Zod writes) to the OpenAPI 3.0 dialect Swagger
 * UI reads: `type: ["string", "null"]` and `anyOf [x, null]` become
 * `nullable: true`.
 */
function toOpenApi(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(toOpenApi);
  if (!node || typeof node !== 'object') return node;
  const out: Json = {};
  for (const [key, value] of Object.entries(node as Json)) {
    if (key === '$schema' || key === 'additionalProperties') continue;
    out[key] = toOpenApi(value);
  }
  if (Array.isArray(out.type)) {
    const types = (out.type as string[]).filter((t) => t !== 'null');
    if (types.length < (out.type as string[]).length) out.nullable = true;
    out.type = types.length === 1 ? types[0] : types;
  }
  if (Array.isArray(out.anyOf)) {
    const options = (out.anyOf as Json[]).filter((o) => o.type !== 'null');
    if (options.length === 1 && options.length < out.anyOf.length) {
      delete out.anyOf;
      Object.assign(out, options[0], { nullable: true });
    }
  }
  return out;
}

/**
 * The API docs schema of a settings group, from its Zod schema: `view` is
 * what GET returns (images as links, secrets masked), `patch` what PATCH
 * takes (every key optional; images only as null).
 */
export function settingsApiSchema(
  group: SettingsGroup,
  mode: 'view' | 'patch',
): SchemaObject {
  const schema = toOpenApi(
    z.toJSONSchema(group.schema, {
      io: mode === 'view' ? 'output' : 'input',
      unrepresentable: 'any',
    }),
  ) as Json & { properties: Record<string, Json> };

  for (const [key, slot] of Object.entries(group.images ?? {})) {
    schema.properties[key] =
      mode === 'view'
        ? {
            type: 'string',
            format: 'uri',
            nullable: true,
            description: `${slot.description}: link to the image, null when none`,
          }
        : {
            type: 'string',
            nullable: true,
            enum: [null],
            description: `Only null, which removes the image; upload one with PUT …/images/${key}`,
          };
  }
  for (const key of group.secretKeys ?? []) {
    const property = schema.properties[key];
    property.description = [
      property.description,
      mode === 'view'
        ? `Secret: "${SECRET_MASK}" when set, null when not`
        : `Secret: send "${SECRET_MASK}" or leave it out to keep it, null to remove it`,
    ]
      .filter(Boolean)
      .join('. ');
  }
  if (mode === 'patch') delete schema.required;
  // Published as a named schema (see hoistNamedSchemas).
  const name = `${pascal(group.name)}Settings`;
  schema[NAMED_SCHEMA] = mode === 'view' ? `${name}Dto` : `Update${name}Dto`;
  return schema as SchemaObject;
}

const pascal = (name: string) => name[0]!.toUpperCase() + name.slice(1);
