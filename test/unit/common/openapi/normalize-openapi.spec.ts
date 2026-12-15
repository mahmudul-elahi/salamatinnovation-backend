import { describe, expect, it } from 'vitest';
import type { OpenAPIObject } from '@nestjs/swagger';
import {
  NAMED_SCHEMA,
  normalizeOpenApi,
} from '../../../../src/common/openapi/normalize-openapi.js';

const ref = { $ref: '#/components/schemas/RefDto' };

function doc(properties: Record<string, unknown>): OpenAPIObject {
  return {
    openapi: '3.0.0',
    info: { title: 't', version: '1' },
    paths: {},
    components: { schemas: { ContactDto: { type: 'object', properties } } },
  } as OpenAPIObject;
}

describe('normalizeOpenApi', () => {
  it('drops the bare object type beside a nullable $ref', () => {
    const out = normalizeOpenApi(
      doc({ country: { type: 'object', nullable: true, allOf: [ref] } }),
    );
    expect(out.components!.schemas!.ContactDto).toEqual({
      type: 'object',
      properties: { country: { nullable: true, allOf: [ref] } },
    });
  });

  it('reaches array items', () => {
    const out = normalizeOpenApi(
      doc({
        items: { type: 'array', items: { type: 'object', allOf: [ref] } },
      }),
    );
    expect(out.components!.schemas!.ContactDto).toMatchObject({
      properties: { items: { type: 'array', items: { allOf: [ref] } } },
    });
  });

  it('keeps object types that describe their own shape', () => {
    const own = {
      type: 'object',
      allOf: [ref],
      properties: { extra: { type: 'string' } },
    };
    const map = { type: 'object', additionalProperties: { type: 'number' } };
    const out = normalizeOpenApi(doc({ own, map }));
    expect(out.components!.schemas!.ContactDto).toEqual({
      type: 'object',
      properties: { own, map },
    });
  });
});

describe('named inline schemas', () => {
  it('moves a marked schema into the components and points at it', () => {
    const schema = {
      type: 'object',
      properties: { a: { type: 'string' } },
      [NAMED_SCHEMA]: 'ThingDto',
    };
    const out = normalizeOpenApi({
      openapi: '3.0.0',
      info: { title: 't', version: '1' },
      paths: {
        '/a': {
          get: {
            responses: {
              200: {
                description: 'ok',
                content: { 'application/json': { schema } },
              },
            },
          },
        },
        '/b': {
          patch: {
            requestBody: { content: { 'application/json': { schema } } },
            responses: {},
          },
        },
      },
    } as unknown as OpenAPIObject);
    const thing = { $ref: '#/components/schemas/ThingDto' };
    expect(out.components!.schemas!.ThingDto).toEqual({
      type: 'object',
      properties: { a: { type: 'string' } },
    });
    const a = out.paths['/a']!.get!.responses[200] as {
      content: Record<string, { schema: unknown }>;
    };
    expect(a.content['application/json']!.schema).toEqual(thing);
    const b = out.paths['/b']!.patch!.requestBody as {
      content: Record<string, { schema: unknown }>;
    };
    expect(b.content['application/json']!.schema).toEqual(thing);
  });
});
