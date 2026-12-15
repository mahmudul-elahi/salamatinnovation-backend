import type { OpenAPIObject } from '@nestjs/swagger';
import { describe, expect, it } from 'vitest';
import { publishRuntimeCatalogs } from '../../../../src/common/openapi/runtime-catalogs.js';

function doc(): OpenAPIObject {
  return {
    openapi: '3.0.0',
    info: { title: 't', version: '1' },
    paths: {
      '/api/lookups/{kind}': {
        get: {
          parameters: [
            { name: 'kind', in: 'path', schema: { type: 'string' } },
          ],
          responses: {},
        },
      },
    },
    components: {
      schemas: {
        CreateDocumentDto: {
          type: 'object',
          properties: { kind: { type: 'string' } },
        },
      },
    },
  } as OpenAPIObject;
}

describe('publishRuntimeCatalogs', () => {
  it('names the lookup kinds and points the path parameter at them', () => {
    const out = publishRuntimeCatalogs(
      doc(),
      {
        lookupKinds: [{ kind: 'areas' }, { kind: 'brands' }],
        documentKinds: [],
      },
      'api',
    );
    expect(out.components!.schemas!.LookupKindName).toMatchObject({
      type: 'string',
      enum: ['areas', 'brands'],
    });
    expect(out.paths['/api/lookups/{kind}']!.get!.parameters![0]).toMatchObject(
      { schema: { $ref: '#/components/schemas/LookupKindName' } },
    );
  });

  it('publishes each document kind and its params schema', () => {
    const out = publishRuntimeCatalogs(
      doc(),
      {
        lookupKinds: [],
        documentKinds: [
          {
            kind: 'sales.invoice',
            params: {
              $schema: 'https://json-schema.org/draft/2020-12/schema',
              type: 'object',
              properties: { id: { type: 'string' } },
            },
          },
        ],
      },
      'api',
    );
    const schemas = out.components!.schemas!;
    expect(schemas.DocumentKindName).toEqual({
      type: 'string',
      enum: ['sales.invoice'],
    });
    expect(schemas.SalesInvoiceDocumentParams).toEqual({
      type: 'object',
      properties: { id: { type: 'string' } },
    });
    expect(schemas.DocumentParamsByKind).toMatchObject({
      properties: {
        'sales.invoice': {
          $ref: '#/components/schemas/SalesInvoiceDocumentParams',
        },
      },
    });
    expect(schemas.CreateDocumentDto).toMatchObject({
      properties: { kind: { $ref: '#/components/schemas/DocumentKindName' } },
    });
  });
});
