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

  it('maps the kinds that declare an item schema in LookupItemsByKind', () => {
    const base = doc();
    base.components!.schemas!.PosSerialLookupItemDto = { type: 'object' };
    const out = publishRuntimeCatalogs(
      base,
      {
        lookupKinds: [
          { kind: 'areas' },
          { kind: 'pos-serials', item: 'PosSerialLookupItemDto' },
          { kind: 'ghost', item: 'NotInTheDocument' },
        ],
        documentKinds: [],
      },
      'api',
    );
    expect(out.components!.schemas!.LookupItemsByKind).toMatchObject({
      type: 'object',
      properties: {
        'pos-serials': {
          $ref: '#/components/schemas/PosSerialLookupItemDto',
        },
      },
    });
    expect(
      Object.keys(
        (
          out.components!.schemas!.LookupItemsByKind as {
            properties: object;
          }
        ).properties,
      ),
    ).toEqual(['pos-serials']);
  });

  it('adds no LookupItemsByKind when no kind declares an item', () => {
    const out = publishRuntimeCatalogs(
      doc(),
      { lookupKinds: [{ kind: 'areas' }], documentKinds: [] },
      'api',
    );
    expect(out.components!.schemas!.LookupItemsByKind).toBeUndefined();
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
