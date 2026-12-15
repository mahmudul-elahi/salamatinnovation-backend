import type { OpenAPIObject } from '@nestjs/swagger';

/** A kind that modules register on start-up, as the spec should name it. */
export interface CatalogEntry {
  kind: string;
  /** JSON Schema of what the kind takes; published as a named schema. */
  params?: Record<string, unknown>;
  /** Name of a schema already in the document: what each item looks like. */
  item?: string;
}

export interface RuntimeCatalogs {
  lookupKinds: CatalogEntry[];
  documentKinds: CatalogEntry[];
}

/**
 * Publishes the kinds that modules register on start-up, which the
 * decorators cannot know:
 * - `LookupKindName`: the `kind` of `GET /lookups/{kind}`, and
 *   `LookupItemsByKind`: the item schema of the kinds that declare one.
 * - `DocumentKindName`: the `kind` of `POST /documents`, and one
 *   `…DocumentParams` schema per kind, gathered in `DocumentParamsByKind`.
 *
 * Needs the registries filled, so call it after the app is initialised.
 * Changes the document in place and returns it.
 */
export function publishRuntimeCatalogs(
  document: OpenAPIObject,
  catalogs: RuntimeCatalogs,
  prefix: string,
): OpenAPIObject {
  const schemas = (document.components ??= {}).schemas ?? {};
  document.components.schemas = schemas;

  if (catalogs.lookupKinds.length > 0) {
    schemas.LookupKindName = {
      type: 'string',
      enum: catalogs.lookupKinds.map((k) => k.kind),
      description:
        'Every lookup kind. GET /lookups gives each one its filters and permission.',
    };
    const get = document.paths[`/${prefix}/lookups/{kind}`]?.get;
    for (const param of get?.parameters ?? []) {
      if ('name' in param && param.name === 'kind') {
        param.schema = { $ref: '#/components/schemas/LookupKindName' };
      }
    }
    const items: Record<string, { $ref: string }> = {};
    for (const { kind, item } of catalogs.lookupKinds) {
      if (item && schemas[item]) {
        items[kind] = { $ref: `#/components/schemas/${item}` };
      }
    }
    if (Object.keys(items).length > 0) {
      schemas.LookupItemsByKind = {
        type: 'object',
        description:
          'What each item of GET /lookups/{kind} looks like, for the kinds that return more than id and label. Every other kind returns LookupItemDto.',
        properties: items,
      };
    }
  }

  if (catalogs.documentKinds.length > 0) {
    schemas.DocumentKindName = {
      type: 'string',
      enum: catalogs.documentKinds.map((k) => k.kind),
    };
    const byKind: Record<string, { $ref: string }> = {};
    for (const entry of catalogs.documentKinds) {
      if (!entry.params) continue;
      const name = `${pascal(entry.kind)}DocumentParams`;
      const { $schema: _ignored, ...schema } = entry.params;
      schemas[name] = schema;
      byKind[entry.kind] = { $ref: `#/components/schemas/${name}` };
    }
    schemas.DocumentParamsByKind = {
      type: 'object',
      description:
        'The `params` each document kind takes, by kind. Send the one of the `kind` you request.',
      properties: byKind,
    };
    for (const name of [
      'CreateDocumentDto',
      'DocumentJobDto',
      'DocumentKindDto',
    ]) {
      const kind = (schemas[name] as { properties?: Record<string, object> })
        ?.properties?.kind;
      if (kind) {
        (
          schemas[name] as { properties: Record<string, object> }
        ).properties.kind = {
          $ref: '#/components/schemas/DocumentKindName',
        };
      }
    }
  }
  return document;
}

function pascal(kind: string): string {
  return kind
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('');
}
